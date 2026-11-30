import { PlayerState } from '../types';
import { clamp } from '../math/prng';
import {
  clampToPlayableWorld,
  CRASH_SITE,
  getTerrainHeight,
  PLAYER_CRASH_SPAWN,
  WATER_LEVEL,
} from '../world/terrain';
import { WorldSimState } from './worldEntities';

export interface MovementInput {
  forward: number; // -1..+1
  strafe: number; // -1..+1
  sprint: boolean;
  crouch: boolean;
  jumpPressed: boolean;
}

export function stepPlayerMovement(
  player: PlayerState,
  world: WorldSimState,
  input: MovementInput,
  dt: number
): { footstepMovedDist: number; splashedWater: boolean } {
  const prevInWater = player.inWater;
  player.crouching = input.crouch && !player.inWater;

  const wantsMove = Math.abs(input.forward) > 0.01 || Math.abs(input.strafe) > 0.01;
  player.sprinting =
    input.sprint &&
    wantsMove &&
    !player.crouching &&
    player.vitals.stamina > 6 &&
    input.forward > 0;

  let moveSpeed = 5.4;
  if (player.sprinting) moveSpeed = 8.4;
  else if (player.crouching) moveSpeed = 3.0;
  if (player.inWater) moveSpeed *= 0.72;

  // Compute noise level for wildlife stealth & stalkers
  if (!wantsMove) {
    player.noiseLevel = player.crouching ? 0.04 : 0.1;
  } else if (player.crouching) {
    player.noiseLevel = 0.14;
  } else if (player.sprinting) {
    player.noiseLevel = 1.0;
  } else {
    player.noiseLevel = 0.45;
  }

  // Forward (-Z at yaw=0) and Right (+X at yaw=0)
  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);

  let wishX = sinY * input.forward + cosY * input.strafe;
  let wishZ = -cosY * input.forward + sinY * input.strafe;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1.0) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const targetVx = wishX * moveSpeed;
  const targetVz = wishZ * moveSpeed;
  const accel = player.onGround ? 14.0 : 5.0;
  player.vx += (targetVx - player.vx) * Math.min(1, accel * dt);
  player.vz += (targetVz - player.vz) * Math.min(1, accel * dt);

  // Jump / Wade swim
  if (input.jumpPressed && player.onGround) {
    player.vy = player.inWater ? 4.4 : 5.8;
    player.onGround = false;
  }

  // Gravity
  player.vy -= 15.5 * dt;

  let nextX = player.x + player.vx * dt;
  let nextZ = player.z + player.vz * dt;

  // Clamp outer ocean boundary (strong surf pushes back before deep abyss)
  const clamped = clampToPlayableWorld(nextX, nextZ);
  nextX = clamped.x;
  nextZ = clamped.z;

  // Prevent swimming way out into deep ocean (> 2.1m deep) — push gently toward island
  const testGround = getTerrainHeight(nextX, nextZ);
  if (testGround < -2.1) {
    const r = Math.max(1, Math.hypot(nextX, nextZ));
    nextX -= (nextX / r) * 4.5 * dt;
    nextZ -= (nextZ / r) * 4.5 * dt;
  }

  // Collide against standing tree trunks
  for (const t of world.trees) {
    if (t.status !== 'standing') continue;
    const dx = nextX - t.x;
    const dz = nextZ - t.z;
    const minDist = t.radius + 0.36;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDist * minDist && dSq > 0.0001) {
      const d = Math.sqrt(dSq);
      nextX = t.x + (dx / d) * minDist;
      nextZ = t.z + (dz / d) * minDist;
    }
  }

  // Collide against large coastal boulders unless jumping above them
  for (const b of world.boulders) {
    if (b.scale < 1.05) continue;
    if (player.y - 1.45 > b.y + b.scale * 0.72) continue;
    const dx = nextX - b.x;
    const dz = nextZ - b.z;
    const minDist = b.scale * 0.85 + 0.32;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDist * minDist && dSq > 0.0001) {
      const d = Math.sqrt(dSq);
      nextX = b.x + (dx / d) * minDist;
      nextZ = b.z + (dz / d) * minDist;
    }
  }

  // Collide against main fuselage tube at CRASH_SITE (oriented slightly angled on beach)
  const fdx = nextX - CRASH_SITE.x;
  const fdz = nextZ - CRASH_SITE.z;
  if (Math.abs(fdx) < 2.1 && Math.abs(fdz) < 6.4) {
    if (Math.abs(fdx) / 2.1 > Math.abs(fdz) / 6.4) {
      nextX = CRASH_SITE.x + Math.sign(fdx || 1) * 2.1;
    } else {
      nextZ = CRASH_SITE.z + Math.sign(fdz || 1) * 6.4;
    }
  }

  const movedHoriz = Math.hypot(nextX - player.x, nextZ - player.z);
  player.x = nextX;
  player.z = nextZ;

  const eyeHeight = player.crouching ? 1.12 : 1.72;
  const groundY = getTerrainHeight(player.x, player.z);
  // Keep head above ocean surface when wading in surf shallows
  const minFloorY = Math.max(groundY, WATER_LEVEL - 1.05);
  const targetEyeFloor = minFloorY + eyeHeight;

  player.y += player.vy * dt;
  if (player.y <= targetEyeFloor) {
    player.y = targetEyeFloor;
    player.vy = 0;
    player.onGround = true;
  } else {
    player.onGround = false;
  }

  player.inWater = groundY < WATER_LEVEL - 0.12;
  player.pitch = clamp(player.pitch, -1.42, 1.42);

  return {
    footstepMovedDist: player.onGround ? movedHoriz : 0,
    splashedWater: !prevInWater && player.inWater,
  };
}

export function respawnPlayerAtCheckpoint(player: PlayerState): void {
  const pos = player.CheckpointPos ?? PLAYER_CRASH_SPAWN;
  player.x = pos.x;
  player.z = pos.z;
  player.y = getTerrainHeight(pos.x, pos.z) + 1.72;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.vitals.health = 75;
  player.vitals.armor = Math.max(25, player.vitals.armor);
  player.vitals.hunger = Math.max(50, player.vitals.hunger);
  player.vitals.hydration = Math.max(55, player.vitals.hydration);
  player.vitals.warmth = 80;
  player.vitals.stamina = 100;
  player.adrenalineCharges = Math.max(2, player.adrenalineCharges);
}
