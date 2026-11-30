import {
  CraftingRecipe,
  InventoryState,
  PlayerState,
  ResourceId,
} from '../types';
import { clamp } from '../math/prng';
import { getTerrainHeight, PLAYER_CRASH_SPAWN } from '../world/terrain';

export const MAX_CARRIED_LOGS = 3;

export const CRAFTING_RECIPES: CraftingRecipe[] = [
  {
    id: 'spear',
    name: 'Crafted Hunting Spear',
    subtitle: 'Jab or Aim & Throw [RMB+LMB] • Spear-fishing & Mutant impaling',
    costs: { sticks: 2, stones: 1 },
    grantsWeapon: 'spear',
  },
  {
    id: 'bow',
    name: 'Tactical Sapling Bow (+6 Arrows)',
    subtitle: 'Silent ranged bow • 2.2x Headshot damage on Stalkers & Deer',
    costs: { sticks: 2, rope: 1 },
    grantsWeapon: 'bow',
    grantsResource: { id: 'arrows', count: 6 },
  },
  {
    id: 'arrows',
    name: 'Stone-Tipped Arrows (x6)',
    subtitle: 'Fletched hunting shafts for the Sapling Bow',
    costs: { sticks: 2, stones: 1 },
    grantsResource: { id: 'arrows', count: 6 },
  },
  {
    id: 'rod',
    name: 'Tension Fishing Rod',
    subtitle: 'Cast into any 360° cove or surf break & fight line tension',
    costs: { sticks: 2, rope: 1 },
    grantsWeapon: 'rod',
  },
  {
    id: 'torch',
    name: 'Resin Pitch Torch',
    subtitle: 'Dynamic firelight • Ignites Campfires & sets Stalkers ablaze',
    costs: { sticks: 1, cloth: 1 },
    grantsWeapon: 'torch',
  },
  {
    id: 'torch_resin',
    name: 'Pine-Sap Torch (Resin)',
    subtitle: 'Craft a blazing Torch using harvested tree resin',
    costs: { sticks: 1, resin: 1 },
    grantsWeapon: 'torch',
  },
  {
    id: 'flare_ammo',
    name: '26.5mm Magnesium Flare Shells (x3)',
    subtitle: 'Incendiary shells for the Flare Pistol • Blasts & ignites zombie packs',
    costs: { resin: 1, cloth: 1, stones: 1 },
    grantsResource: { id: 'flares', count: 3 },
  },
  {
    id: 'bone_armor',
    name: 'Improvised Bone & Strap Armor',
    subtitle: '+40 Ballistic/Slash Armor against nocturnal mutants',
    costs: { bones: 2, cloth: 1, rope: 1 },
    grantsArmor: 40,
  },
  {
    id: 'scrap_armor',
    name: 'Wreckage Kevlar Wrap',
    subtitle: '+28 Slash Armor crafted from cabin cloth & cordage',
    costs: { cloth: 2, rope: 1 },
    grantsArmor: 28,
  },
  {
    id: 'bandage',
    name: 'Field Compression Bandage',
    subtitle: 'Immediately restores +35 Health',
    costs: { cloth: 2 },
    grantsHeal: 35,
  },
];

export function createInitialInventory(): InventoryState {
  return {
    logs: 0,
    sticks: 1,
    stones: 1,
    rope: 0,
    cloth: 1,
    resin: 0,
    bones: 0,
    arrows: 0,
    flares: 0,
    raw_fish: 0,
    cooked_fish: 0,
    raw_meat: 0,
    cooked_meat: 0,
    ration: 1,
    medkit: 0,
    unlockedWeapons: {
      hands: true,
      axe: true, // Ready in hand immediately from crash wakeup so player can fight right away!
      spear: false,
      bow: false,
      rod: false,
      torch: false,
      flare_gun: false,
    },
  };
}

