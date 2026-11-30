import { describe, expect, it } from 'vitest';
import {
  BUNKER_SITE,
  clampToPlayableWorld,
  CRASH_SITE,
  getBiome,
  getTerrainHeight,
  getTerrainSlope,
  isFishableWater,
  PLAYER_CRASH_SPAWN,
  WATER_LEVEL,
  WORLD_LIMIT,
} from '../src/world/terrain';
import {
  createFlightIntroState,
  FLIGHT_INTRO_DURATION,
  stepFlightIntro,
} from '../src/sim/flightIntro';
import {
  advanceDayNight,
  createInitialDayNight,
  formatMilitaryTime,
  getTimePhase,
} from '../src/sim/dayNight';
import {
  addResource,
  applyPlayerDamage,
  consumeProvision,
  craftRecipe,
  createInitialInventory,
  createInitialPlayerState,
  MAX_CARRIED_LOGS,
  stepPlayerVitals,
} from '../src/sim/inventoryCrafting';
import {
  castFishingLine,
  chopTreeInFront,
  contributeToStructure,
  createIslandWorldState,
  dropCarriedLog,
  interactWithHovered,
  performMeleeStrike,
  performTacticalShove,
  placeBlueprint,
  spawnProjectile,
  spawnStalkerNearPlayer,
  stepFishing,
  stepProjectiles,
  stepStalkersAndDirector,
  stepStructures,
  stepTrees,
} from '../src/sim/worldEntities';
import {
  respawnPlayerAtCheckpoint,
  stepPlayerMovement,
} from '../src/sim/playerController';

describe('3D Island Terrain & 360° Coastline', () => {
  it('places crash site and player wakeup on dry walkable beach above water', () => {
    const crashH = getTerrainHeight(CRASH_SITE.x, CRASH_SITE.z);
    const spawnH = getTerrainHeight(PLAYER_CRASH_SPAWN.x, PLAYER_CRASH_SPAWN.z);
    expect(crashH).toBeGreaterThan(WATER_LEVEL + 0.5);
    expect(spawnH).toBeGreaterThan(WATER_LEVEL + 0.5);
    expect(getTerrainSlope(PLAYER_CRASH_SPAWN.x, PLAYER_CRASH_SPAWN.z)).toBeLessThan(0.28);
  });

  it('provides fishable shallow coastal water across all 8 compass directions', () => {
    for (let dir = 0; dir < 8; dir++) {
      const angle = (dir / 8) * Math.PI * 2;
      let foundFishable = false;
      for (let r = 65; r <= 190; r += 3) {
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        if (isFishableWater(x, z)) {
          foundFishable = true;
          break;
        }
      }
      expect(foundFishable).toBe(true);
    }
  });

  it('sculpts distinct pine forest interior, northern rocky ridge, and deep ocean', () => {
    expect(getBiome(0, 0)).toBe('pine_forest');
    expect(getTerrainHeight(10, -68)).toBeGreaterThan(17);
    expect(getBiome(210, 210)).toBe('deep_ocean');

    const clamped = clampToPlayableWorld(500, -500);
    expect(Math.hypot(clamped.x, clamped.z)).toBeCloseTo(WORLD_LIMIT, 3);
    expect(clampToPlayableWorld(0, 0)).toEqual({ x: 0, z: 0 });
  });
});

