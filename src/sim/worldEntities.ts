import {
  BlueprintCost,
  BlueprintKind,
  DetachedGibEvent,
  DroppedItem,
  FishEntity,
  FishingState,
  GroundFlareEntity,
  InventoryState,
  PlayerState,
  ProjectileEntity,
  StalkerEntity,
  StalkerKind,
  StructureEntity,
  TreeEntity,
  TreeSpecies,
  WildlifeEntity,
  WildlifeKind,
} from '../types';
import { clamp, createRng } from '../math/prng';
import {
  BUNKER_SITE,
  clampToPlayableWorld,
  CRASH_SITE,
  getBiome,
  getTerrainHeight,
  getTerrainNormal,
  getTerrainSlope,
  isFishableWater,
  PLAYER_CRASH_SPAWN,
  WATER_LEVEL,
} from '../world/terrain';
import { addResource, applyPlayerDamage, MAX_CARRIED_LOGS } from './inventoryCrafting';
import { TimeOfDayPhase } from './dayNight';

export const BLUEPRINT_COSTS: Record<BlueprintKind, BlueprintCost> = {
  campfire: { logs: 0, sticks: 4, stones: 4, cloth: 0 },
  shelter: { logs: 6, sticks: 4, stones: 0, cloth: 0 },
  stakes: { logs: 2, sticks: 2, stones: 0, cloth: 0 },
  torch_post: { logs: 0, sticks: 2, stones: 1, cloth: 1 },
};

export const BLUEPRINT_LABELS: Record<BlueprintKind, string> = {
  campfire: 'Stone Campfire & Spit',
  shelter: 'A-Frame Log Shelter',
  stakes: 'Defensive Log Stakes',
  torch_post: 'Standing Perimeter Torch',
};

export interface WorldSimState {
  nextEntityId: number;
  trees: TreeEntity[];
  drops: DroppedItem[];
  structures: StructureEntity[];
  fish: FishEntity[];
  wildlife: WildlifeEntity[];
  stalkers: StalkerEntity[];
  projectiles: ProjectileEntity[];
  groundFlares: GroundFlareEntity[];
  zombieGroanCooldown: number;
  fishing: FishingState;
  nightWaveIndex: number;
  waveSpawnCooldown: number;
  effigies: Array<{ x: number; y: number; z: number; yaw: number }>;
  boulders: Array<{ x: number; y: number; z: number; scale: number; yaw: number }>;
}

export function createInitialFishingState(): FishingState {
  return {
    phase: 'idle',
    bobberX: 0,
    bobberY: 0,
    bobberZ: 0,
    timer: 0,
    tension: 0,
    fishPulling: false,
    pullSwitchTimer: 0,
    distanceRemaining: 0,
    hookedFishId: null,
    message: '',
  };
}

export function createIslandWorldState(seed = 409): WorldSimState {
  const rng = createRng(seed);
  let nextEntityId = 1;

  const trees: TreeEntity[] = [];
  const drops: DroppedItem[] = [];
  const fish: FishEntity[] = [];
  const wildlife: WildlifeEntity[] = [];
  const effigies: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  const boulders: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];

  // 1. Crash Beach Tactical Cases & Scattered Luggage
  const crashCases: Array<{
    dx: number;
    dz: number;
    yaw: number;
    label: string;
    contents: DroppedItem['luggageContents'];
  }> = [
    {
      // Directly ahead of player wakeup point — grants Spear + Kevlar Vest + Medkit (& ensures Axe)
      dx: PLAYER_CRASH_SPAWN.x - CRASH_SITE.x + 2.2,
      dz: PLAYER_CRASH_SPAWN.z - CRASH_SITE.z - 4.1,
      yaw: 0.45,
      label: 'Emergency Pelican Case [Spear + Kevlar Armor + Medkit]',
      contents: {
        unlockAxe: true,
        unlockSpear: true,
        bonusArmor: 25,
        medkit: 1,
        rope: 2,
        cloth: 2,
      },
    },
    {
      dx: -7.5,
      dz: 1.5,
      yaw: 1.1,
      label: 'Pilot Flight Kit [Medkit + Flight Ration]',
      contents: { medkit: 1, ration: 2, cloth: 1 },
    },
    {
      dx: 6.8,
      dz: 4.2,
      yaw: -0.7,
      label: 'Torn Passenger Suitcase [Cloth + Cordage]',
      contents: { cloth: 3, rope: 2 },
    },
    {
      dx: 9.5,
      dz: -4.8,
      yaw: 2.1,
      label: 'Cargo Rigging Trunk [Rope + Stones/Flares]',
      contents: { rope: 2, cloth: 2, ration: 1 },
    },
    {
      dx: -1.8,
      dz: -6.4,
      yaw: 0.2,
      label: 'Cockpit Nose Distress Kit [26.5mm Flare Gun + 4 Flares]',
      contents: { unlockFlareGun: true, flares: 4, ration: 1 },
    },
    {
      dx: -4.2,
      dz: -7.0,
      yaw: -1.6,
      label: 'Tail-Section Trauma Case [Medkit + Cloth]',
      contents: { medkit: 1, cloth: 2 },
    },
  ];

  // Coastal Cliffside WWII / Research Bunker Armory Crate (marked on GPS!)
  drops.push({
    id: nextEntityId++,
    kind: 'luggage',
    x: BUNKER_SITE.x,
    y: getTerrainHeight(BUNKER_SITE.x, BUNKER_SITE.z + 1.8),
    z: BUNKER_SITE.z + 1.8,
    yaw: 0,
    amount: 1,
    looted: false,
    label: 'Bunker Armory Crate [26.5mm Flare Gun + 8 Flares + Heavy Armor]',
    luggageContents: {
      unlockFlareGun: true,
      flares: 8,
      bonusArmor: 40,
      medkit: 2,
    },
  });

  for (const c of crashCases) {
    const x = CRASH_SITE.x + c.dx;
    const z = CRASH_SITE.z + c.dz;
    drops.push({
      id: nextEntityId++,
      kind: 'luggage',
      x,
      y: getTerrainHeight(x, z),
      z,
      yaw: c.yaw,
      amount: 1,
      looted: false,
      label: c.label,
      luggageContents: c.contents,
    });
  }

  // 2. Populate Dense Pine, Spruce & Coastal Palm Forest (~370 trees)
  let attempts = 0;
  while (trees.length < 370 && attempts < 3500) {
    attempts++;
    const x = (rng() * 2 - 1) * 145;
    const z = (rng() * 2 - 1) * 145;
    const h = getTerrainHeight(x, z);
    if (h < 1.35 || h > 21.5) continue;
    if (getTerrainSlope(x, z) > 0.27) continue;

    // Keep immediate crash skid corridor & Coastal Bunker entrance clear
    if (Math.hypot(x - CRASH_SITE.x, z - CRASH_SITE.z) < 16.5) continue;
    if (Math.hypot(x - PLAYER_CRASH_SPAWN.x, z - PLAYER_CRASH_SPAWN.z) < 9.0) continue;
    if (Math.hypot(x - BUNKER_SITE.x, z - BUNKER_SITE.z) < 9.5) continue;

    // Minimum tree spacing
    let tooClose = false;
    for (let i = trees.length - 1; i >= Math.max(0, trees.length - 60); i--) {
      if (Math.hypot(trees[i].x - x, trees[i].z - z) < 4.2) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const biome = getBiome(x, z);
    let species: TreeSpecies = 'pine';
    if (biome === 'beach' || (biome === 'coastal_scrub' && rng() < 0.55)) {
      species = 'palm';
    } else if (rng() < 0.42) {
      species = 'spruce';
    }

    const scale = 0.82 + rng() * 0.55;
    const height = (species === 'palm' ? 8.5 : 13.5) * scale;
    const maxHp = species === 'palm' ? 75 : 100;

    trees.push({
      id: nextEntityId++,
      species,
      x,
      y: h,
      z,
      scale,
      radius: species === 'palm' ? 0.34 * scale : 0.44 * scale,
      height,
      hp: maxHp,
      maxHp,
      status: 'standing',
      fallDirX: 1,
      fallDirZ: 0,
      fallAngle: 0,
      fallVel: 0,
      hitFlash: 0,
      lastChopYaw: 0,
    });
  }

  // 3. Populate Loose Sticks & Stones along beach, streams & forest floor
  for (let i = 0; i < 85; i++) {
    const x = (rng() * 2 - 1) * 135;
    const z = (rng() * 2 - 1) * 135;
    const h = getTerrainHeight(x, z);
    if (h < 0.4 || h > 18) continue;
    drops.push({
      id: nextEntityId++,
      kind: 'stick',
      x,
      y: h,
      z,
      yaw: rng() * Math.PI * 2,
      amount: 1 + (rng() < 0.35 ? 1 : 0),
      looted: false,
      label: 'Dry Forest Stick',
    });
  }

  for (let i = 0; i < 80; i++) {
    const x = (rng() * 2 - 1) * 142;
    const z = (rng() * 2 - 1) * 142;
    const h = getTerrainHeight(x, z);
    if (h < 0.15 || h > 19) continue;
    drops.push({
      id: nextEntityId++,
      kind: 'stone',
      x,
      y: h,
      z,
      yaw: rng() * Math.PI * 2,
      amount: 1 + (rng() < 0.3 ? 1 : 0),
      looted: false,
      label: 'River / Surf Stone',
    });
  }

  // Guarantee convenient starter sticks & stones near crash beach treeline
  const starterResources: Array<{ kind: 'stick' | 'stone'; dx: number; dz: number }> = [
    { kind: 'stick', dx: -12, dz: 95 },
    { kind: 'stick', dx: -15, dz: 91 },
    { kind: 'stick', dx: 11, dz: 92 },
    { kind: 'stone', dx: -14, dz: 108 },
    { kind: 'stone', dx: 8, dz: 112 },
    { kind: 'stone', dx: -4, dz: 115 },
  ];
  for (const sr of starterResources) {
    drops.push({
      id: nextEntityId++,
      kind: sr.kind,
      x: sr.dx,
      y: getTerrainHeight(sr.dx, sr.dz),
      z: sr.dz,
      yaw: rng() * Math.PI * 2,
      amount: 2,
      looted: false,
      label: sr.kind === 'stick' ? 'Driftwood Branch (x2)' : 'Flint Cobble (x2)',
    });
  }

  // 4. Coastal Boulders & Creepy Deep-Woods Bone Effigies
  for (let i = 0; i < 95; i++) {
    const x = (rng() * 2 - 1) * 155;
    const z = (rng() * 2 - 1) * 155;
    const h = getTerrainHeight(x, z);
    if (h < -1.4 || h > 22) continue;
    if (Math.hypot(x - CRASH_SITE.x, z - CRASH_SITE.z) < 14) continue;
    if (h > 2.8 && h < 12 && rng() < 0.65) continue; // Concentrate on coast & ridges
    boulders.push({
      x,
      y: h - 0.25,
      z,
      scale: 0.7 + rng() * 1.9,
      yaw: rng() * Math.PI * 2,
    });
  }

  const effigyCoords = [
    { x: -34, z: 48 },
    { x: 42, z: 36 },
    { x: -58, z: -12 },
    { x: 18, z: -44 },
    { x: -12, z: 22 },
  ];
  for (const ec of effigyCoords) {
    effigies.push({
      x: ec.x,
      y: getTerrainHeight(ec.x, ec.z),
      z: ec.z,
      yaw: Math.atan2(CRASH_SITE.x - ec.x, CRASH_SITE.z - ec.z),
    });
  }

  // 5. 360° Shoreline Fish Schools (Surf shallows all around the island + Western Lagoon)
  for (let i = 0; i < 32; i++) {
    const angle = (i / 32) * Math.PI * 2 + rng() * 0.12;
    // Scan outward along ray to find shallow surf (-2.2m..-0.45m)
    let placedX = Math.cos(angle) * 140;
    let placedZ = Math.sin(angle) * 140;
    for (let r = 75; r <= 178; r += 3) {
      const tx = Math.cos(angle) * r;
      const tz = Math.sin(angle) * r;
      const th = getTerrainHeight(tx, tz);
      if (th <= -0.45 && th >= -2.4) {
        placedX = tx;
        placedZ = tz;
        break;
      }
    }
    const seaFloor = getTerrainHeight(placedX, placedZ);
    fish.push({
      id: nextEntityId++,
      x: placedX,
      y: Math.max(seaFloor + 0.22, WATER_LEVEL - 0.32),
      z: placedZ,
      homeX: placedX,
      homeZ: placedZ,
      yaw: rng() * Math.PI * 2,
      speed: 1.35 + rng() * 0.85,
      size: 0.85 + rng() * 0.5,
      alive: true,
      respawnTimer: 0,
    });
  }

  // 6. Forest Wildlife (Boars, Deer, Hares)
  const kinds: WildlifeKind[] = ['hare', 'hare', 'boar', 'deer'];
  let wTries = 0;
  while (wildlife.length < 16 && wTries < 400) {
    wTries++;
    const x = (rng() * 2 - 1) * 115;
    const z = (rng() * 2 - 1) * 105;
    const h = getTerrainHeight(x, z);
    if (h < 2.2 || h > 15.5) continue;
    if (Math.hypot(x - CRASH_SITE.x, z - CRASH_SITE.z) < 25) continue;

    const kind = kinds[wildlife.length % kinds.length];
    const maxHp = kind === 'hare' ? 22 : kind === 'deer' ? 55 : 70;
    wildlife.push({
      id: nextEntityId++,
      kind,
      x,
      y: h,
      z,
      yaw: rng() * Math.PI * 2,
      speed: kind === 'hare' ? 5.6 : kind === 'deer' ? 6.4 : 4.8,
      hp: maxHp,
      maxHp,
      alive: true,
      state: 'graze',
      stateTimer: 2 + rng() * 4,
      hitFlash: 0,
      respawnTimer: 0,
    });
  }

  return {
    nextEntityId,
    trees,
    drops,
    structures: [],
    fish,
    wildlife,
    stalkers: [
      {
        id: nextEntityId++,
        kind: 'stalker',
        x: -24,
        y: getTerrainHeight(-24, 84),
        z: 84,
        vx: 0,
        vz: 0,
        yaw: 0.5,
        hp: 85,
        maxHp: 85,
        behavior: 'stalking_treeline',
        stateTimer: 12.0,
        attackCooldown: 0,
        burnTimer: 0,
        hitFlash: 0,
        animPhase: 0,
      },
    ],
    projectiles: [],
    groundFlares: [],
    zombieGroanCooldown: 3.5,
    fishing: createInitialFishingState(),
    nightWaveIndex: 0,
    waveSpawnCooldown: 6,
    effigies,
    boulders,
  };
}