export function createInitialPlayerState(): PlayerState {
  const spawnY = getTerrainHeight(PLAYER_CRASH_SPAWN.x, PLAYER_CRASH_SPAWN.z) + 1.72;
  return {
    x: PLAYER_CRASH_SPAWN.x,
    y: spawnY,
    z: PLAYER_CRASH_SPAWN.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0.55, // Facing NNE right toward orange Tactical Case & smoking fuselage
    pitch: 0.02,
    onGround: true,
    inWater: false,
    crouching: false,
    sprinting: false,
    flashlightOn: false,
    gpsOpen: true, // Mini tactical GPS visible in HUD; [M] toggles full close-up inspection
    equippedWeapon: 'axe',
    vitals: {
      health: 100,
      armor: 30,
      stamina: 100,
      hunger: 85,
      hydration: 85,
      warmth: 90,
    },
    noiseLevel: 0.15,
    blocking: false,
    blockRaiseTimer: 0,
    shoveCooldown: 0,
    adrenalineCharges: 3,
    adrenalineRechargeTimer: 0,
    burnProtectionTimer: 0,
    CheckpointPos: null,
  };
}

export function addResource(
  inv: InventoryState,
  id: ResourceId,
  amount: number
): number {
  if (amount <= 0) return 0;
  if (id === 'logs') {
    const space = Math.max(0, MAX_CARRIED_LOGS - inv.logs);
    const added = Math.min(space, amount);
    inv.logs += added;
    return added;
  }
  inv[id] = Math.min(99, inv[id] + amount);
  return amount;
}

export function canCraftRecipe(inv: InventoryState, recipe: CraftingRecipe): boolean {
  // Prevent crafting duplicate permanent weapon unless it also grants ammo
  if (
    recipe.grantsWeapon &&
    inv.unlockedWeapons[recipe.grantsWeapon] &&
    !recipe.grantsResource
  ) {
    return false;
  }
  for (const [key, req] of Object.entries(recipe.costs)) {
    const resKey = key as ResourceId;
    if ((inv[resKey] ?? 0) < (req ?? 0)) {
      return false;
    }
  }
  return true;
}

export function craftRecipe(
  inv: InventoryState,
  player: PlayerState,
  recipeId: string
): { ok: boolean; message: string } {
  const recipe = CRAFTING_RECIPES.find((r) => r.id === recipeId);
  if (!recipe) return { ok: false, message: 'Unknown recipe.' };
  if (!canCraftRecipe(inv, recipe)) {
    return { ok: false, message: `Missing materials for ${recipe.name}.` };
  }

  for (const [key, req] of Object.entries(recipe.costs)) {
    const resKey = key as ResourceId;
    inv[resKey] -= req ?? 0;
  }

  if (recipe.grantsWeapon) {
    inv.unlockedWeapons[recipe.grantsWeapon] = true;
    player.equippedWeapon = recipe.grantsWeapon;
  }
  if (recipe.grantsResource) {
    addResource(inv, recipe.grantsResource.id, recipe.grantsResource.count);
  }
  if (recipe.grantsArmor) {
    player.vitals.armor = clamp(player.vitals.armor + recipe.grantsArmor, 0, 100);
  }
  if (recipe.grantsHeal) {
    player.vitals.health = clamp(player.vitals.health + recipe.grantsHeal, 0, 100);
  }

  return { ok: true, message: `Crafted ${recipe.name}!` };
}