describe('Playable 3D NYC -> Thunderstorm -> Island Crash Intro', () => {
  it('transitions from NYC climbout through engine lightning strike to beach crash', () => {
    const flight = createFlightIntroState(2026);
    expect(flight.stage).toBe('nyc_climbout');

    let sawEngineStrike = false;
    let sawImpact = false;

    for (let t = 0; t < 310; t++) {
      const ev = stepFlightIntro(flight, 0.1, {
        rollInput: 0.1,
        pitchInput: 0.05,
        suppressFirePressed: flight.engineFire && !flight.fireSuppressed,
      });
      if (ev.lightningStruckEngine) sawEngineStrike = true;
      if (ev.impactedBeach) sawImpact = true;
    }

    expect(sawEngineStrike).toBe(true);
    expect(flight.engineFire).toBe(true);
    expect(flight.fireSuppressed).toBe(true);
    expect(flight.windshieldCracked).toBe(true);
    expect(sawImpact).toBe(true);
    expect(flight.stage).toBe('crashed');
    expect(flight.elapsed).toBeCloseTo(FLIGHT_INTRO_DURATION, 3);
  });

  it('clamps extreme pilot inputs safely without NaN values', () => {
    const flight = createFlightIntroState(99);
    stepFlightIntro(flight, 0.5, {
      rollInput: 9999,
      pitchInput: -9999,
      suppressFirePressed: false,
    });
    expect(Number.isFinite(flight.roll)).toBe(true);
    expect(Math.abs(flight.roll)).toBeLessThanOrEqual(0.86);
    expect(Math.abs(flight.lateralOffset)).toBeLessThanOrEqual(36);
  });
});

describe('Survival Loop: Looting, Tree Chopping, Logs & Snap-Building', () => {
  it('allows looting the crash axe Pelican case right ahead of player spawn', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    // Move right next to the first crash case
    const axeCase = world.drops.find((d) => d.luggageContents?.unlockAxe)!;
    expect(axeCase).toBeDefined();
    player.x = axeCase.x;
    player.z = axeCase.z + 1.5;
    player.yaw = 0;

    const res = interactWithHovered(world, player, inv);
    expect(res.ok).toBe(true);
    expect(inv.unlockedWeapons.axe).toBe(true);
    expect(player.equippedWeapon).toBe('axe');
  });

  it('fells chopped trees with hinge physics and spawns physical 3D logs & sticks', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const targetTree = world.trees[0];

    player.x = targetTree.x;
    player.z = targetTree.z + 2.0;
    player.yaw = 0; // Facing -Z toward tree

    const initialLogDrops = world.drops.filter((d) => d.kind === 'log').length;

    let felled = false;
    for (let i = 0; i < 5; i++) {
      const chop = chopTreeInFront(world, player, 30);
      expect(chop.hit).toBe(true);
      if (chop.felled) {
        felled = true;
        break;
      }
    }
    expect(felled).toBe(true);
    expect(targetTree.status).toBe('falling');

    // Step gravity hinge until trunk hits forest floor
    let crashed = 0;
    for (let s = 0; s < 40; s++) {
      crashed += stepTrees(world, 0.05).crashedTreeCount;
    }
    expect(crashed).toBe(1);
    expect(targetTree.status).toBe('stump');

    const afterLogDrops = world.drops.filter((d) => d.kind === 'log').length;
    expect(afterLogDrops).toBeGreaterThanOrEqual(initialLogDrops + 2);
  });

  it('enforces MAX_CARRIED_LOGS shoulder cap and supports dropping logs', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    expect(addResource(inv, 'logs', 5)).toBe(MAX_CARRIED_LOGS);
    expect(inv.logs).toBe(MAX_CARRIED_LOGS);
    expect(dropCarriedLog(world, player, inv)).toBe(true);
    expect(inv.logs).toBe(MAX_CARRIED_LOGS - 1);
  });

  it('snaps logs/sticks/stones into Shelter & Campfire blueprints and cooks fish', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    // Reject deep ocean placement
    expect(placeBlueprint(world, 'campfire', 200, 200, 0).ok).toBe(false);

    // Place Campfire on crash beach
    const placed = placeBlueprint(world, 'campfire', 0, 108, 0);
    expect(placed.ok).toBe(true);
    const fire = placed.structure!;

    inv.stones = 4;
    inv.sticks = 4;
    while (!fire.complete) {
      const step = contributeToStructure(fire, inv, player);
      expect(step.changed).toBe(true);
    }
    expect(fire.complete).toBe(true);
    expect(fire.lit).toBe(true);

    // Raw fish cannot be safely eaten directly
    inv.ration = 0;
    inv.raw_fish = 1;
    expect(consumeProvision(inv, player).ok).toBe(false);

    // Place raw fish onto campfire spit, cook for 8s, collect & eat
    expect(contributeToStructure(fire, inv, player).changed).toBe(true);
    expect(inv.raw_fish).toBe(0);
    expect(fire.cooking?.cooked).toBe(false);

    stepStructures(world, 8.0);
    expect(fire.cooking?.cooked).toBe(true);

    expect(contributeToStructure(fire, inv, player).changed).toBe(true);
    expect(inv.cooked_fish).toBe(1);

    player.vitals.health = 60;
    player.vitals.hunger = 40;
    expect(consumeProvision(inv, player).ok).toBe(true);
    expect(player.vitals.health).toBe(84);
    expect(player.vitals.hunger).toBe(80);

    // Build A-Frame Shelter and verify checkpoint anchor
    const shelterRes = placeBlueprint(world, 'shelter', -6, 106, 0);
    expect(shelterRes.ok).toBe(true);
    const shelter = shelterRes.structure!;
    for (let i = 0; i < 6; i++) {
      inv.logs = 1;
      contributeToStructure(shelter, inv, player);
    }
    inv.sticks = 4;
    contributeToStructure(shelter, inv, player);
    contributeToStructure(shelter, inv, player);
    expect(shelter.complete).toBe(true);
    expect(player.CheckpointPos).not.toBeNull();
  });
});