/**
 * Chop nearest standing tree in front of player with the Tactical Axe.
 */
export function chopTreeInFront(
  world: WorldSimState,
  player: PlayerState,
  damage = 28,
  inv?: InventoryState
): { hit: boolean; felled: boolean; harvestedResin: boolean; tree?: TreeEntity } {
  const lookX = Math.sin(player.yaw);
  const lookZ = -Math.cos(player.yaw);

  let best: TreeEntity | undefined;
  let bestDist = 3.35;

  for (const t of world.trees) {
    if (t.status !== 'standing') continue;
    const dx = t.x - player.x;
    const dz = t.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > bestDist) continue;
    const dot = (dx * lookX + dz * lookZ) / Math.max(0.001, dist);
    if (dot < 0.48) continue;
    best = t;
    bestDist = dist;
  }

  if (!best) return { hit: false, felled: false, harvestedResin: false };

  const wasPristine = best.hp >= best.maxHp;
  best.hp = Math.max(0, best.hp - damage);
  best.hitFlash = 1.0;
  best.lastChopYaw = player.yaw;

  let harvestedResin = false;
  if (wasPristine && best.species !== 'palm' && inv) {
    addResource(inv, 'resin', 1);
    harvestedResin = true;
  }

  if (best.hp <= 0) {
    best.status = 'falling';
    // Fall away from the player along chop direction
    const len = Math.max(0.01, Math.hypot(lookX, lookZ));
    best.fallDirX = lookX / len;
    best.fallDirZ = lookZ / len;
    best.fallAngle = 0.04;
    best.fallVel = 0.35;
    return { hit: true, felled: true, harvestedResin, tree: best };
  }

  return { hit: true, felled: false, harvestedResin, tree: best };
}

/**
 * Updates falling trees, crushes entities beneath falling timber, and spawns physical 3D logs, sticks, and resin on ground impact.
 */
export function stepTrees(
  world: WorldSimState,
  dt: number,
  inv?: InventoryState
): { crashedTreeCount: number; crushedStalkerCount: number } {
  let crashedTreeCount = 0;
  let crushedStalkerCount = 0;

  for (const t of world.trees) {
    if (t.hitFlash > 0) {
      t.hitFlash = Math.max(0, t.hitFlash - dt * 4.5);
    }
    if (t.status !== 'falling') continue;

    // Rotational gravity acceleration (hinged at stump base)
    t.fallVel += (1.85 + Math.sin(t.fallAngle) * 3.4) * dt;
    t.fallAngle += t.fallVel * dt;

    if (t.fallAngle >= Math.PI * 0.48) {
      t.status = 'stump';
      t.fallAngle = Math.PI * 0.5;
      crashedTreeCount++;

      // Heavy falling trunk impact check against Stalkers & Wildlife along fall corridor
      for (const st of world.stalkers) {
        if (st.behavior === 'dead') continue;
        const rx = st.x - t.x;
        const rz = st.z - t.z;
        const proj = rx * t.fallDirX + rz * t.fallDirZ;
        const perp = Math.abs(rx * -t.fallDirZ + rz * t.fallDirX);
        if (proj >= 1.2 && proj <= t.height + 0.8 && perp < 1.55) {
          st.hp = 0;
          st.behavior = 'dead';
          st.stateTimer = 8.0;
          crushedStalkerCount++;
          if (inv) addResource(inv, 'bones', st.kind === 'pale_brute' ? 2 : 1);
        }
      }
      for (const w of world.wildlife) {
        if (!w.alive) continue;
        const rx = w.x - t.x;
        const rz = w.z - t.z;
        const proj = rx * t.fallDirX + rz * t.fallDirZ;
        const perp = Math.abs(rx * -t.fallDirZ + rz * t.fallDirX);
        if (proj >= 1.2 && proj <= t.height + 0.8 && perp < 1.35) {
          w.alive = false;
          w.respawnTimer = 55;
          if (inv) addResource(inv, 'raw_meat', w.kind === 'hare' ? 1 : 2);
        }
      }

      // Spawn physical heavy Logs aligned end-to-end along the felled trunk!
      const logCount = t.species === 'palm' ? 2 : 3;
      const fallYaw = Math.atan2(t.fallDirX, -t.fallDirZ);
      for (let i = 0; i < logCount; i++) {
        const distAlong = 2.4 + i * 2.6;
        const lx = t.x + t.fallDirX * distAlong;
        const lz = t.z + t.fallDirZ * distAlong;
        world.drops.push({
          id: world.nextEntityId++,
          kind: 'log',
          x: lx,
          y: getTerrainHeight(lx, lz) + 0.24,
          z: lz,
          yaw: fallYaw,
          amount: 1,
          looted: false,
          label: 'Cut Timber Log',
        });
      }

      // Spawn Pine Sap Resin glob near felled conifer stump
      if (t.species !== 'palm') {
        const rx = t.x + t.fallDirX * 1.15 - t.fallDirZ * 0.45;
        const rz = t.z + t.fallDirZ * 1.15 + t.fallDirX * 0.45;
        world.drops.push({
          id: world.nextEntityId++,
          kind: 'resin',
          x: rx,
          y: getTerrainHeight(rx, rz) + 0.08,
          z: rz,
          yaw: fallYaw,
          amount: 1,
          looted: false,
          label: 'Pine Sap Resin',
        });
      }

      // Spawn 2 Sticks at crown
      const crownX = t.x + t.fallDirX * (t.height * 0.72);
      const crownZ = t.z + t.fallDirZ * (t.height * 0.72);
      world.drops.push({
        id: world.nextEntityId++,
        kind: 'stick',
        x: crownX,
        y: getTerrainHeight(crownX, crownZ),
        z: crownZ,
        yaw: fallYaw + 0.6,
        amount: 2,
        looted: false,
        label: 'Chopped Branches (x2)',
      });
    }
  }

  return { crashedTreeCount, crushedStalkerCount };
}

export function dropCarriedLog(
  world: WorldSimState,
  player: PlayerState,
  inv: InventoryState
): boolean {
  if (inv.logs <= 0) return false;
  inv.logs -= 1;
  const fx = player.x + Math.sin(player.yaw) * 1.8;
  const fz = player.z - Math.cos(player.yaw) * 1.8;
  world.drops.push({
    id: world.nextEntityId++,
    kind: 'log',
    x: fx,
    y: getTerrainHeight(fx, fz) + 0.24,
    z: fz,
    yaw: player.yaw + Math.PI * 0.5,
    amount: 1,
    looted: false,
    label: 'Cut Timber Log',
  });
  return true;
}

