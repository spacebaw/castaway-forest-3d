export type GamePhase =
  | 'title'
  | 'flight_intro'
  | 'crash_wakeup'
  | 'survival'
  | 'gameover'
  | 'dawn_victory';

export type WeaponId = 'axe' | 'spear' | 'bow' | 'rod' | 'torch' | 'flare_gun' | 'hands';

export type ResourceId =
  | 'logs'
  | 'sticks'
  | 'stones'
  | 'rope'
  | 'cloth'
  | 'resin'
  | 'bones'
  | 'arrows'
  | 'flares'
  | 'raw_fish'
  | 'cooked_fish'
  | 'raw_meat'
  | 'cooked_meat'
  | 'ration'
  | 'medkit';

export type BlueprintKind = 'campfire' | 'shelter' | 'stakes' | 'torch_post';

export type BiomeKind =
  | 'deep_ocean'
  | 'surf_shallows'
  | 'beach'
  | 'coastal_scrub'
  | 'pine_forest'
  | 'rocky_ridge';

export interface InventoryState {
  logs: number; // Carried heavy logs on left shoulder (max 3)
  sticks: number;
  stones: number;
  rope: number;
  cloth: number;
  resin: number;
  bones: number;
  arrows: number;
  flares: number;
  raw_fish: number;
  cooked_fish: number;
  raw_meat: number;
  cooked_meat: number;
  ration: number;
  medkit: number;
  unlockedWeapons: Record<WeaponId, boolean>;
}

export interface PlayerVitals {
  health: number; // 0..100
  armor: number; // 0..100 (bone/tactical armor)
  stamina: number; // 0..100
  hunger: number; // 0..100
  hydration: number; // 0..100
  warmth: number; // 0..100
}

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  onGround: boolean;
  inWater: boolean;
  crouching: boolean;
  sprinting: boolean;
  flashlightOn: boolean;
  gpsOpen: boolean;
  equippedWeapon: WeaponId;
  vitals: PlayerVitals;
  noiseLevel: number; // 0..1 affects wildlife skittishness & dusk stalker detection
  blocking: boolean;
  blockRaiseTimer: number; // >0 window for automatic parry shockwave
  shoveCooldown: number;
  adrenalineCharges: number; // Auto-triggers Second Wind instead of dying!
  adrenalineRechargeTimer: number;
  burnProtectionTimer: number;
  CheckpointPos: { x: number; z: number } | null;
}

export type TreeSpecies = 'pine' | 'spruce' | 'palm';

export type TreeStatus = 'standing' | 'falling' | 'stump';

export interface TreeEntity {
  id: number;
  species: TreeSpecies;
  x: number;
  y: number;
  z: number;
  scale: number;
  radius: number;
  height: number;
  hp: number;
  maxHp: number;
  status: TreeStatus;
  fallDirX: number;
  fallDirZ: number;
  fallAngle: number; // 0 to PI/2
  fallVel: number;
  hitFlash: number;
  lastChopYaw: number;
}

export interface DroppedItem {
  id: number;
  kind: 'log' | 'stick' | 'stone' | 'resin' | 'spear_pickup' | 'arrow_pickup' | 'luggage';
  x: number;
  y: number;
  z: number;
  yaw: number;
  amount: number;
  looted: boolean;
  label: string;
  tetherTimer?: number;
  luggageContents?: Partial<Record<ResourceId, number>> & {
    unlockAxe?: boolean;
    unlockSpear?: boolean;
    unlockFlareGun?: boolean;
    bonusArmor?: number;
  };
}

export interface BlueprintCost {
  logs: number;
  sticks: number;
  stones: number;
  cloth: number;
}

export interface CookingSlot {
  item: 'raw_fish' | 'raw_meat';
  progress: number; // 0..1 (1 = cooked!)
  cooked: boolean;
}

export interface StructureEntity {
  id: number;
  kind: BlueprintKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  complete: boolean;
  added: BlueprintCost;
  required: BlueprintCost;
  hp: number;
  maxHp: number;
  lit: boolean;
  fuelSeconds: number;
  cooking: CookingSlot | null;
  hitCooldown: number;
}

export interface FishEntity {
  id: number;
  x: number;
  y: number;
  z: number;
  homeX: number;
  homeZ: number;
  yaw: number;
  speed: number;
  size: number;
  alive: boolean;
  respawnTimer: number;
}

export type FishingPhase =
  | 'idle'
  | 'bobber_waiting'
  | 'bite_window'
  | 'reeling'
  | 'landed'
  | 'snapped';

export interface FishingState {
  phase: FishingPhase;
  bobberX: number;
  bobberY: number;
  bobberZ: number;
  timer: number;
  tension: number; // 0..100
  fishPulling: boolean;
  pullSwitchTimer: number;
  distanceRemaining: number; // meters to shore
  hookedFishId: number | null;
  message: string;
}

export type WildlifeKind = 'boar' | 'deer' | 'hare';

export interface WildlifeEntity {
  id: number;
  kind: WildlifeKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  state: 'graze' | 'wander' | 'flee';
  stateTimer: number;
  hitFlash: number;
  respawnTimer: number;
}

export type StalkerKind = 'stalker' | 'pale_brute';

export type StalkerBehavior =
  | 'stalking_treeline'
  | 'circling'
  | 'charging'
  | 'windup'
  | 'flinching'
  | 'burning'
  | 'retreating'
  | 'dead';

export interface StalkerEntity {
  id: number;
  kind: StalkerKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  behavior: StalkerBehavior;
  stateTimer: number;
  attackCooldown: number;
  burnTimer: number;
  hitFlash: number;
  animPhase: number;
  vy?: number;
  ragdollTimer?: number;
  tumblePitch?: number;
  tumbleRoll?: number;
  missingLeftArm?: boolean;
  missingRightArm?: boolean;
  missingHead?: boolean;
}

export interface ProjectileEntity {
  id: number;
  kind: 'spear' | 'arrow' | 'flare';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  damage: number;
  active: boolean;
  age: number;
}

export interface GroundFlareEntity {
  id: number;
  x: number;
  y: number;
  z: number;
  burnRemaining: number;
}

export interface DetachedGibEvent {
  kind: 'arm' | 'head';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  isBrute: boolean;
}

export interface CraftingRecipe {
  id: string;
  name: string;
  subtitle: string;
  costs: Partial<Record<ResourceId, number>>;
  grantsWeapon?: WeaponId;
  grantsResource?: { id: ResourceId; count: number };
  grantsArmor?: number;
  grantsHeal?: number;
}