describe('Crafting, Fishing (Rod & Spear), Projectiles & Nocturnal Mutants', () => {
  it('crafts Spear, Bow, Fishing Rod, and Pitch Torch cleanly', () => {
    const inv = createInitialInventory();
    const player = createInitialPlayerState();
    inv.sticks = 10;
    inv.stones = 4;
    inv.rope = 4;
    inv.cloth = 4;

    expect(craftRecipe(inv, player, 'spear').ok).toBe(true);
    expect(inv.unlockedWeapons.spear).toBe(true);
    // Duplicate permanent weapon craft is blocked
    expect(craftRecipe(inv, player, 'spear').ok).toBe(false);

    expect(craftRecipe(inv, player, 'bow').ok).toBe(true);
    expect(inv.unlockedWeapons.bow).toBe(true);
    expect(inv.arrows).toBe(6);

    expect(craftRecipe(inv, player, 'rod').ok).toBe(true);
    expect(craftRecipe(inv, player, 'torch').ok).toBe(true);
  });

  it('supports tension rod-fishing and line-snap edge case', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    // Stand on southern shoreline facing south (+Z) into ocean surf
    player.x = 0;
    player.z = 148;
    player.yaw = Math.PI; // Facing +Z ocean

    const cast = castFishingLine(world, player);
    expect(cast.ok).toBe(true);
    expect(world.fishing.phase).toBe('bobber_waiting');

    // Wait until bite window
    stepFishing(world, player, inv, 5.0, false, false);
    expect(world.fishing.phase).toBe('bite_window');

    // Strike hook!
    stepFishing(world, player, inv, 0.05, true, true);
    expect(world.fishing.phase).toBe('reeling');

    // Controlled reeling: reel when calm, release when fish surges
    for (let i = 0; i < 160 && world.fishing.phase === 'reeling'; i++) {
      const shouldHold = !world.fishing.fishPulling || world.fishing.tension < 55;
      stepFishing(world, player, inv, 0.1, shouldHold, false);
    }
    expect(inv.raw_fish).toBe(1);

    // Verify line snaps if player recklessly holds reel at max strain
    world.fishing.phase = 'reeling';
    world.fishing.tension = 92;
    world.fishing.fishPulling = true;
    world.fishing.pullSwitchTimer = 5;
    world.fishing.distanceRemaining = 15;
    const snapEv = stepFishing(world, player, inv, 0.3, true, false);
    expect(snapEv.snapped).toBe(true);
    expect(world.fishing.phase).toBe('snapped');
  });

  it('catches swimming 3D coastal fish with a thrown Spear and deals 2.2x Bow headshots', () => {
    const world = createIslandWorldState(409);
    const inv = createInitialInventory();
    const targetFish = world.fish[0];

    spawnProjectile(
      world,
      'spear',
      targetFish.x,
      targetFish.y,
      targetFish.z + 1.0,
      0,
      0,
      -1,
      25,
      60
    );
    const fishHit = stepProjectiles(world, inv, 0.1);
    expect(fishHit.caughtFishBySpear).toBe(true);
    expect(inv.raw_fish).toBe(1);

    // Spawn a nocturnal stalker and shoot it in the head with an arrow
    const player = createInitialPlayerState();
    const stalker = spawnStalkerNearPlayer(world, player, 'stalker', 'charging')!;
    expect(stalker).not.toBeNull();
    const headY = stalker.y + 1.62;

    spawnProjectile(
      world,
      'arrow',
      stalker.x,
      headY,
      stalker.z + 1.5,
      0,
      0,
      -1,
      40,
      50
    );
    const shotEv = stepProjectiles(world, inv, 0.08);
    expect(shotEv.headshot).toBe(true);
    expect(shotEv.killedStalkerCount).toBe(1);
    expect(stalker.behavior).toBe('dead');
  });

  it('ignites Stalkers with the Pitch Torch, impales them on Log Stakes, and advances to Dawn', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    // Place completed Sharpened Log Stakes right in front of player
    const stakes = placeBlueprint(world, 'stakes', player.x, player.z - 2.5, 0).structure!;
    stakes.complete = true;

    // Place charging stalker just beyond stakes so it charges into them
    const st = spawnStalkerNearPlayer(world, player, 'stalker', 'charging')!;
    st.x = player.x;
    st.z = player.z - 3.6;
    st.y = getTerrainHeight(st.x, st.z);

    let impaled = false;
    for (let i = 0; i < 15; i++) {
      const ev = stepStalkersAndDirector(world, player, 'night', 22.0, 0.1);
      if (ev.stalkerImpaledOnStakes) impaled = true;
    }
    expect(impaled).toBe(true);
    expect(st.hp).toBeLessThan(st.maxHp);

    // Strike a stalker with the Pitch Torch -> sets burnTimer > 0
    const st2 = spawnStalkerNearPlayer(world, player, 'stalker', 'charging')!;
    st2.x = player.x;
    st2.z = player.z - 1.5;
    player.yaw = 0;
    const torchHit = performMeleeStrike(world, player, inv, 'torch');
    expect(torchHit.hitmarker).toBe(true);
    expect(st2.burnTimer).toBeGreaterThan(0);

    // Advance clock from 15:30 through Night to 06:00 Dawn on Day 2
    const dn = createInitialDayNight();
    expect(formatMilitaryTime(dn.hours)).toBe('15:30');
    let sawDusk = false;
    let sawNight = false;
    let sawDawnVictory = false;
    for (let step = 0; step < 650; step++) {
      const res = advanceDayNight(dn, 1.0);
      if (res.enteredDusk) sawDusk = true;
      if (res.enteredNight) sawNight = true;
      if (res.crossedDawn) sawDawnVictory = true;
    }
    expect(sawDusk).toBe(true);
    expect(sawNight).toBe(true);
    expect(sawDawnVictory).toBe(true);
    expect(dn.survivedFirstNight).toBe(true);
    expect(getTimePhase(6.2)).toBe('dawn');
  });

  it('handles player movement collision, armor absorption, and checkpoint respawn', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    player.CheckpointPos = { x: -5, z: 105 };

    stepPlayerMovement(
      player,
      world,
      { forward: 1, strafe: 0, sprint: true, crouch: false, jumpPressed: true },
      0.1
    );
    expect(Number.isFinite(player.x)).toBe(true);
    expect(Number.isFinite(player.y)).toBe(true);

    player.vitals.armor = 30;
    player.vitals.health = 80;
    const hpLost = applyPlayerDamage(player, 20);
    expect(hpLost).toBeLessThan(20);
    expect(player.vitals.armor).toBeLessThan(30);

    stepPlayerVitals(player, 2.0, {
      isNight: true,
      nearLitFire: true,
      insideShelter: false,
      holdingTorch: false,
    });
    expect(player.vitals.warmth).toBeGreaterThan(85);

    respawnPlayerAtCheckpoint(player);
    expect(player.x).toBe(-5);
    expect(player.z).toBe(105);
    expect(player.vitals.health).toBe(75);
  });

  it('harvests Pine Sap Resin from conifers to craft torch_resin and crushes stalkers under falling timber', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    const pine = world.trees.find((t) => t.species !== 'palm')!;
    expect(pine).toBeDefined();
    player.x = pine.x;
    player.z = pine.z + 2.0;
    player.yaw = 0; // Chopping North (-Z)

    // Place a Stalker directly in the tree's fall path (-Z)
    const doomedStalker = spawnStalkerNearPlayer(world, player, 'stalker', 'circling')!;
    doomedStalker.x = pine.x;
    doomedStalker.z = pine.z - 5.5;
    doomedStalker.y = getTerrainHeight(doomedStalker.x, doomedStalker.z);

    expect(inv.resin).toBe(0);
    for (let c = 0; c < 5; c++) {
      const res = chopTreeInFront(world, player, 30, inv);
      if (res.felled) break;
    }
    expect(inv.resin).toBe(1);

    let crushed = 0;
    for (let s = 0; s < 40; s++) {
      const ev = stepTrees(world, 0.05, inv);
      crushed += ev.crushedStalkerCount;
    }
    expect(crushed).toBe(1);
    expect(doomedStalker.behavior).toBe('dead');
    expect(inv.bones).toBe(1);

    // Also spawns a physical resin pickup near the stump
    const resinDrop = world.drops.find((d) => d.kind === 'resin' && !d.looted);
    expect(resinDrop).toBeDefined();

    // Now Pine-Sap Torch (torch_resin) is craftable!
    inv.sticks = 2;
    const craft = craftRecipe(inv, player, 'torch_resin');
    expect(craft.ok).toBe(true);
    expect(inv.unlockedWeapons.torch).toBe(true);
  });

  it('cord-retrieves high-arc thrown spears (>3s hang time) from deep ocean via deterministic dt', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();
    inv.unlockedWeapons.spear = false;
    player.equippedWeapon = 'hands';

    // High-arc throw into unreachable deep ocean (+Z = 172, vy = 19 -> ~3.3s flight time)
    spawnProjectile(world, 'spear', 0, 3.5, 148, 0, 0.65, 0.76, 29, 62);

    let retrieved = false;
    for (let i = 0; i < 60; i++) {
      const ev = stepProjectiles(world, inv, 0.1, player);
      if (ev.retrievedSpearFromWater) retrieved = true;
    }
    expect(retrieved).toBe(true);
    expect(inv.unlockedWeapons.spear).toBe(true);
    expect(player.equippedWeapon).toBe('spear');
    expect(world.projectiles.length).toBe(0);
  });

  it('bounds Log Stakes knockback, awards Bones on Torch/Stakes kills, and repels scouts with Perimeter Torches', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    const stakes = placeBlueprint(world, 'stakes', player.x, player.z - 2.5, 0).structure!;
    stakes.complete = true;

    // Position weakened stalker so next step lands almost exactly on (stakes.x, stakes.z)
    const st = spawnStalkerNearPlayer(world, player, 'pale_brute', 'charging')!;
    st.hp = 40;
    st.x = stakes.x;
    st.z = stakes.z - 0.44; // step moves +0.435 -> nx ≈ stakes.x, nz ≈ stakes.z!
    const startX = st.x;
    const startZ = st.z;

    const ev = stepStalkersAndDirector(world, player, 'night', 23.0, 0.1, inv);
    expect(ev.stalkerImpaledOnStakes).toBe(true);
    expect(Math.hypot(st.x - startX, st.z - startZ)).toBeLessThan(1.65);
    expect(st.behavior).toBe('dead');
    expect(inv.bones).toBe(2); // Pale brute grants 2 bones on stakes kill!

    // Torch fire DoT kill also grants bones
    const burningStalker = spawnStalkerNearPlayer(world, player, 'stalker', 'burning')!;
    burningStalker.hp = 4;
    burningStalker.burnTimer = 2.0;
    stepStalkersAndDirector(world, player, 'night', 23.2, 0.6, inv);
    expect(burningStalker.behavior).toBe('dead');
    expect(inv.bones).toBe(3);

    // Standing Perimeter Torch repels dusk treeline scouts within 10.5m
    const torchPost = placeBlueprint(world, 'torch_post', 20, 95, 0).structure!;
    torchPost.complete = true;
    torchPost.lit = true;
    const scout = spawnStalkerNearPlayer(world, player, 'stalker', 'stalking_treeline')!;
    scout.x = 22;
    scout.z = 92;
    stepStalkersAndDirector(world, player, 'dusk', 18.5, 0.1, inv);
    expect(scout.behavior).toBe('retreating');
  });

  it('starts ready to fight and supports wide cleave, [RMB] parry, [Q] shove, counter-strikes, and Adrenaline Second-Wind', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    // 1. Player wakes up immediately armed with Tactical Axe & 3 Second-Wind charges
    expect(inv.unlockedWeapons.axe).toBe(true);
    expect(player.equippedWeapon).toBe('axe');
    expect(player.adrenalineCharges).toBe(3);

    // 2. Charging stalker telegraphs windup (0.62s) instead of instant hit, and [RMB] parry blocks & staggers it!
    const attacker = spawnStalkerNearPlayer(world, player, 'stalker', 'charging')!;
    attacker.x = player.x;
    attacker.z = player.z - 1.7;
    player.yaw = 0;

    const windEv = stepStalkersAndDirector(world, player, 'night', 22.0, 0.05, inv);
    expect(windEv.stalkerWindingUp).toBe(true);
    expect(attacker.behavior).toBe('windup');
    expect(windEv.playerHitDamage).toBe(0);

    // Raise [RMB] guard -> perfect parry negates 100% damage and knocks stalker into flinching!
    player.blocking = true;
    player.blockRaiseTimer = 0.5;
    const parryEv = stepStalkersAndDirector(world, player, 'night', 22.0, 0.7, inv);
    expect(parryEv.blockedAttack).toBe(true);
    expect(player.vitals.health).toBe(100);
    expect(attacker.behavior).toBe('flinching');

    // 3. [Q] Tactical Shove blasts monsters back and stuns them with zero special tools
    player.blocking = false;
    attacker.x = player.x + 1.2; // Off to the side — wide cleave/shove still connects!
    attacker.z = player.z - 0.5;
    const shoveRes = performTacticalShove(world, player, inv);
    expect(shoveRes.hitCount).toBeGreaterThanOrEqual(1);
    expect(attacker.behavior).toBe('flinching');

    // 4. Bare-hands / starter Axe counter-strike finishes monster & grants +18 HP triumph heal
    player.vitals.health = 70;
    attacker.behavior = 'windup';
    attacker.x = player.x + 1.4;
    attacker.z = player.z - 1.2;
    const strike1 = performMeleeStrike(world, player, inv, 'axe');
    expect(strike1.counterStrike).toBe(true);
    if (attacker.hp > 0) {
      performMeleeStrike(world, player, inv, 'hands');
    }
    expect(attacker.behavior).toBe('dead');
    expect(player.vitals.health).toBe(88);

    // 5. Lethal monster hit automatically triggers Adrenaline Second-Wind instead of Game Over!
    const brute = spawnStalkerNearPlayer(world, player, 'pale_brute', 'windup')!;
    brute.x = player.x;
    brute.z = player.z - 1.5;
    brute.stateTimer = 0.02;
    player.vitals.armor = 0;
    player.vitals.health = 5;

    const rescueEv = stepStalkersAndDirector(world, player, 'night', 23.0, 0.1, inv);
    expect(rescueEv.triggeredSecondWind).toBe(true);
    expect(player.vitals.health).toBe(55);
    expect(player.adrenalineCharges).toBe(2);
    expect(brute.behavior).toBe('flinching');
  });

  it('supports Bunker/Cockpit 26.5mm Flare Gun loot, incendiary splash, ground flare traps, dismemberment & ragdolls', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();

    // 1. Loot the Bunker Armory Crate at BUNKER_SITE -> unlocks flare_gun + 8 flares
    const bunkerCrate = world.drops.find(
      (d) =>
        d.luggageContents?.unlockFlareGun &&
        Math.hypot(d.x - BUNKER_SITE.x, d.z - BUNKER_SITE.z) < 4
    )!;
    expect(bunkerCrate).toBeDefined();
    player.x = bunkerCrate.x;
    player.z = bunkerCrate.z + 1.5;
    player.yaw = 0;
    expect(interactWithHovered(world, player, inv).ok).toBe(true);
    expect(inv.unlockedWeapons.flare_gun).toBe(true);
    expect(inv.flares).toBe(8);

    // Craft +3 extra magnesium flare shells
    inv.resin = 1;
    inv.cloth = 2;
    inv.stones = 2;
    expect(craftRecipe(inv, player, 'flare_ammo').ok).toBe(true);
    expect(inv.flares).toBe(11);

    // 2. Fire 26.5mm Flare at two clustered zombies -> 1-shots primary, splashes fire to neighbor, dismembers & drops 18s ground flare!
    const z1 = spawnStalkerNearPlayer(world, player, 'stalker', 'charging')!;
    z1.x = 10;
    z1.z = 90;
    z1.y = getTerrainHeight(10, 90);
    const z2 = spawnStalkerNearPlayer(world, player, 'pale_brute', 'circling')!;
    z2.x = 11.8;
    z2.z = 90.5;
    z2.y = getTerrainHeight(11.8, 90.5);

    spawnProjectile(world, 'flare', 10, z1.y + 1.1, 92, 0, 0, -1, 38, 95);
    const flareEv = stepProjectiles(world, inv, 0.08, player);
    expect(flareEv.killedStalkerCount).toBeGreaterThanOrEqual(1);
    expect(flareEv.dismembered).toBe(true);
    expect((flareEv.gibEvents ?? []).length).toBeGreaterThanOrEqual(1);
    expect(z1.behavior).toBe('dead');
    expect((z1.ragdollTimer ?? 0)).toBeGreaterThan(0);
    expect(z2.burnTimer).toBeGreaterThan(0);
    expect(world.groundFlares.length).toBe(1);

    // 3. Step ragdoll slope tumble, zombie groans & ground flare ignition
    const walker = spawnStalkerNearPlayer(world, player, 'stalker', 'charging')!;
    walker.x = world.groundFlares[0].x + 0.5;
    walker.z = world.groundFlares[0].z + 0.5;
    walker.y = getTerrainHeight(walker.x, walker.z);
    player.x = walker.x;
    player.z = walker.z + 8;
    player.y = getTerrainHeight(player.x, player.z);
    world.zombieGroanCooldown = 0.01;

    const dirEv = stepStalkersAndDirector(world, player, 'night', 22.5, 0.2, inv);
    expect(walker.burnTimer).toBeGreaterThan(0);
    expect(dirEv.zombieGroan).toBeDefined();
  });
});