export function placeBlueprint(
  world: WorldSimState,
  kind: BlueprintKind,
  x: number,
  z: number,
  yaw: number
): { ok: boolean; message: string; structure?: StructureEntity } {
  const h = getTerrainHeight(x, z);
  if (h < WATER_LEVEL - 0.15) {
    return { ok: false, message: 'Cannot place blueprint in deep water.' };
  }
  if (getTerrainSlope(x, z) > 0.34) {
    return { ok: false, message: 'Slope is too steep here.' };
  }

  const req = BLUEPRINT_COSTS[kind];
  const maxHp = kind === 'stakes' ? 180 : kind === 'shelter' ? 260 : 120;

  const structure: StructureEntity = {
    id: world.nextEntityId++,
    kind,
    x,
    y: h,
    z,
    yaw,
    complete: false,
    added: { logs: 0, sticks: 0, stones: 0, cloth: 0 },
    required: { ...req },
    hp: maxHp,
    maxHp,
    lit: false,
    fuelSeconds: 0,
    cooking: null,
    hitCooldown: 0,
  };

  world.structures.push(structure);
  return {
    ok: true,
    message: `Placed ${BLUEPRINT_LABELS[kind]} blueprint. Press [E] with materials to snap build.`,
    structure,
  };
}

function computeShelterCheckpoint(s: StructureEntity): { x: number; z: number } {
  // Check both ends of the A-frame entrance along s.yaw and pick safe dry ground
  for (const dir of [-1, 1]) {
    const cx = s.x + Math.sin(s.yaw) * 2.1 * dir;
    const cz = s.z - Math.cos(s.yaw) * 2.1 * dir;
    if (getTerrainHeight(cx, cz) >= WATER_LEVEL + 0.05 && getTerrainSlope(cx, cz) <= 0.36) {
      return { x: cx, z: cz };
    }
  }
  return { x: s.x, z: s.z };
}

export function contributeToStructure(
  s: StructureEntity,
  inv: InventoryState,
  player: PlayerState
): { changed: boolean; completedNow: boolean; message: string } {
  if (!s.complete) {
    let snapped: string | null = null;
    // Snap logs first, then stones, sticks, cloth (can snap up to 1 unit per press for tactile feedback, or all small sticks at once? 1 log or up to 2 small items feels crisp!)
    if (s.added.logs < s.required.logs && inv.logs > 0) {
      inv.logs -= 1;
      s.added.logs += 1;
      snapped = `Snapped Timber Log (${s.added.logs}/${s.required.logs})`;
    } else if (s.added.stones < s.required.stones && inv.stones > 0) {
      const take = Math.min(2, s.required.stones - s.added.stones, inv.stones);
      inv.stones -= take;
      s.added.stones += take;
      snapped = `Placed Stones (${s.added.stones}/${s.required.stones})`;
    } else if (s.added.sticks < s.required.sticks && inv.sticks > 0) {
      const take = Math.min(2, s.required.sticks - s.added.sticks, inv.sticks);
      inv.sticks -= take;
      s.added.sticks += take;
      snapped = `Added Sticks (${s.added.sticks}/${s.required.sticks})`;
    } else if (s.added.cloth < s.required.cloth && inv.cloth > 0) {
      inv.cloth -= 1;
      s.added.cloth += 1;
      snapped = `Wrapped Cloth (${s.added.cloth}/${s.required.cloth})`;
    }

    if (!snapped) {
      const needParts: string[] = [];
      if (s.added.logs < s.required.logs) needParts.push(`${s.required.logs - s.added.logs} Logs`);
      if (s.added.sticks < s.required.sticks) needParts.push(`${s.required.sticks - s.added.sticks} Sticks`);
      if (s.added.stones < s.required.stones) needParts.push(`${s.required.stones - s.added.stones} Stones`);
      if (s.added.cloth < s.required.cloth) needParts.push(`${s.required.cloth - s.added.cloth} Cloth`);
      return {
        changed: false,
        completedNow: false,
        message: `Need ${needParts.join(', ')} to finish ${BLUEPRINT_LABELS[s.kind]}.`,
      };
    }

    const done =
      s.added.logs >= s.required.logs &&
      s.added.sticks >= s.required.sticks &&
      s.added.stones >= s.required.stones &&
      s.added.cloth >= s.required.cloth;

    if (done) {
      s.complete = true;
      if (s.kind === 'campfire' || s.kind === 'torch_post') {
        s.lit = true;
        s.fuelSeconds = 260;
      }
      if (s.kind === 'shelter') {
        player.CheckpointPos = computeShelterCheckpoint(s);
      }
      return {
        changed: true,
        completedNow: true,
        message: `${BLUEPRINT_LABELS[s.kind]} COMPLETE!`,
      };
    }

    return { changed: true, completedNow: false, message: snapped };
  }

  // Interactions on completed structures!
  if (s.kind === 'campfire') {
    if (!s.lit) {
      if (player.equippedWeapon === 'torch' || inv.sticks > 0) {
        if (player.equippedWeapon !== 'torch') inv.sticks -= 1;
        s.lit = true;
        s.fuelSeconds = 240;
        return { changed: true, completedNow: false, message: 'Lit the Campfire!' };
      }
      return { changed: false, completedNow: false, message: 'Need 1 Stick or Torch to ignite Campfire.' };
    }

    // Collect cooked food if ready
    if (s.cooking && s.cooking.cooked) {
      const outId = s.cooking.item === 'raw_fish' ? 'cooked_fish' : 'cooked_meat';
      addResource(inv, outId, 1);
      s.cooking = null;
      return {
        changed: true,
        completedNow: false,
        message:
          outId === 'cooked_fish'
            ? 'Collected Fire-Roasted Fish! Press [F] to eat.'
            : 'Collected Grilled Game Meat! Press [F] to eat.',
      };
    }

    if (s.cooking && !s.cooking.cooked) {
      const pct = Math.round(s.cooking.progress * 100);
      return { changed: false, completedNow: false, message: `Sizzling on spit... (${pct}%)` };
    }

    // Place raw fish or raw meat onto the campfire spit
    if (inv.raw_fish > 0) {
      inv.raw_fish -= 1;
      s.cooking = { item: 'raw_fish', progress: 0, cooked: false };
      return { changed: true, completedNow: false, message: 'Placed Raw Fish over the fire to cook!' };
    }
    if (inv.raw_meat > 0) {
      inv.raw_meat -= 1;
      s.cooking = { item: 'raw_meat', progress: 0, cooked: false };
      return { changed: true, completedNow: false, message: 'Placed Raw Meat over the fire to grill!' };
    }

    // Otherwise stoke fuel
    if (inv.sticks > 0 && s.fuelSeconds < 180) {
      inv.sticks -= 1;
      s.fuelSeconds += 120;
      return { changed: true, completedNow: false, message: 'Stoked Campfire with dry sticks.' };
    }

    return {
      changed: false,
      completedNow: false,
      message: 'Campfire burning warm. Catch fish or hunt game to cook here.',
    };
  }

  if (s.kind === 'shelter') {
    player.CheckpointPos = computeShelterCheckpoint(s);
    // Collect rainwater dew from shelter tarp & catch breath
    player.vitals.hydration = clamp(player.vitals.hydration + 18, 0, 100);
    player.vitals.stamina = clamp(player.vitals.stamina + 35, 0, 100);
    return {
      changed: true,
      completedNow: false,
      message: 'Checkpoint saved at A-Frame Shelter (+18 Hydration from tarp catch).',
    };
  }

  if (s.kind === 'stakes') {
    if (s.hp < s.maxHp && (inv.sticks > 0 || inv.logs > 0)) {
      if (inv.sticks > 0) inv.sticks -= 1;
      else inv.logs -= 1;
      s.hp = Math.min(s.maxHp, s.hp + 70);
      return { changed: true, completedNow: false, message: 'Reinforced Sharpened Log Stakes.' };
    }
    return {
      changed: false,
      completedNow: false,
      message: `Sharpened Log Stakes (${Math.round(s.hp)}/${s.maxHp} HP). Mutants charging into them get impaled!`,
    };
  }

  if (s.kind === 'torch_post') {
    if (!s.lit) {
      s.lit = true;
      s.fuelSeconds = 300;
      return { changed: true, completedNow: false, message: 'Relit Perimeter Torch!' };
    }
    return { changed: false, completedNow: false, message: 'Perimeter Torch burning bright.' };
  }

  return { changed: false, completedNow: false, message: '' };
}

export function stepStructures(world: WorldSimState, dt: number): void {
  for (const s of world.structures) {
    if (s.hitCooldown > 0) s.hitCooldown = Math.max(0, s.hitCooldown - dt);
    if (!s.complete) continue;

    if (s.lit) {
      s.fuelSeconds = Math.max(0, s.fuelSeconds - dt);
      if (s.fuelSeconds <= 0) {
        s.lit = false;
      }
    }

    if (s.kind === 'campfire' && s.lit && s.cooking && !s.cooking.cooked) {
      s.cooking.progress = Math.min(1, s.cooking.progress + dt / 7.5);
      if (s.cooking.progress >= 1) {
        s.cooking.cooked = true;
      }
    }
  }
}

/**
 * Find closest interactable drop or structure within reach (3.4m) in view cone.
 */
export function findHoveredInteractable(
  world: WorldSimState,
  player: PlayerState
): { type: 'drop'; drop: DroppedItem } | { type: 'structure'; structure: StructureEntity } | null {
  const lookX = Math.sin(player.yaw);
  const lookZ = -Math.cos(player.yaw);

  let bestScore = 999;
  let result:
    | { type: 'drop'; drop: DroppedItem }
    | { type: 'structure'; structure: StructureEntity }
    | null = null;

  for (const s of world.structures) {
    const dx = s.x - player.x;
    const dz = s.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 3.7) continue;
    const dot = dist < 0.8 ? 1 : (dx * lookX + dz * lookZ) / dist;
    if (dot < 0.35) continue;
    const score = dist - dot * 0.8;
    if (score < bestScore) {
      bestScore = score;
      result = { type: 'structure', structure: s };
    }
  }

  for (const d of world.drops) {
    if (d.looted) continue;
    const dx = d.x - player.x;
    const dz = d.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 3.4) continue;
    const dot = dist < 0.9 ? 1 : (dx * lookX + dz * lookZ) / dist;
    if (dot < 0.32) continue;
    const score = dist - dot * 0.9;
    if (score < bestScore) {
      bestScore = score;
      result = { type: 'drop', drop: d };
    }
  }

  return result;
}