export function consumeProvision(
  inv: InventoryState,
  player: PlayerState,
  preferred?: 'cooked_meat' | 'cooked_fish' | 'ration' | 'medkit'
): { ok: boolean; message: string } {
  const order: Array<'medkit' | 'cooked_meat' | 'cooked_fish' | 'ration'> = preferred
    ? [preferred]
    : player.vitals.health < 50 && inv.medkit > 0
    ? ['medkit', 'cooked_meat', 'cooked_fish', 'ration']
    : ['cooked_meat', 'cooked_fish', 'ration', 'medkit'];

  for (const item of order) {
    if (inv[item] <= 0) continue;
    inv[item] -= 1;
    if (item === 'medkit') {
      player.vitals.health = clamp(player.vitals.health + 65, 0, 100);
      return { ok: true, message: 'Used Emergency Medkit (+65 HP).' };
    }
    if (item === 'cooked_meat') {
      player.vitals.health = clamp(player.vitals.health + 28, 0, 100);
      player.vitals.hunger = clamp(player.vitals.hunger + 48, 0, 100);
      player.vitals.hydration = clamp(player.vitals.hydration + 10, 0, 100);
      player.vitals.stamina = clamp(player.vitals.stamina + 35, 0, 100);
      return { ok: true, message: 'Ate Grilled Game Meat (+28 HP, +48 Hunger).' };
    }
    if (item === 'cooked_fish') {
      player.vitals.health = clamp(player.vitals.health + 24, 0, 100);
      player.vitals.hunger = clamp(player.vitals.hunger + 40, 0, 100);
      player.vitals.hydration = clamp(player.vitals.hydration + 18, 0, 100);
      player.vitals.stamina = clamp(player.vitals.stamina + 30, 0, 100);
      return { ok: true, message: 'Ate Fire-Roasted Coastal Fish (+24 HP, +40 Hunger).' };
    }
    if (item === 'ration') {
      player.vitals.health = clamp(player.vitals.health + 18, 0, 100);
      player.vitals.hunger = clamp(player.vitals.hunger + 34, 0, 100);
      player.vitals.hydration = clamp(player.vitals.hydration + 30, 0, 100);
      player.vitals.stamina = clamp(player.vitals.stamina + 30, 0, 100);
      return { ok: true, message: 'Consumed Flight Ration Pack (+34 Hunger, +30 Hydration).' };
    }
  }

  if (inv.raw_fish > 0 || inv.raw_meat > 0) {
    return {
      ok: false,
      message: 'Raw meat/fish unsafe! Grill it on a lit Campfire first.',
    };
  }

  return { ok: false, message: 'No cooked food, rations, or medkits in pack.' };
}

export function applyPlayerDamage(player: PlayerState, rawDamage: number): number {
  if (rawDamage <= 0) return 0;
  let hpDamage = rawDamage;
  if (player.vitals.armor > 0) {
    const absorbed = Math.min(player.vitals.armor, rawDamage * 0.65);
    player.vitals.armor = Math.max(0, player.vitals.armor - absorbed);
    hpDamage = rawDamage - absorbed;
  }
  player.vitals.health = Math.max(0, player.vitals.health - hpDamage);
  return hpDamage;
}

export function stepPlayerVitals(
  player: PlayerState,
  dt: number,
  env: {
    isNight: boolean;
    nearLitFire: boolean;
    insideShelter: boolean;
    holdingTorch: boolean;
  }
): void {
  // Gradual metabolic drain
  player.vitals.hunger = Math.max(0, player.vitals.hunger - dt * 0.14);
  player.vitals.hydration = Math.max(0, player.vitals.hydration - dt * 0.17);

  // Rainwater / stream sip boost if near shelter collector, or chill at night
  const warmSource = env.nearLitFire || env.holdingTorch || env.insideShelter;
  if (warmSource) {
    player.vitals.warmth = Math.min(100, player.vitals.warmth + dt * 9.0);
  } else if (env.isNight || player.inWater) {
    const chillRate = (env.isNight ? 0.85 : 0.25) + (player.inWater ? 1.4 : 0);
    player.vitals.warmth = Math.max(0, player.vitals.warmth - dt * chillRate);
  } else {
    player.vitals.warmth = Math.min(100, player.vitals.warmth + dt * 2.5);
  }

  // Stamina recovery when not sprinting
  const staminaCap = player.vitals.warmth < 20 ? 70 : 100;
  if (player.sprinting) {
    player.vitals.stamina = Math.max(0, player.vitals.stamina - dt * 16.5);
  } else {
    const regen = 14.0 * (player.vitals.hunger > 15 ? 1.0 : 0.55);
    player.vitals.stamina = Math.min(staminaCap, player.vitals.stamina + dt * regen);
  }

  // Starvation / severe hypothermia trickle
  if (player.vitals.hunger <= 0 || player.vitals.hydration <= 0) {
    player.vitals.health = Math.max(0, player.vitals.health - dt * 1.1);
  }
  if (player.vitals.warmth <= 0 && env.isNight) {
    player.vitals.health = Math.max(0, player.vitals.health - dt * 0.8);
  }

  // Subtle passive regen when well-fed & warm by fire
  if (
    player.vitals.health > 0 &&
    player.vitals.health < 100 &&
    player.vitals.hunger > 65 &&
    player.vitals.hydration > 55 &&
    env.nearLitFire
  ) {
    player.vitals.health = Math.min(100, player.vitals.health + dt * 1.25);
  }
}