export function interactWithHovered(
  world: WorldSimState,
  player: PlayerState,
  inv: InventoryState
): { ok: boolean; message: string; unlockedAxe?: boolean } {
  const target = findHoveredInteractable(world, player);
  if (!target) {
    return { ok: false, message: '' };
  }

  if (target.type === 'structure') {
    const res = contributeToStructure(target.structure, inv, player);
    return { ok: res.changed, message: res.message };
  }

  const d = target.drop;
  if (d.kind === 'log') {
    if (inv.logs >= MAX_CARRIED_LOGS) {
      return { ok: false, message: `Hands full (${MAX_CARRIED_LOGS}/${MAX_CARRIED_LOGS} Logs). Press [G] to set one down or [E] at blueprint.` };
    }
    inv.logs += 1;
    d.looted = true;
    return { ok: true, message: `Hoisted Timber Log (${inv.logs}/${MAX_CARRIED_LOGS} on shoulder).` };
  }

  if (d.kind === 'stick') {
    addResource(inv, 'sticks', d.amount);
    d.looted = true;
    return { ok: true, message: `Picked up ${d.amount}x Stick.` };
  }

  if (d.kind === 'stone') {
    addResource(inv, 'stones', d.amount);
    d.looted = true;
    return { ok: true, message: `Picked up ${d.amount}x Stone.` };
  }

  if (d.kind === 'resin') {
    addResource(inv, 'resin', d.amount);
    d.looted = true;
    return { ok: true, message: `Collected ${d.amount}x Pine Sap Resin.` };
  }

  if (d.kind === 'spear_pickup') {
    inv.unlockedWeapons.spear = true;
    if (player.equippedWeapon === 'hands') player.equippedWeapon = 'spear';
    d.looted = true;
    return { ok: true, message: 'Retrieved Crafted Spear.' };
  }

  if (d.kind === 'arrow_pickup') {
    addResource(inv, 'arrows', d.amount);
    d.looted = true;
    return { ok: true, message: 'Recovered Stone Arrow.' };
  }

  if (d.kind === 'luggage') {
    d.looted = true;
    const parts: string[] = [];
    let unlockedAxe = false;
    const c = d.luggageContents ?? {};
    if (c.unlockAxe) {
      inv.unlockedWeapons.axe = true;
      player.equippedWeapon = 'axe';
      unlockedAxe = true;
      parts.push('TACTICAL SURVIVAL AXE');
    }
    if (c.unlockSpear) {
      inv.unlockedWeapons.spear = true;
      parts.push('HUNTING SPEAR [2]');
    }
    if (c.unlockFlareGun) {
      inv.unlockedWeapons.flare_gun = true;
      if (!c.unlockAxe) {
        player.equippedWeapon = 'flare_gun';
      }
      parts.push('26.5MM FLARE PISTOL [6]');
    }
    if (c.bonusArmor && c.bonusArmor > 0) {
      player.vitals.armor = clamp(player.vitals.armor + c.bonusArmor, 0, 100);
      parts.push(`+${c.bonusArmor} KEVLAR ARMOR`);
    }
    for (const [k, v] of Object.entries(c)) {
      if (
        k === 'unlockAxe' ||
        k === 'unlockSpear' ||
        k === 'unlockFlareGun' ||
        k === 'bonusArmor' ||
        typeof v !== 'number' ||
        v <= 0
      ) {
        continue;
      }
      const resId = k as keyof Omit<
        typeof c,
        'unlockAxe' | 'unlockSpear' | 'unlockFlareGun' | 'bonusArmor'
      >;
      addResource(inv, resId, v);
      parts.push(`${v}x ${resId.replace('_', ' ')}`);
    }
    return {
      ok: true,
      unlockedAxe,
      message: `Looted ${parts.join(', ')}!`,
    };
  }

  return { ok: false, message: '' };
}

// ============================================================================
// SKILL-BASED FISHING (TENSION ROD + 360° SPEAR-FISHING)
// ============================================================================

export function castFishingLine(
  world: WorldSimState,
  player: PlayerState
): { ok: boolean; message: string } {
  const f = world.fishing;
  if (f.phase !== 'idle' && f.phase !== 'landed' && f.phase !== 'snapped') {
    // Cancel/reel back in
    f.phase = 'idle';
    return { ok: true, message: 'Reeled line in.' };
  }

  const dirX = Math.sin(player.yaw);
  const dirZ = -Math.cos(player.yaw);

  // Test cast distances 8m..22m for fishable water
  for (let dist = 13; dist <= 23; dist += 2.5) {
    const bx = player.x + dirX * dist;
    const bz = player.z + dirZ * dist;
    if (isFishableWater(bx, bz)) {
      f.phase = 'bobber_waiting';
      f.bobberX = bx;
      f.bobberY = WATER_LEVEL + 0.05;
      f.bobberZ = bz;
      f.timer = 2.0 + Math.random() * 2.2;
      f.tension = 15;
      f.fishPulling = false;
      f.pullSwitchTimer = 1.2;
      f.distanceRemaining = dist * 0.85;
      f.hookedFishId = null;
      f.message = 'Bobber cast! Watch for the strike splash...';
      return { ok: true, message: f.message };
    }
  }

  // Also test shorter 7m..12m in case standing right in surf
  for (let dist = 7; dist <= 12; dist += 2.0) {
    const bx = player.x + dirX * dist;
    const bz = player.z + dirZ * dist;
    if (isFishableWater(bx, bz)) {
      f.phase = 'bobber_waiting';
      f.bobberX = bx;
      f.bobberY = WATER_LEVEL + 0.05;
      f.bobberZ = bz;
      f.timer = 1.8 + Math.random() * 1.8;
      f.tension = 15;
      f.fishPulling = false;
      f.pullSwitchTimer = 1.1;
      f.distanceRemaining = dist * 0.9;
      f.hookedFishId = null;
      f.message = 'Bobber cast into shallow surf! Wait for bite...';
      return { ok: true, message: f.message };
    }
  }

  return {
    ok: false,
    message: 'Aim toward coastal water or cove shallows to cast!',
  };
}

export function stepFishing(
  world: WorldSimState,
  player: PlayerState,
  inv: InventoryState,
  dt: number,
  holdingReel: boolean,
  strikeClicked: boolean
): { caughtFish: boolean; snapped: boolean; splashBite: boolean } {
  let caughtFish = false;
  let snapped = false;
  let splashBite = false;

  // Update swimming 3D fish schools around the 360° shoreline
  for (const fish of world.fish) {
    if (!fish.alive) {
      fish.respawnTimer -= dt;
      if (fish.respawnTimer <= 0) {
        fish.alive = true;
        fish.x = fish.homeX;
        fish.z = fish.homeZ;
      }
      continue;
    }

    fish.yaw += Math.sin(fish.id * 1.7 + performanceNowSafe() * 0.0012) * 0.9 * dt;
    const nx = fish.x + Math.sin(fish.yaw) * fish.speed * dt;
    const nz = fish.z - Math.cos(fish.yaw) * fish.speed * dt;
    const nh = getTerrainHeight(nx, nz);

    // Keep fish in shallow coastal water (-3.2m..-0.3m) and near home territory
    if (nh < -0.28 && nh > -3.4 && Math.hypot(nx - fish.homeX, nz - fish.homeZ) < 18) {
      fish.x = nx;
      fish.z = nz;
      fish.y = clamp(nh + 0.35, WATER_LEVEL - 0.85, WATER_LEVEL - 0.18);
    } else {
      fish.yaw += Math.PI * 0.68;
    }
  }

  const f = world.fishing;
  if (f.phase === 'idle' || f.phase === 'landed' || f.phase === 'snapped') {
    if (f.timer > 0) {
      f.timer -= dt;
      if (f.timer <= 0) f.phase = 'idle';
    }
    return { caughtFish, snapped, splashBite };
  }

  if (f.phase === 'bobber_waiting') {
    f.timer -= dt;
    if (f.timer <= 0) {
      f.phase = 'bite_window';
      f.timer = 1.75; // 1.75 seconds to set the hook!
      f.bobberY = WATER_LEVEL - 0.16;
      f.message = 'FISH ON! CLICK [LMB] NOW TO SET HOOK!';
      splashBite = true;
    }
    return { caughtFish, snapped, splashBite };
  }

  if (f.phase === 'bite_window') {
    if (strikeClicked) {
      f.phase = 'reeling';
      f.tension = 32;
      f.fishPulling = false;
      f.pullSwitchTimer = 1.4;
      f.message = 'HOOKED! Hold [LMB] to reel — release when fish surges RED!';
      return { caughtFish, snapped, splashBite };
    }
    f.timer -= dt;
    if (f.timer <= 0) {
      f.phase = 'bobber_waiting';
      f.bobberY = WATER_LEVEL + 0.05;
      f.timer = 2.2;
      f.message = 'Missed the nibble... waiting for next bite.';
    }
    return { caughtFish, snapped, splashBite };
  }

  if (f.phase === 'reeling') {
    f.pullSwitchTimer -= dt;
    if (f.pullSwitchTimer <= 0) {
      f.fishPulling = !f.fishPulling;
      f.pullSwitchTimer = f.fishPulling ? 0.95 + Math.random() * 0.7 : 1.35 + Math.random() * 0.9;
    }

    if (holdingReel) {
      if (f.fishPulling) {
        // Reeling against a surging fish spikes line strain rapidly toward snap!
        f.tension += 68 * dt;
        f.distanceRemaining -= 1.8 * dt;
      } else {
        // Reeling during slack/calm water pulls fish steadily and stabilizes line tension around 38%
        f.tension += (38 - f.tension) * Math.min(1, 3.5 * dt);
        f.distanceRemaining -= 5.8 * dt;
      }
    } else {
      f.tension = Math.max(8, f.tension - 46 * dt);
      if (f.fishPulling) {
        f.distanceRemaining = Math.min(24, f.distanceRemaining + 1.15 * dt);
      }
    }

    // Move bobber visually toward player
    const toPlayerX = player.x - f.bobberX;
    const toPlayerZ = player.z - f.bobberZ;
    const curDist = Math.max(0.1, Math.hypot(toPlayerX, toPlayerZ));
    const desiredDist = Math.max(1.5, f.distanceRemaining);
    if (curDist > desiredDist) {
      const step = Math.min(curDist - desiredDist, 6 * dt);
      f.bobberX += (toPlayerX / curDist) * step;
      f.bobberZ += (toPlayerZ / curDist) * step;
    }

    if (f.tension >= 100) {
      f.phase = 'snapped';
      f.timer = 1.6;
      f.message = 'LINE OVERSTRESSED! Ease off [LMB] when fish surges.';
      snapped = true;
      return { caughtFish, snapped, splashBite };
    }

    if (f.distanceRemaining <= 0) {
      f.phase = 'landed';
      f.timer = 1.6;
      f.message = 'LANDED COASTAL SALMON (+1 Raw Fish)! Grill it on a Campfire.';
      addResource(inv, 'raw_fish', 1);
      caughtFish = true;
      return { caughtFish, snapped, splashBite };
    }
  }

  return { caughtFish, snapped, splashBite };
}

function performanceNowSafe(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// ============================================================================
// SPEAR-FISHING, MELEE COMBAT & BALLISTIC PROJECTILES (BOW & THROWN SPEAR)
// ============================================================================

export function spawnProjectile(
  world: WorldSimState,
  kind: 'spear' | 'arrow' | 'flare',
  originX: number,
  originY: number,
  originZ: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  speed: number,
  damage: number
): ProjectileEntity {
  const p: ProjectileEntity = {
    id: world.nextEntityId++,
    kind,
    x: originX,
    y: originY,
    z: originZ,
    vx: dirX * speed,
    vy: dirY * speed,
    vz: dirZ * speed,
    damage,
    active: true,
    age: 0,
  };
  world.projectiles.push(p);
  return p;
}

export function launchZombieRagdoll(
  st: StalkerEntity,
  dirX: number,
  dirZ: number,
  horizSpeed: number,
  upSpeed: number,
  duration: number
): void {
  const len = Math.max(0.01, Math.hypot(dirX, dirZ));
  st.vx = (dirX / len) * horizSpeed;
  st.vz = (dirZ / len) * horizSpeed;
  st.vy = upSpeed;
  st.ragdollTimer = Math.max(st.ragdollTimer ?? 0, duration);
  st.tumblePitch = st.tumblePitch ?? 0.25;
  st.tumbleRoll = st.tumbleRoll ?? 0;
}

export function tryDismemberZombie(
  st: StalkerEntity,
  pushDirX: number,
  pushDirZ: number,
  preferHead: boolean
): DetachedGibEvent | null {
  const isBrute = st.kind === 'pale_brute';
  if (preferHead && st.hp <= 0 && !st.missingHead) {
    st.missingHead = true;
    return {
      kind: 'head',
      x: st.x,
      y: st.y + (isBrute ? 2.0 : 1.6),
      z: st.z,
      vx: pushDirX * 3.8 + (Math.random() - 0.5) * 1.8,
      vy: 3.4 + Math.random() * 1.2,
      vz: pushDirZ * 3.8 + (Math.random() - 0.5) * 1.8,
      isBrute,
    };
  }
  if (!st.missingLeftArm) {
    st.missingLeftArm = true;
    return {
      kind: 'arm',
      x: st.x - 0.25,
      y: st.y + (isBrute ? 1.55 : 1.25),
      z: st.z,
      vx: pushDirX * 3.2 - pushDirZ * 1.6,
      vy: 2.8 + Math.random() * 1.0,
      vz: pushDirZ * 3.2 + pushDirX * 1.6,
      isBrute,
    };
  }
  if (!st.missingRightArm) {
    st.missingRightArm = true;
    return {
      kind: 'arm',
      x: st.x + 0.25,
      y: st.y + (isBrute ? 1.55 : 1.25),
      z: st.z,
      vx: pushDirX * 3.2 + pushDirZ * 1.6,
      vy: 2.8 + Math.random() * 1.0,
      vz: pushDirZ * 3.2 - pushDirX * 1.6,
      isBrute,
    };
  }
  return null;
}

export interface CombatEvents {
  hitmarker: boolean;
  headshot: boolean;
  counterStrike?: boolean;
  dismembered?: boolean;
  gibEvents?: DetachedGibEvent[];
  caughtFishBySpear: boolean;
  retrievedSpearFromWater?: boolean;
  huntedMeatCount: number;
  killedStalkerCount: number;
}

export function stepProjectiles(
  world: WorldSimState,
  inv: InventoryState,
  dt: number,
  player?: PlayerState
): CombatEvents {
  const events: CombatEvents = {
    hitmarker: false,
    headshot: false,
    dismembered: false,
    gibEvents: [],
    caughtFishBySpear: false,
    retrievedSpearFromWater: false,
    huntedMeatCount: 0,
    killedStalkerCount: 0,
  };

  const gravity = 11.5;

  for (const p of world.projectiles) {
    if (!p.active) continue;
    p.age += dt;
    if (p.age > 8.0) {
      dropProjectilePickup(world, p);
      p.active = false;
      continue;
    }

    const subSteps = 3;
    const sdt = dt / subSteps;
    for (let s = 0; s < subSteps && p.active; s++) {
      const gravScale = p.kind === 'flare' ? 0.22 : p.kind === 'arrow' ? 0.68 : 1.0;
      p.vy -= gravity * sdt * gravScale;
      p.x += p.vx * sdt;
      p.y += p.vy * sdt;
      p.z += p.vz * sdt;

      // 1. Check Spear-Fishing / Bow-Fishing against 3D swimming fish!
      if (p.kind !== 'flare') {
        for (const fish of world.fish) {
          if (!fish.alive) continue;
          if (Math.hypot(p.x - fish.x, p.z - fish.z) < 1.15 && Math.abs(p.y - fish.y) < 1.1) {
            fish.alive = false;
            fish.respawnTimer = 35;
            addResource(inv, 'raw_fish', 1);
            events.hitmarker = true;
            events.caughtFishBySpear = true;
            if (p.kind === 'spear') {
              inv.unlockedWeapons.spear = true;
              if (player && player.equippedWeapon === 'hands') {
                player.equippedWeapon = 'spear';
              }
            }
            p.active = false;
            break;
          }
        }
        if (!p.active) break;
      }

      // 2. Check Zombies / Brutes (with headshot dismemberment & Flare Gun incendiary blast!)
      for (const st of world.stalkers) {
        if (st.behavior === 'dead') continue;
        const bodyRadius = (st.kind === 'pale_brute' ? 0.88 : 0.62) + (p.kind === 'flare' ? 0.25 : 0);
        const headY = st.y + (st.kind === 'pale_brute' ? 2.15 : 1.62);
        const horiz = Math.hypot(p.x - st.x, p.z - st.z);
        if (horiz < bodyRadius && p.y >= st.y - 0.1 && p.y <= headY + 0.45) {
          const isHeadshot = Math.abs(p.y - headY) < 0.38;
          const dmg = p.kind === 'flare' ? p.damage : p.damage * (isHeadshot ? 2.2 : 1.0);
          st.hp -= dmg;
          st.hitFlash = 1.0;
          events.hitmarker = true;
          if (isHeadshot || p.kind === 'flare') events.headshot = true;

          const pSpeed = Math.max(0.01, Math.hypot(p.vx, p.vz));
          const pDirX = p.vx / pSpeed;
          const pDirZ = p.vz / pSpeed;

          if (p.kind === 'flare') {
            st.burnTimer = 7.5;
            launchZombieRagdoll(st, pDirX, pDirZ, 7.8, 3.6, 1.45);
            // Splash magnesium fire to nearby zombies within 3.4m!
            for (const other of world.stalkers) {
              if (other === st || other.behavior === 'dead') continue;
              if (Math.hypot(other.x - p.x, other.z - p.z) < 3.4) {
                other.hp -= 45;
                other.burnTimer = 5.5;
                other.hitFlash = 1.0;
                other.behavior = other.hp <= 0 ? 'dead' : 'burning';
                other.stateTimer = other.hp <= 0 ? 8.0 : 2.5;
                launchZombieRagdoll(other, other.x - p.x, other.z - p.z, 5.2, 2.4, 1.1);
                if (other.hp <= 0) {
                  addResource(inv, 'bones', other.kind === 'pale_brute' ? 2 : 1);
                  events.killedStalkerCount++;
                }
              }
            }
          }

          if (isHeadshot || p.kind === 'flare' || st.hp <= 0) {
            const gib = tryDismemberZombie(st, pDirX, pDirZ, isHeadshot);
            if (gib) {
              events.dismembered = true;
              events.gibEvents!.push(gib);
            }
          }

          if (st.hp <= 0) {
            st.behavior = 'dead';
            st.stateTimer = 8.0;
            launchZombieRagdoll(st, pDirX, pDirZ, 6.2, 2.6, 1.8);
            addResource(inv, 'bones', st.kind === 'pale_brute' ? 2 : 1);
            events.killedStalkerCount++;
            if (player) {
              player.vitals.health = clamp(player.vitals.health + 18, 0, 100);
              player.vitals.stamina = clamp(player.vitals.stamina + 35, 0, 100);
            }
          } else if (p.kind === 'flare') {
            st.behavior = 'burning';
            st.stateTimer = 2.6;
          } else {
            st.behavior = 'flinching';
            st.stateTimer = 0.75;
          }

          dropProjectilePickup(world, p);
          p.active = false;
          break;
        }
      }
      if (!p.active) break;

      // 3. Check Wildlife Hunting
      for (const w of world.wildlife) {
        if (!w.alive) continue;
        const rad = w.kind === 'hare' ? 0.55 : 0.85;
        const height = w.kind === 'hare' ? 0.65 : 1.35;
        if (Math.hypot(p.x - w.x, p.z - w.z) < rad && p.y >= w.y - 0.2 && p.y <= w.y + height) {
          w.hp -= p.damage * 1.25;
          w.hitFlash = 1.0;
          events.hitmarker = true;
          if (w.hp <= 0) {
            w.alive = false;
            w.respawnTimer = 55;
            const meatYield = w.kind === 'hare' ? 1 : 2;
            addResource(inv, 'raw_meat', meatYield);
            addResource(inv, 'cloth', 1);
            events.huntedMeatCount += meatYield;
          } else {
            w.state = 'flee';
            w.stateTimer = 5.0;
          }
          dropProjectilePickup(world, p);
          p.active = false;
          break;
        }
      }
      if (!p.active) break;

      // 4. Terrain / deep ocean impact
      const groundY = getTerrainHeight(p.x, p.z);
      const impactFloor = groundY < WATER_LEVEL - 0.65 ? Math.max(groundY, WATER_LEVEL - 0.9) : groundY;
      if (p.y <= impactFloor) {
        p.y = impactFloor;
        dropProjectilePickup(world, p);
        p.active = false;
        break;
      }
    }
  }

  // Deterministic simulation-step cord retrieval for spears landing in coastal/deep water
  for (const d of world.drops) {
    if (!d.looted && d.kind === 'spear_pickup' && d.tetherTimer !== undefined) {
      d.tetherTimer -= dt;
      if (d.tetherTimer <= 0) {
        d.looted = true;
        inv.unlockedWeapons.spear = true;
        if (player && player.equippedWeapon === 'hands') {
          player.equippedWeapon = 'spear';
        }
        events.retrievedSpearFromWater = true;
      }
    }
  }

  // Prune spent projectiles and looted transient drops to prevent unbounded memory growth
  if (world.projectiles.some((p) => !p.active)) {
    world.projectiles = world.projectiles.filter((p) => p.active);
  }
  if (world.drops.some((d) => d.looted && d.kind !== 'luggage')) {
    world.drops = world.drops.filter((d) => !d.looted || d.kind === 'luggage');
  }

  return events;
}

function dropProjectilePickup(world: WorldSimState, p: ProjectileEntity): void {
  const terrainH = getTerrainHeight(p.x, p.z);
  const groundY = Math.max(WATER_LEVEL - 0.25, terrainH);

  if (p.kind === 'flare') {
    // Spawn sizzling 18-second Magnesium Road/Distress Flare on impact!
    world.groundFlares.push({
      id: world.nextEntityId++,
      x: p.x,
      y: groundY + 0.06,
      z: p.z,
      burnRemaining: 18.0,
    });
    return;
  }

  const yaw = Math.atan2(p.vx, -p.vz);
  const inSurfOrDeep = terrainH < WATER_LEVEL - 0.65;
  world.drops.push({
    id: world.nextEntityId++,
    kind: p.kind === 'spear' ? 'spear_pickup' : 'arrow_pickup',
    x: p.x,
    y: groundY + 0.08,
    z: p.z,
    yaw,
    amount: 1,
    looted: false,
    tetherTimer: p.kind === 'spear' && inSurfOrDeep ? 1.1 : undefined,
    label: p.kind === 'spear' ? 'Crafted Spear' : 'Stone Arrow',
  });
}

/**
 * Melee swing / thrust with Axe, Spear, Pitch Torch, or Bare Hands against Stalkers, Wildlife & shallow Fish.
 * Includes wide-arc forgiving cleave, close-range melee step-in magnetism, windup counter-crits, and triumph heal!
 */
export function performMeleeStrike(
  world: WorldSimState,
  player: PlayerState,
  inv: InventoryState,
  weapon: 'axe' | 'spear' | 'torch' | 'hands'
): CombatEvents {
  const events: CombatEvents = {
    hitmarker: false,
    headshot: false,
    counterStrike: false,
    dismembered: false,
    gibEvents: [],
    caughtFishBySpear: false,
    huntedMeatCount: 0,
    killedStalkerCount: 0,
  };

  const reach =
    weapon === 'spear' ? 4.25 : weapon === 'axe' ? 3.65 : weapon === 'torch' ? 3.25 : 2.95;
  const baseDamage =
    weapon === 'axe' ? 48 : weapon === 'spear' ? 44 : weapon === 'torch' ? 28 : 30;

  const lookX = Math.sin(player.yaw);
  const lookZ = -Math.cos(player.yaw);

  // Subtle close-range melee lunge / magnetism toward nearest stalker in front of player
  let lungeTarget: StalkerEntity | null = null;
  let lungeDist = reach + 0.75;
  for (const st of world.stalkers) {
    if (st.behavior === 'dead') continue;
    const dx = st.x - player.x;
    const dz = st.z - player.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.9 || d > lungeDist) continue;
    const dot = (dx * lookX + dz * lookZ) / d;
    if (dot > 0.35) {
      lungeTarget = st;
      lungeDist = d;
    }
  }
  if (lungeTarget) {
    const stepAmt = Math.min(0.45, lungeDist - 1.65);
    const nx = player.x + lookX * stepAmt;
    const nz = player.z + lookZ * stepAmt;
    const nh = getTerrainHeight(nx, nz);
    if (nh > WATER_LEVEL - 1.0) {
      player.x = nx;
      player.z = nz;
      player.y = Math.max(player.y, nh + (player.crouching ? 1.12 : 1.72));
    }
  }

  // 1. Spear-fishing / Axe-fishing melee jab in shallow surf!
  if (weapon === 'spear' || weapon === 'axe') {
    for (const fish of world.fish) {
      if (!fish.alive) continue;
      const dx = fish.x - player.x;
      const dz = fish.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist > reach + 0.5) continue;
      const dot = (dx * lookX + dz * lookZ) / Math.max(0.01, dist);
      if (dot < 0.42) continue;

      fish.alive = false;
      fish.respawnTimer = 35;
      addResource(inv, 'raw_fish', 1);
      events.hitmarker = true;
      events.caughtFishBySpear = true;
      return events;
    }
  }

  // 2. Stalkers & Mutants (wide forgiving cleave + 360° personal-space protection!)
  for (const st of world.stalkers) {
    if (st.behavior === 'dead') continue;
    const dx = st.x - player.x;
    const dz = st.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > reach) continue;
    const dot = dist < 1.65 ? 1 : (dx * lookX + dz * lookZ) / dist;
    if (dot < -0.15) continue;

    // Counter-Strike bonus if interrupting a winding-up or point-blank charging stalker!
    const isCounter = st.behavior === 'windup' || (st.behavior === 'charging' && dist < 2.5);
    const finalDamage = Math.round(baseDamage * (isCounter ? 1.5 : 1.0));

    st.hp -= finalDamage;
    st.hitFlash = 1.0;
    events.hitmarker = true;
    if (isCounter) {
      events.counterStrike = true;
      events.headshot = true;
    }

    // Heavy stagger, dismemberment (on blade/counter/finisher) & ragdoll knockdown!
    const pushDirX = dist > 0.08 ? dx / dist : lookX;
    const pushDirZ = dist > 0.08 ? dz / dist : lookZ;

    if (weapon === 'axe' || weapon === 'spear' || isCounter || st.hp <= 0) {
      const gib = tryDismemberZombie(st, pushDirX, pushDirZ, isCounter && weapon === 'axe');
      if (gib) {
        events.dismembered = true;
        events.gibEvents!.push(gib);
      }
    }

    if (isCounter || st.hp <= 0) {
      launchZombieRagdoll(st, pushDirX, pushDirZ, st.hp <= 0 ? 6.5 : 5.2, 2.5, st.hp <= 0 ? 1.8 : 1.05);
    } else {
      const nx = st.x + pushDirX * 1.55;
      const nz = st.z + pushDirZ * 1.55;
      if (getTerrainHeight(nx, nz) > WATER_LEVEL - 0.5) {
        st.x = nx;
        st.z = nz;
        st.y = getTerrainHeight(st.x, st.z);
      }
    }

    if (weapon === 'torch') {
      st.burnTimer = 5.0;
      st.behavior = 'burning';
      st.stateTimer = 2.4;
    } else if (st.hp > 0) {
      st.behavior = 'flinching';
      st.stateTimer = isCounter ? 1.35 : 0.95;
      st.attackCooldown = Math.max(st.attackCooldown, 1.1);
    }

    if (st.hp <= 0) {
      st.behavior = 'dead';
      st.stateTimer = 8.0;
      addResource(inv, 'bones', st.kind === 'pale_brute' ? 2 : 1);
      events.killedStalkerCount++;
      // Combat Triumph Surge: reward fighting back with instant HP & Stamina recovery!
      player.vitals.health = clamp(player.vitals.health + 18, 0, 100);
      player.vitals.stamina = clamp(player.vitals.stamina + 35, 0, 100);
    }
  }

  // 3. Wildlife
  for (const w of world.wildlife) {
    if (!w.alive) continue;
    const dx = w.x - player.x;
    const dz = w.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > reach) continue;
    const dot = dist < 1.1 ? 1 : (dx * lookX + dz * lookZ) / dist;
    if (dot < 0.25) continue;

    w.hp -= baseDamage;
    w.hitFlash = 1.0;
    events.hitmarker = true;
    if (w.hp <= 0) {
      w.alive = false;
      w.respawnTimer = 55;
      const meatYield = w.kind === 'hare' ? 1 : 2;
      addResource(inv, 'raw_meat', meatYield);
      addResource(inv, 'cloth', 1);
      events.huntedMeatCount += meatYield;
    } else {
      w.state = 'flee';
      w.stateTimer = 5.0;
      w.yaw = Math.atan2(dx, -dz);
    }
  }

  return events;
}

/**
 * Zero-skill Quick Shove / Kick ([Q] or [RMB+LMB]): blasts nearby monsters back, stuns them, and cancels attacks!
 */
export function performTacticalShove(
  world: WorldSimState,
  player: PlayerState,
  inv?: InventoryState
): { hitCount: number; killedCount: number } {
  if (player.shoveCooldown > 0) return { hitCount: 0, killedCount: 0 };
  player.shoveCooldown = 1.05;

  const lookX = Math.sin(player.yaw);
  const lookZ = -Math.cos(player.yaw);
  let hitCount = 0;
  let killedCount = 0;

  for (const st of world.stalkers) {
    if (st.behavior === 'dead') continue;
    const dx = st.x - player.x;
    const dz = st.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 3.95) continue;
    const dot = dist < 2.2 ? 1 : (dx * lookX + dz * lookZ) / dist;
    if (dot < -0.3) continue;

    hitCount++;
    st.hp -= 20;
    st.hitFlash = 1.0;

    const px = dist > 0.08 ? dx / dist : lookX;
    const pz = dist > 0.08 ? dz / dist : lookZ;
    const nx = st.x + px * 2.15;
    const nz = st.z + pz * 2.15;
    if (getTerrainHeight(nx, nz) > WATER_LEVEL - 0.5) {
      st.x = nx;
      st.z = nz;
      st.y = getTerrainHeight(st.x, st.z);
    }
    // Launch zombie into a slope-sliding 3D ragdoll knockdown!
    launchZombieRagdoll(st, px, pz, 5.8, 2.6, 1.25);

    if (player.equippedWeapon === 'torch') {
      st.burnTimer = 4.5;
      st.behavior = 'burning';
      st.stateTimer = 2.2;
    } else if (st.hp > 0) {
      st.behavior = 'flinching';
      st.stateTimer = 1.45;
      st.attackCooldown = 1.4;
    }

    if (st.hp <= 0) {
      st.behavior = 'dead';
      st.stateTimer = 8.0;
      killedCount++;
      if (inv) addResource(inv, 'bones', st.kind === 'pale_brute' ? 2 : 1);
      player.vitals.health = clamp(player.vitals.health + 18, 0, 100);
      player.vitals.stamina = clamp(player.vitals.stamina + 35, 0, 100);
    }
  }

  return { hitCount, killedCount };
}

/**
 * Finds the most relevant nearby live Stalker/Brute for HUD Target Health Bar & Combat Prompts.
 */
export function findClosestCombatTarget(
  world: WorldSimState,
  player: PlayerState,
  maxDist = 26.0
): { stalker: StalkerEntity; dist: number; inFront: boolean } | null {
  const lookX = Math.sin(player.yaw);
  const lookZ = -Math.cos(player.yaw);
  let best: { stalker: StalkerEntity; dist: number; inFront: boolean } | null = null;
  let bestScore = 999;

  for (const st of world.stalkers) {
    if (st.behavior === 'dead') continue;
    const dx = st.x - player.x;
    const dz = st.z - player.z;
    const dist = Math.hypot(dx, dz);
    if (dist > maxDist) continue;
    const dot = dist < 0.5 ? 1 : (dx * lookX + dz * lookZ) / dist;
    const score = dist - dot * 5.0;
    if (score < bestScore) {
      bestScore = score;
      best = { stalker: st, dist, inFront: dot > 0.25 };
    }
  }

  return best;
}

// ============================================================================
// WILDLIFE & NOCTURNAL FOREST STALKERS / MUTANTS AI DIRECTOR
// ============================================================================

export function stepWildlife(
  world: WorldSimState,
  player: PlayerState,
  dt: number
): void {
  for (const w of world.wildlife) {
    if (w.hitFlash > 0) w.hitFlash = Math.max(0, w.hitFlash - dt * 4);
    if (!w.alive) {
      w.respawnTimer -= dt;
      if (w.respawnTimer <= 0) {
        w.alive = true;
        w.hp = w.maxHp;
        w.state = 'graze';
      }
      continue;
    }

    const dx = w.x - player.x;
    const dz = w.z - player.z;
    const distToPlayer = Math.hypot(dx, dz);

    // Skittish alert radius depends on player noiseLevel (crouching lets you stalk close!)
    const alertDist = 7.5 + player.noiseLevel * 15.0;
    if (distToPlayer < alertDist && w.state !== 'flee') {
      w.state = 'flee';
      w.stateTimer = 4.2;
      w.yaw = Math.atan2(dx, -dz);
    }

    w.stateTimer -= dt;
    if (w.stateTimer <= 0) {
      if (w.state === 'flee') {
        w.state = 'wander';
        w.stateTimer = 3.0;
      } else if (w.state === 'wander') {
        w.state = 'graze';
        w.stateTimer = 2.5 + Math.random() * 3.0;
      } else {
        w.state = 'wander';
        w.yaw += (Math.random() * 2 - 1) * 1.8;
        w.stateTimer = 2.5 + Math.random() * 3.0;
      }
    }

    if (w.state === 'wander' || w.state === 'flee') {
      const spd = w.state === 'flee' ? w.speed : w.speed * 0.32;
      const nx = w.x + Math.sin(w.yaw) * spd * dt;
      const nz = w.z - Math.cos(w.yaw) * spd * dt;
      const nh = getTerrainHeight(nx, nz);
      if (nh > 1.2 && nh < 17.5 && Math.hypot(nx, nz) < 135) {
        w.x = nx;
        w.z = nz;
        w.y = nh;
      } else {
        w.yaw += Math.PI * 0.75;
      }
    }
  }
}

export function spawnStalkerNearPlayer(
  world: WorldSimState,
  player: PlayerState,
  kind: StalkerKind,
  initialBehavior: StalkerEntity['behavior']
): StalkerEntity | null {
  for (let attempt = 0; attempt < 16; attempt++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = initialBehavior === 'stalking_treeline' ? 28 + Math.random() * 11 : 22 + Math.random() * 12;
    const clamped = clampToPlayableWorld(
      player.x + Math.cos(angle) * dist,
      player.z + Math.sin(angle) * dist
    );
    const h = getTerrainHeight(clamped.x, clamped.z);
    if (h < 0.8) continue;

    const maxHp = kind === 'pale_brute' ? 165 : 85;
    const st: StalkerEntity = {
      id: world.nextEntityId++,
      kind,
      x: clamped.x,
      y: h,
      z: clamped.z,
      vx: 0,
      vz: 0,
      yaw: Math.atan2(player.x - clamped.x, -(player.z - clamped.z)),
      hp: maxHp,
      maxHp,
      behavior: initialBehavior,
      stateTimer: 3.5 + Math.random() * 3.0,
      attackCooldown: 0,
      burnTimer: 0,
      hitFlash: 0,
      animPhase: Math.random() * 10,
    };
    world.stalkers.push(st);
    return st;
  }
  return null;
}

export interface StalkerStepEvents {
  playerHitDamage: number;
  blockedAttack: boolean;
  triggeredSecondWind: boolean;
  stalkerWindingUp: boolean;
  zombieGroan?: { distance: number; snarl: boolean };
  stalkerImpaledOnStakes: boolean;
  killedStalkerCount: number;
  newScoutSpawned: boolean;
  newNightWaveSpawned: boolean;
}

export function stepStalkersAndDirector(
  world: WorldSimState,
  player: PlayerState,
  timePhase: TimeOfDayPhase,
  hours: number,
  dt: number,
  inv?: InventoryState
): StalkerStepEvents {
  const events: StalkerStepEvents = {
    playerHitDamage: 0,
    blockedAttack: false,
    triggeredSecondWind: false,
    stalkerWindingUp: false,
    stalkerImpaledOnStakes: false,
    killedStalkerCount: 0,
    newScoutSpawned: false,
    newNightWaveSpawned: false,
  };

  // Cooldowns & passive Adrenaline Second-Wind recharge
  const inParryWindow = player.blockRaiseTimer > 0;
  if (player.shoveCooldown > 0) player.shoveCooldown = Math.max(0, player.shoveCooldown - dt);
  if (player.blockRaiseTimer > 0) player.blockRaiseTimer = Math.max(0, player.blockRaiseTimer - dt);
  if (player.adrenalineCharges < 3) {
    player.adrenalineRechargeTimer += dt;
    if (player.adrenalineRechargeTimer >= 48.0) {
      player.adrenalineRechargeTimer = 0;
      player.adrenalineCharges += 1;
    }
  }

  // Step active sizzling Ground Flares & ignite zombies walking over them!
  for (const gf of world.groundFlares) {
    gf.burnRemaining -= dt;
  }
  if (world.groundFlares.some((gf) => gf.burnRemaining <= 0)) {
    world.groundFlares = world.groundFlares.filter((gf) => gf.burnRemaining > 0);
  }

  // Prune expired dead bodies
  world.stalkers = world.stalkers.filter(
    (s) => !(s.behavior === 'dead' && s.stateTimer <= 0)
  );

  const livingStalkers = world.stalkers.filter((s) => s.behavior !== 'dead');

  // Periodic spatial raspy zombie groans / snarls
  if (livingStalkers.length > 0) {
    world.zombieGroanCooldown -= dt;
    if (world.zombieGroanCooldown <= 0) {
      let nearest = livingStalkers[0];
      let nearestD = Math.hypot(nearest.x - player.x, nearest.z - player.z);
      for (const ls of livingStalkers) {
        const d = Math.hypot(ls.x - player.x, ls.z - player.z);
        if (d < nearestD) {
          nearest = ls;
          nearestD = d;
        }
      }
      if (nearestD < 38) {
        events.zombieGroan = {
          distance: nearestD,
          snarl: nearest.behavior === 'charging' || nearest.behavior === 'burning',
        };
      }
      world.zombieGroanCooldown = 3.2 + Math.random() * 2.8;
    }
  }

  // Wave & Scout Director (capped at max 3 active stalkers so combat stays fair & hero-paced)
  world.waveSpawnCooldown -= dt;
  if (timePhase === 'dusk' && world.waveSpawnCooldown <= 0 && livingStalkers.length < 2) {
    if (spawnStalkerNearPlayer(world, player, 'stalker', 'stalking_treeline')) {
      events.newScoutSpawned = true;
      world.waveSpawnCooldown = 15.0;
    }
  } else if (timePhase === 'night' && world.waveSpawnCooldown <= 0 && livingStalkers.length < 3) {
    world.nightWaveIndex += 1;
    const packCount = Math.min(2, 1 + Math.floor(world.nightWaveIndex / 2));
    for (let i = 0; i < packCount; i++) {
      const kind: StalkerKind =
        world.nightWaveIndex >= 2 && i === 0 && (hours >= 22.5 || hours < 4.8)
          ? 'pale_brute'
          : 'stalker';
      spawnStalkerNearPlayer(world, player, kind, i === 0 ? 'charging' : 'circling');
    }
    events.newNightWaveSpawned = true;
    world.waveSpawnCooldown = 24.0;
  } else if (timePhase === 'dawn') {
    for (const st of livingStalkers) {
      st.behavior = 'retreating';
    }
  }

  // Action-movie slot pacing: limit simultaneous active chargers/windups to 2
  let activeAttackers = world.stalkers.filter(
    (s) => s.behavior === 'charging' || s.behavior === 'windup'
  ).length;

  // Individual Stalker AI + Defensive Stakes & Perimeter Fire Collision
  for (const st of world.stalkers) {
    if (st.hitFlash > 0) st.hitFlash = Math.max(0, st.hitFlash - dt * 4.5);
    st.animPhase += dt * 7.5;

    // Slope-sliding & bouncing 3D Ragdoll Knockdown physics (for both living knocked-down & freshly slain zombies!)
    if ((st.ragdollTimer ?? 0) > 0) {
      st.ragdollTimer = Math.max(0, (st.ragdollTimer ?? 0) - dt);
      const slopeN = getTerrainNormal(st.x, st.z);
      // Accelerate downhill on sloped ridges & beaches!
      if (1 - slopeN.y > 0.06) {
        st.vx += slopeN.x * 12.5 * dt;
        st.vz += slopeN.z * 12.5 * dt;
      }
      st.vy = (st.vy ?? 0) - 16.5 * dt;

      const rx = st.x + st.vx * dt;
      const rz = st.z + st.vz * dt;
      const rGround = getTerrainHeight(rx, rz);
      if (rGround > WATER_LEVEL - 0.65) {
        st.x = rx;
        st.z = rz;
      }
      const curGround = getTerrainHeight(st.x, st.z);
      st.y += (st.vy ?? 0) * dt;
      if (st.y <= curGround) {
        st.y = curGround;
        st.vy = Math.abs(st.vy ?? 0) > 1.8 ? -(st.vy ?? 0) * 0.34 : 0;
        // Ground friction
        const drag = Math.max(0, 1 - 3.6 * dt);
        st.vx *= drag;
        st.vz *= drag;
      }
      const hSpd = Math.hypot(st.vx, st.vz);
      st.tumblePitch = (st.tumblePitch ?? 0) + hSpd * dt * 2.2;
      st.tumbleRoll = (st.tumbleRoll ?? 0) + hSpd * dt * 1.4;

      if (st.behavior === 'dead') {
        st.stateTimer -= dt;
      }
      continue;
    }

    if (st.behavior === 'dead') {
      st.stateTimer -= dt;
      continue;
    }

    // Check active Ground Flares (sizzling crimson road/pistol flares ignite zombies!)
    for (const gf of world.groundFlares) {
      if (Math.hypot(st.x - gf.x, st.z - gf.z) < 2.45) {
        st.burnTimer = Math.max(st.burnTimer, 4.0);
        if (st.behavior !== 'burning') {
          st.behavior = 'burning';
          st.stateTimer = 1.8;
        }
      }
    }

    if (st.attackCooldown > 0) st.attackCooldown = Math.max(0, st.attackCooldown - dt);

    // Fire DoT from Pitch Torch / Campfire / Perimeter Torch!
    if (st.burnTimer > 0) {
      st.burnTimer -= dt;
      st.hp -= 12.0 * dt;
      if (st.hp <= 0) {
        st.behavior = 'dead';
        st.stateTimer = 8.0;
        events.killedStalkerCount++;
        if (inv) addResource(inv, 'bones', st.kind === 'pale_brute' ? 2 : 1);
        player.vitals.health = clamp(player.vitals.health + 18, 0, 100);
        player.vitals.stamina = clamp(player.vitals.stamina + 35, 0, 100);
        continue;
      }
    }

    const toPlayerX = player.x - st.x;
    const toPlayerZ = player.z - st.z;
    const dist = Math.max(0.01, Math.hypot(toPlayerX, toPlayerZ));
    const dirX = toPlayerX / dist;
    const dirZ = toPlayerZ / dist;

    let moveX = 0;
    let moveZ = 0;
    const baseSpeed = st.kind === 'pale_brute' ? 4.15 : 5.05;

    st.stateTimer -= dt;

    if (st.behavior === 'stalking_treeline') {
      // Scouting: observe player from ~20-34m; engage if player rushes in to fight (< 11m), flee if spotlighted/near perimeter fire at dusk
      st.yaw = Math.atan2(dirX, -dirZ);
      const tangentX = -dirZ;
      const tangentZ = dirX;
      moveX = tangentX * Math.sin(st.id * 2.1 + st.animPhase * 0.25) * 2.0;
      moveZ = tangentZ * Math.sin(st.id * 2.1 + st.animPhase * 0.25) * 2.0;

      const nearPerimeterFire = world.structures.some(
        (s) =>
          s.complete &&
          s.lit &&
          (s.kind === 'campfire' || s.kind === 'torch_post') &&
          Math.hypot(st.x - s.x, st.z - s.z) < 10.5
      );

      if ((player.flashlightOn && dist < 21) || nearPerimeterFire) {
        st.behavior = 'retreating';
        st.stateTimer = 4.0;
      } else if (dist < 11.5) {
        if (timePhase === 'dusk') {
          st.behavior = 'retreating';
          st.stateTimer = 4.0;
        } else {
          st.behavior = 'charging';
          st.stateTimer = 4.5;
        }
      } else if (timePhase === 'night') {
        st.behavior = 'circling';
        st.stateTimer = 3.0;
      }
    } else if (st.behavior === 'circling') {
      st.yaw = Math.atan2(dirX, -dirZ);
      const side = st.id % 2 === 0 ? 1 : -1;
      const desiredDist = 9.0;
      const radialPush = clamp((dist - desiredDist) * 0.45, -1, 1);
      moveX = (-dirZ * side * 0.8 + dirX * radialPush) * baseSpeed * 0.75;
      moveZ = (dirX * side * 0.8 + dirZ * radialPush) * baseSpeed * 0.75;

      if ((st.stateTimer <= 0 || dist < 5.0) && activeAttackers < 2) {
        st.behavior = 'charging';
        st.stateTimer = 4.5;
        activeAttackers++;
      }
    } else if (st.behavior === 'charging') {
      st.yaw = Math.atan2(dirX, -dirZ);
      if (dist > 1.92) {
        moveX = dirX * baseSpeed;
        moveZ = dirZ * baseSpeed;
      } else if (st.attackCooldown <= 0) {
        // Enter telegraphed 0.62s lunge windup so player can easily slash-counter, block, or shove!
        st.behavior = 'windup';
        st.stateTimer = 0.62;
        events.stalkerWindingUp = true;
      }
    } else if (st.behavior === 'windup') {
      st.yaw = Math.atan2(dirX, -dirZ);
      moveX = dirX * 0.65;
      moveZ = dirZ * 0.65;
      if (st.stateTimer <= 0) {
        if (dist <= 2.65) {
          const rawDmg = st.kind === 'pale_brute' ? 16 : 10;
          if (player.blocking) {
            // Guard / Timed Parry! Blocks 80%-100% damage and staggers the attacker!
            const isPerfectParry = inParryWindow;
            const chipDmg = isPerfectParry ? 0 : rawDmg * 0.2;
            if (chipDmg > 0) applyPlayerDamage(player, chipDmg);
            events.blockedAttack = true;
            st.behavior = 'flinching';
            st.stateTimer = isPerfectParry ? 1.65 : 1.25;
            st.hitFlash = 0.85;
            st.x -= dirX * 1.85;
            st.z -= dirZ * 1.85;
          } else {
            events.playerHitDamage += applyPlayerDamage(player, rawDmg);
            st.behavior = 'circling';
            st.stateTimer = 2.4 + Math.random() * 1.4;
          }
          st.attackCooldown = 1.85;

          // Automatic Adrenaline Second-Wind if player health hits 0!
          if (player.vitals.health <= 0 && player.adrenalineCharges > 0) {
            player.adrenalineCharges -= 1;
            player.adrenalineRechargeTimer = 0;
            player.vitals.health = 55;
            player.vitals.armor = clamp(player.vitals.armor + 15, 0, 100);
            player.vitals.stamina = 100;
            events.triggeredSecondWind = true;

            for (const other of world.stalkers) {
              if (other.behavior === 'dead') continue;
              const odx = other.x - player.x;
              const odz = other.z - player.z;
              const od = Math.hypot(odx, odz);
              if (od < 5.5) {
                const px = od > 0.08 ? odx / od : -dirX;
                const pz = od > 0.08 ? odz / od : -dirZ;
                other.x += px * 3.5;
                other.z += pz * 3.5;
                other.y = getTerrainHeight(other.x, other.z);
                other.behavior = 'flinching';
                other.stateTimer = 2.1;
                other.hitFlash = 1.0;
              }
            }
          }
        } else {
          // Player stepped out of reach — monster whiffs!
          st.behavior = 'circling';
          st.stateTimer = 1.6;
          st.attackCooldown = 1.2;
        }
      }
    } else if (st.behavior === 'flinching') {
      moveX = -dirX * 1.8;
      moveZ = -dirZ * 1.8;
      if (st.stateTimer <= 0) {
        st.behavior = timePhase === 'dusk' ? 'retreating' : 'circling';
        st.stateTimer = 2.2;
      }
    } else if (st.behavior === 'burning') {
      st.yaw = Math.atan2(-dirX, dirZ);
      moveX = -dirX * baseSpeed * 0.95 + Math.sin(st.animPhase * 2) * 1.5;
      moveZ = -dirZ * baseSpeed * 0.95 + Math.cos(st.animPhase * 2) * 1.5;
      if (st.stateTimer <= 0) {
        st.behavior = 'circling';
        st.stateTimer = 2.5;
      }
    } else if (st.behavior === 'retreating') {
      st.yaw = Math.atan2(-dirX, dirZ);
      moveX = -dirX * baseSpeed * 1.1;
      moveZ = -dirZ * baseSpeed * 1.1;
      if (dist > 58) {
        st.behavior = 'dead';
        st.stateTimer = 0;
        continue;
      }
    }

    const nx = st.x + moveX * dt;
    const nz = st.z + moveZ * dt;
    const nh = getTerrainHeight(nx, nz);

    // Check Defensive Log Stakes impalement & Perimeter Fire ignition!
    let blockedByStakes = false;
    for (const s of world.structures) {
      if (!s.complete || s.hp <= 0) continue;
      if (s.kind === 'stakes') {
        const sDist = Math.hypot(nx - s.x, nz - s.z);
        if (sDist < 1.95) {
          blockedByStakes = true;
          if (s.hitCooldown <= 0) {
            st.hp -= 46;
            st.hitFlash = 1.0;
            s.hp = Math.max(0, s.hp - 22);
            s.hitCooldown = 0.75;
            events.stalkerImpaledOnStakes = true;

            // Normalize knockback using current (st.x - s.x, st.z - s.z) distance so stalkers never teleport
            const rawDx = st.x - s.x;
            const rawDz = st.z - s.z;
            const curDist = Math.hypot(rawDx, rawDz);
            const pushX = curDist > 0.05 ? rawDx / curDist : -dirX;
            const pushZ = curDist > 0.05 ? rawDz / curDist : -dirZ;
            st.x += pushX * 1.35;
            st.z += pushZ * 1.35;

            if (st.hp <= 0) {
              st.behavior = 'dead';
              st.stateTimer = 8.0;
              events.killedStalkerCount++;
              if (inv) addResource(inv, 'bones', st.kind === 'pale_brute' ? 2 : 1);
            } else {
              st.behavior = 'flinching';
              st.stateTimer = 0.85;
            }
          }
          break;
        }
      } else if ((s.kind === 'campfire' || s.kind === 'torch_post') && s.lit) {
        // Dusk scouts & charging stalkers catch fire if they rush into Campfires or Standing Perimeter Torches
        const fireRadius = s.kind === 'campfire' ? 1.35 : 1.2;
        if (Math.hypot(nx - s.x, nz - s.z) < fireRadius) {
          st.burnTimer = 2.5;
          st.behavior = 'burning';
          st.stateTimer = 1.5;
          blockedByStakes = true;
        }
      }
    }

    if (!blockedByStakes && nh > WATER_LEVEL - 0.35) {
      st.x = nx;
      st.z = nz;
      st.y = nh;
    } else {
      st.y = getTerrainHeight(st.x, st.z);
    }
  }

  return events;
}
