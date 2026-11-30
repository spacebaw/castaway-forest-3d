import * as THREE from 'three';
import { BlueprintKind, GamePhase, WeaponId } from './types';
import { createProceduralTextures } from './graphics/textures';
import { WaterAndSkySystem } from './graphics/waterSky';
import { FlightIntroRenderer } from './graphics/flightScene';
import { IslandWorldRenderer } from './graphics/islandScene';
import { FirstPersonViewmodels } from './graphics/viewmodels';
import { PostProcessingPipeline } from './graphics/postProcessing';
import { SoundEngine } from './audio/soundEngine';
import { TacticalHud } from './ui/hud';
import {
  createFlightIntroState,
  FlightIntroState,
  stepFlightIntro,
} from './sim/flightIntro';
import {
  advanceDayNight,
  createInitialDayNight,
  DayNightState,
  getTimePhase,
  sampleAtmosphere,
} from './sim/dayNight';
import {
  consumeProvision,
  craftRecipe,
  createInitialInventory,
  createInitialPlayerState,
  stepPlayerVitals,
} from './sim/inventoryCrafting';
import {
  castFishingLine,
  chopTreeInFront,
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
  stepWildlife,
  WorldSimState,
} from './sim/worldEntities';
import {
  respawnPlayerAtCheckpoint,
  stepPlayerMovement,
} from './sim/playerController';
import { getTerrainHeight, getTerrainSlope, WATER_LEVEL } from './world/terrain';
import { clamp } from './math/prng';

export class CastawayGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;

  private readonly sound = new SoundEngine();
  private readonly hud = new TacticalHud();
  private readonly waterSky: WaterAndSkySystem;
  private readonly flightRenderer: FlightIntroRenderer;
  private islandRenderer: IslandWorldRenderer;
  private readonly viewmodels: FirstPersonViewmodels;
  private readonly postFx: PostProcessingPipeline;
  private readonly textures = createProceduralTextures();

  public phase: GamePhase = 'title';
  public flight: FlightIntroState = createFlightIntroState();
  public dayNight: DayNightState = createInitialDayNight();
  public inv = createInitialInventory();
  public player = createInitialPlayerState();
  public world: WorldSimState = createIslandWorldState(409);

  // Input & Weapon state
  private keys = new Set<string>();
  private jumpQueued = false;
  private flightSuppressQueued = false;
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private strikeQueued = false;
  private flightMouseX = 0;
  private flightMouseY = 0;

  private activeBlueprint: BlueprintKind | null = null;
  private blueprintYawOffset = 0;
  private gpsZoomed = false;

  private attackCooldown = 0;
  private aimHoldAmount = 0;
  private bowDrawing = false;
  private spearAutoSwitchRestore = false;
  private wakeupTimer = 0;
  private footstepAccum = 0;
  private alarmAccum = 0;
  private elapsed = 0;
  private lastTime = performance.now();

  constructor() {
    this.canvas = document.getElementById('webgl-canvas') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.08,
      1400
    );
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.waterSky = new WaterAndSkySystem(this.scene);
    this.flightRenderer = new FlightIntroRenderer(this.textures);
    this.scene.add(this.flightRenderer.root);

    this.islandRenderer = new IslandWorldRenderer(this.world, this.textures);
    this.scene.add(this.islandRenderer.root);

    this.viewmodels = new FirstPersonViewmodels(this.camera, this.textures);
    this.postFx = new PostProcessingPipeline(
      this.renderer,
      this.scene,
      this.camera,
      this.viewmodels.vmScene,
      this.viewmodels.vmCamera,
      window.innerWidth,
      window.innerHeight
    );

    this.setPhase('title');
    this.bindEvents();
    this.animate();
  }

  public setPhase(next: GamePhase): void {
    this.phase = next;
    this.hud.setPhaseUI(next);
    this.bowDrawing = false;
    this.aimHoldAmount = 0;
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.strikeQueued = false;

    const inFlightOrTitle = next === 'title' || next === 'flight_intro';
    this.flightRenderer.root.visible = inFlightOrTitle;
    this.islandRenderer.root.visible = !inFlightOrTitle;
    this.waterSky.setVisible(!inFlightOrTitle);

    if (next === 'flight_intro') {
      this.flight = createFlightIntroState();
      this.sound.setFlightEngineDrone(true, false);
      this.requestLockSafe();
    } else if (next === 'crash_wakeup') {
      this.sound.setFlightEngineDrone(false);
      this.sound.playCrashImpactAndTinnitus();
      this.wakeupTimer = 2.6;
      this.camera.fov = 68;
      this.camera.updateProjectionMatrix();
      this.hud.showToast(
        'SURVIVED IMPACT — Tactical Axe [1] equipped! Hold [LMB] Slash • [RMB] Block • [Q] Shove • [E] Loot Case',
        6.5
      );
    } else if (next === 'survival') {
      this.sound.setFlightEngineDrone(false);
      this.hud.setBlackout(0);
    } else {
      this.sound.setFlightEngineDrone(false);
    }
  }

  public resetFullGame(skipIntro = false): void {
    this.scene.remove(this.islandRenderer.root);
    this.islandRenderer.dispose();
    this.dayNight = createInitialDayNight();
    this.inv = createInitialInventory();
    this.player = createInitialPlayerState();
    this.world = createIslandWorldState(409);
    this.islandRenderer = new IslandWorldRenderer(this.world, this.textures);
    this.scene.add(this.islandRenderer.root);
    this.activeBlueprint = null;
    this.spearAutoSwitchRestore = false;
    this.hud.setCraftingOpen(false);

    if (skipIntro) {
      this.setPhase('crash_wakeup');
      this.requestLockSafe();
    } else {
      this.setPhase('flight_intro');
    }
  }

  private requestLockSafe(): void {
    if (this.hud.isCraftingOpen()) return;
    if (this.canvas.requestPointerLock) {
      try {
        const res = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore in headless or unsupported environments
      }
    }
  }

  private exitLockSafe(): void {
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.viewmodels.resize(w / h);
      this.renderer.setSize(w, h);
      this.postFx.resize(w, h);
    });

    document.getElementById('btn-start-flight')!.addEventListener('click', () => {
      this.sound.unlock();
      this.resetFullGame(false);
    });

    document.getElementById('btn-skip-to-beach')!.addEventListener('click', () => {
      this.sound.unlock();
      this.resetFullGame(true);
    });

    document.getElementById('btn-skip-intro')!.addEventListener('click', () => {
      if (this.phase === 'flight_intro') {
        this.setPhase('crash_wakeup');
        this.requestLockSafe();
      }
    });

    document.getElementById('btn-close-craft')!.addEventListener('click', () => {
      this.toggleCraftingModal(false);
    });

    document.getElementById('btn-pack-eat')!.addEventListener('click', () => {
      const res = consumeProvision(this.inv, this.player);
      this.hud.showToast(res.message);
      this.refreshCraftingUI();
    });

    document.getElementById('btn-continue-respawn')!.addEventListener('click', () => {
      this.sound.unlock();
      if (this.phase === 'dawn_victory') {
        this.setPhase('survival');
        this.requestLockSafe();
      } else if (this.phase === 'gameover') {
        respawnPlayerAtCheckpoint(this.player);
        // Clear stalkers right on top of respawn point
        this.world.stalkers = this.world.stalkers.filter(
          (s) => Math.hypot(s.x - this.player.x, s.z - this.player.z) > 18
        );
        this.setPhase('survival');
        this.requestLockSafe();
      }
    });

    document.getElementById('btn-restart-full')!.addEventListener('click', () => {
      this.sound.unlock();
      this.resetFullGame(false);
    });

    // Hotbar & Blueprint clicks
    document.querySelectorAll<HTMLElement>('.hotbar .slot[data-slot]').forEach((el) => {
      el.addEventListener('click', () => {
        const w = el.dataset.slot as WeaponId;
        this.equipSlot(w);
      });
    });

    document.getElementById('slot-shove')!.addEventListener('click', () => {
      this.handleShove();
    });
    document.getElementById('slot-lure')!.addEventListener('click', () => {
      this.handleLureStalker();
    });
    document.getElementById('slot-light')!.addEventListener('click', () => {
      this.player.flashlightOn = !this.player.flashlightOn;
    });
    document.getElementById('slot-eat')!.addEventListener('click', () => {
      const res = consumeProvision(this.inv, this.player);
      this.hud.showToast(res.message);
    });
    document.getElementById('slot-pack')!.addEventListener('click', () => {
      this.toggleCraftingModal(!this.hud.isCraftingOpen());
    });
    document.getElementById('slot-build')!.addEventListener('click', () => {
      this.toggleBuildMode();
    });
    document.getElementById('slot-fx')!.addEventListener('click', () => {
      this.postFx.enabled = !this.postFx.enabled;
      this.hud.showToast(`HDR Post-Processing: ${this.postFx.enabled ? 'ENABLED' : 'OFF (Performance)'}`);
    });

    document.querySelectorAll<HTMLElement>('.bp-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeBlueprint = btn.dataset.bp as BlueprintKind;
      });
    });

    this.canvas.addEventListener('click', () => {
      this.sound.unlock();
      if (
        (this.phase === 'survival' || this.phase === 'flight_intro' || this.phase === 'crash_wakeup') &&
        !this.hud.isCraftingOpen()
      ) {
        this.requestLockSafe();
      }
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (this.phase === 'flight_intro') {
        this.flightMouseX = clamp(this.flightMouseX + e.movementX * 0.003, -1, 1);
        this.flightMouseY = clamp(this.flightMouseY - e.movementY * 0.003, -1, 1);
        return;
      }

      if (this.phase !== 'survival' || this.hud.isCraftingOpen()) return;
      if (document.pointerLockElement === this.canvas || this.mouseRightDown) {
        const sens = this.aimHoldAmount > 0.3 ? 0.0015 : 0.0022;
        const dyaw = e.movementX * sens;
        const dpitch = -e.movementY * sens;
        this.player.yaw += dyaw;
        this.player.pitch = clamp(this.player.pitch + dpitch, -1.42, 1.42);
        this.viewmodels.addLookSway(dyaw, dpitch);
      }
    });

    window.addEventListener('mousedown', (e) => {
      if (this.phase !== 'survival' || this.hud.isCraftingOpen()) return;
      if ((e.target as HTMLElement)?.closest('button, .hotbar, .build-bar')) return;

      this.sound.unlock();
      if (e.button === 0) {
        this.mouseLeftDown = true;
        this.handlePrimaryPress();
      } else if (e.button === 2) {
        this.mouseRightDown = true;
        if (this.activeBlueprint) {
          this.activeBlueprint = null;
        } else {
          const w = this.player.equippedWeapon;
          if (w === 'axe' || w === 'torch' || w === 'hands') {
            this.player.blocking = true;
            this.player.blockRaiseTimer = 0.65;
          }
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      const canReleaseBow =
        this.phase === 'survival' && !this.hud.isCraftingOpen() && this.activeBlueprint === null;
      if (e.button === 0) {
        if (canReleaseBow && this.bowDrawing && this.player.equippedWeapon === 'bow') {
          this.releaseBowArrow();
        }
        this.mouseLeftDown = false;
      } else if (e.button === 2) {
        if (canReleaseBow && this.bowDrawing && this.player.equippedWeapon === 'bow') {
          this.releaseBowArrow();
        }
        this.mouseRightDown = false;
        this.player.blocking = false;
      }
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.player.blocking = false;
      this.bowDrawing = false;
      this.aimHoldAmount = 0;
    });

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      this.keys.add(code);

      if (code === 'Tab') {
        e.preventDefault();
        if (this.phase === 'flight_intro') {
          this.setPhase('crash_wakeup');
          return;
        }
        if (this.phase === 'survival') {
          this.toggleCraftingModal(!this.hud.isCraftingOpen());
          return;
        }
      }

      if (code === 'Escape' && this.hud.isCraftingOpen()) {
        this.toggleCraftingModal(false);
        return;
      }

      if (this.phase === 'flight_intro' && code === 'KeyE') {
        this.flightSuppressQueued = true;
        return;
      }

      if (this.phase !== 'survival') return;

      if (code === 'KeyI') {
        this.toggleCraftingModal(!this.hud.isCraftingOpen());
        return;
      }

      if (this.hud.isCraftingOpen()) return;

      if (code === 'Space') this.jumpQueued = true;
      if (code === 'KeyE') this.handleInteract();
      if (code === 'KeyQ') this.handleShove();
      if (code === 'KeyH') this.handleLureStalker();
      if (code === 'KeyL') this.player.flashlightOn = !this.player.flashlightOn;
      if (code === 'KeyM') {
        this.gpsZoomed = !this.gpsZoomed;
        this.hud.setGpsZoomed(this.gpsZoomed);
      }
      if (code === 'KeyP') {
        this.postFx.enabled = !this.postFx.enabled;
        this.hud.showToast(`HDR Post-Processing: ${this.postFx.enabled ? 'ENABLED' : 'OFF (Performance)'}`);
      }
      if (code === 'KeyF') {
        const res = consumeProvision(this.inv, this.player);
        this.hud.showToast(res.message);
      }
      if (code === 'KeyG') {
        if (dropCarriedLog(this.world, this.player, this.inv)) {
          this.hud.showToast('Dropped Timber Log.');
        }
      }
      if (code === 'KeyB') {
        this.toggleBuildMode();
      }
      if (code === 'KeyR' && this.activeBlueprint) {
        this.blueprintYawOffset += Math.PI * 0.25;
      }

      // Blueprint or Weapon Number Keys
      if (this.activeBlueprint) {
        if (code === 'Digit1' || code === 'KeyZ') this.activeBlueprint = 'campfire';
        if (code === 'Digit2' || code === 'KeyX') this.activeBlueprint = 'shelter';
        if (code === 'Digit3' || code === 'KeyV') this.activeBlueprint = 'stakes';
        if (code === 'Digit4' || code === 'KeyN') this.activeBlueprint = 'torch_post';
      } else {
        if (code === 'Digit1') this.equipSlot('axe');
        if (code === 'Digit2') this.equipSlot('spear');
        if (code === 'Digit3') this.equipSlot('bow');
        if (code === 'Digit4') this.equipSlot('rod');
        if (code === 'Digit5') this.equipSlot('torch');
        if (code === 'Digit6') this.equipSlot('flare_gun');
        if (code === 'Digit7') this.equipSlot('hands');
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  private equipSlot(w: WeaponId): void {
    if (!this.inv.unlockedWeapons[w]) {
      if (w === 'flare_gun') {
        this.hud.showToast(
          'Salvage the 26.5mm Flare Gun from the Cockpit Nose case or GPS Bunker (BNK)!'
        );
      } else {
        this.hud.showToast(`Craft ${w.toUpperCase()} in your Tactical Pack [TAB] first!`);
      }
      return;
    }
    this.player.equippedWeapon = w;
    this.spearAutoSwitchRestore = false;
    this.bowDrawing = false;
    this.aimHoldAmount = 0;
  }

  private toggleCraftingModal(open: boolean): void {
    this.hud.setCraftingOpen(open);
    this.bowDrawing = false;
    this.aimHoldAmount = 0;
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    if (open) {
      this.activeBlueprint = null;
      this.exitLockSafe();
      this.refreshCraftingUI();
    } else {
      this.requestLockSafe();
    }
  }

  private refreshCraftingUI(): void {
    this.hud.renderCraftingModal(this.inv, (recipeId) => {
      const res = craftRecipe(this.inv, this.player, recipeId);
      this.hud.showToast(res.message);
      if (res.ok) this.sound.playSnapBuild();
      this.refreshCraftingUI();
    });
  }

  private toggleBuildMode(): void {
    this.bowDrawing = false;
    this.aimHoldAmount = 0;
    if (this.activeBlueprint) {
      this.activeBlueprint = null;
    } else {
      this.activeBlueprint = 'campfire';
      this.hud.showToast('Snap-Build Mode: [1-4 / Z,X,V,N] Select • [R] Rotate • [LMB] Place');
    }
  }

  private getBlueprintPlacement(): { x: number; z: number; yaw: number; valid: boolean } {
    const dist = 3.1;
    const x = this.player.x + Math.sin(this.player.yaw) * dist;
    const z = this.player.z - Math.cos(this.player.yaw) * dist;
    const yaw = this.player.yaw + this.blueprintYawOffset;
    const h = getTerrainHeight(x, z);
    const valid = h >= WATER_LEVEL - 0.15 && getTerrainSlope(x, z) <= 0.34;
    return { x, z, yaw, valid };
  }

  private handleInteract(): void {
    const res = interactWithHovered(this.world, this.player, this.inv);
    if (res.message) {
      this.hud.showToast(res.message);
    }
    if (res.ok) {
      this.sound.playSnapBuild();
    }
  }

  private handleShove(): void {
    this.viewmodels.triggerSwing('shove');
    const res = performTacticalShove(this.world, this.player, this.inv);
    if (res.hitCount > 0) {
      this.hud.triggerHitmarker(res.killedCount > 0);
      this.sound.playZombieCrunchHit(res.killedCount > 0);
      this.hud.showToast(
        res.killedCount > 0
          ? 'FINISH BLOW! Zombie ragdolled (+18 HP)!'
          : `RAGDOLL SHOVE! ${res.hitCount > 1 ? 'Zombies' : 'Zombie'} knocked off feet! [LMB] SLASH!`
      );
    } else {
      this.sound.playAxeChop(false);
    }
  }

  private handleLureStalker(): void {
    const live = this.world.stalkers.filter((s) => s.behavior !== 'dead');
    const scout = live.find((s) => s.behavior === 'stalking_treeline' || s.behavior === 'circling');
    if (scout) {
      scout.behavior = 'charging';
      scout.stateTimer = 5.0;
      this.sound.playStalkerAlert(true);
      this.hud.showToast('WAR CRY! Stalker charging in — Hold [LMB] to Slash or [RMB] to Block!');
      return;
    }
    if (live.length >= 3) {
      this.hud.showToast('Stalkers already engaged nearby!');
      return;
    }
    const spawned = spawnStalkerNearPlayer(this.world, this.player, 'stalker', 'charging');
    if (spawned) {
      this.sound.playStalkerAlert(true);
      this.hud.showToast('CHALLENGED THE FOREST — Stalker rushing out of the pines!');
    }
  }

  private handlePrimaryPress(): void {
    // 1. Place Blueprint if in Build Mode
    if (this.activeBlueprint) {
      const p = this.getBlueprintPlacement();
      const res = placeBlueprint(this.world, this.activeBlueprint, p.x, p.z, p.yaw);
      this.hud.showToast(res.message);
      if (res.ok) {
        this.sound.playSnapBuild();
        if (!this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) {
          this.activeBlueprint = null;
        }
      }
      return;
    }

    const w = this.player.equippedWeapon;

    // 2. Fishing Rod
    if (w === 'rod') {
      if (this.world.fishing.phase === 'bite_window') {
        this.strikeQueued = true;
        this.sound.playSplash();
      } else if (
        this.world.fishing.phase === 'idle' ||
        this.world.fishing.phase === 'landed' ||
        this.world.fishing.phase === 'snapped'
      ) {
        const res = castFishingLine(this.world, this.player);
        this.hud.showToast(res.message);
        if (res.ok) {
          this.viewmodels.triggerSwing('throw');
          this.sound.playSplash();
        }
      }
      return;
    }

    // 3. Hunting Bow (begin draw) or 26.5mm Flare Pistol (instant percussion shot!)
    if (w === 'bow') {
      if (this.inv.arrows <= 0) {
        this.hud.showToast('Out of Stone Arrows! Craft x6 Arrows in Pack [TAB].');
        return;
      }
      this.bowDrawing = true;
      return;
    }

    if (w === 'flare_gun') {
      if (this.attackCooldown > 0) return;
      if (this.inv.flares <= 0) {
        this.hud.showToast('Out of 26.5mm Flares! Craft x3 Flare Shells in Pack [TAB] or check Bunker (BNK).');
        return;
      }
      this.fireFlarePistol();
      return;
    }

    if (this.attackCooldown > 0) return;

    // 4. Spear Aimed Throw vs Guard Counter-Bash vs Melee Cleave
    if (w === 'spear' && this.mouseRightDown && this.aimHoldAmount > 0.25) {
      this.throwEquippedSpear();
      return;
    }

    if (this.player.blocking && this.player.shoveCooldown <= 0) {
      this.handleShove();
      this.attackCooldown = 0.28;
      return;
    }

    // 5. Melee Strike (Axe / Spear / Torch / Hands)
    this.attackCooldown = w === 'spear' ? 0.32 : 0.36;
    this.viewmodels.triggerSwing(w === 'spear' ? 'jab' : 'chop');

    const combat = performMeleeStrike(
      this.world,
      this.player,
      this.inv,
      w === 'axe' || w === 'spear' || w === 'torch' ? w : 'hands'
    );

    if (combat.hitmarker) {
      this.hud.triggerHitmarker(combat.headshot);
      this.sound.playHitmarker(combat.headshot);
      if (combat.gibEvents && combat.gibEvents.length > 0) {
        this.islandRenderer.spawnZombieGibs(combat.gibEvents);
      }
      if (!combat.caughtFishBySpear && combat.huntedMeatCount === 0) {
        this.sound.playZombieCrunchHit(Boolean(combat.dismembered));
      }
      if (combat.caughtFishBySpear) {
        this.sound.playSplash();
        this.hud.showToast('Speared a Coastal Fish (+1 Raw Fish)! Cook it over a Campfire.');
      } else if (combat.huntedMeatCount > 0) {
        this.hud.showToast(`Harvested +${combat.huntedMeatCount} Raw Game Meat & Hide!`);
      } else if (combat.killedStalkerCount > 0) {
        this.hud.showToast(
          combat.dismembered
            ? 'DISMEMBERED & SLAIN! (+18 HP Adrenaline Heal & +Bone)'
            : 'ZOMBIE SLAIN! (+18 HP Adrenaline Heal & +Bone)'
        );
      } else if (combat.dismembered) {
        this.hud.showToast('SEVERED ZOMBIE LIMB! Finish it off!');
      } else if (combat.counterStrike) {
        this.hud.showToast('⚡ COUNTER-STRIKE RAGDOLL! (1.5x Damage & Knockdown!)');
      }
      return;
    }

    // Tree chopping with Tactical Axe!
    if (w === 'axe') {
      const chop = chopTreeInFront(this.world, this.player, 28, this.inv);
      this.sound.playAxeChop(chop.hit);
      if (chop.hit && chop.tree) {
        this.islandRenderer.spawnWoodChipBurst(
          chop.tree.x,
          chop.tree.y + 1.15,
          chop.tree.z
        );
        if (chop.felled) {
          this.hud.showToast('TIMBER! Watch the falling trunk — collect Logs & Sap Resin with [E]!');
        } else if (chop.harvestedResin) {
          this.hud.showToast('Harvested +1 Pine Sap Resin from bark!');
        }
      }
    } else {
      this.sound.playAxeChop(false);
    }
  }

  private fireFlarePistol(): void {
    this.inv.flares -= 1;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    spawnProjectile(
      this.world,
      'flare',
      this.player.x + fwd.x * 0.58,
      this.player.y - 0.06 + fwd.y * 0.58,
      this.player.z + fwd.z * 0.58,
      fwd.x,
      fwd.y + 0.01,
      fwd.z,
      38,
      95
    );
    this.viewmodels.triggerSwing('recoil');
    this.sound.playFlareGunShot();
    this.attackCooldown = 0.68;
  }

  private throwEquippedSpear(): void {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    spawnProjectile(
      this.world,
      'spear',
      this.player.x + fwd.x * 0.6,
      this.player.y - 0.08 + fwd.y * 0.6,
      this.player.z + fwd.z * 0.6,
      fwd.x,
      fwd.y + 0.03,
      fwd.z,
      29,
      62
    );
    this.viewmodels.triggerSwing('throw');
    this.sound.playBowRelease();
    this.attackCooldown = 0.45;
    this.aimHoldAmount = 0;

    // Switch to Axe/Hands until spear is picked back up or cord-retrieved by stepProjectiles
    this.inv.unlockedWeapons.spear = false;
    this.spearAutoSwitchRestore = true;
    this.player.equippedWeapon = this.inv.unlockedWeapons.axe ? 'axe' : 'hands';
  }

  private releaseBowArrow(): void {
    this.bowDrawing = false;
    if (this.aimHoldAmount < 0.22 || this.inv.arrows <= 0) {
      this.aimHoldAmount = 0;
      return;
    }

    const power = clamp(this.aimHoldAmount, 0.35, 1.0);
    this.inv.arrows -= 1;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    spawnProjectile(
      this.world,
      'arrow',
      this.player.x + fwd.x * 0.55,
      this.player.y - 0.06 + fwd.y * 0.55,
      this.player.z + fwd.z * 0.55,
      fwd.x,
      fwd.y + 0.015,
      fwd.z,
      44 * power,
      54 * power
    );
    this.sound.playBowRelease();
    this.aimHoldAmount = 0;
  }

  public step(dt: number): void {
    this.elapsed += dt;

    if (this.phase === 'title') {
      this.flightRenderer.update(this.flight, this.camera, this.scene, dt, true);
      return;
    }

    if (this.phase === 'flight_intro') {
      const rollKey =
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
        (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      const pitchKey =
        (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
        (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);

      // Decay mouse offset gently toward center
      this.flightMouseX *= Math.max(0, 1 - dt * 1.8);
      this.flightMouseY *= Math.max(0, 1 - dt * 1.8);

      const ev = stepFlightIntro(this.flight, dt, {
        rollInput: clamp(rollKey + this.flightMouseX, -1, 1),
        pitchInput: clamp(pitchKey + this.flightMouseY, -1, 1),
        suppressFirePressed: this.flightSuppressQueued,
      });
      this.flightSuppressQueued = false;

      if (ev.lightningStruckEngine) {
        this.sound.playThunder(true);
        this.sound.setFlightEngineDrone(true, true);
      } else if (ev.lightningAmbient) {
        this.sound.playThunder(false);
      }
      if (ev.fireSuppressedNow) {
        this.sound.playSnapBuild();
      }
      if (this.flight.masterWarning && !this.flight.fireSuppressed) {
        this.alarmAccum += dt;
        if (this.alarmAccum >= 1.15) {
          this.alarmAccum = 0;
          this.sound.playCockpitAlarm();
        }
      }

      this.flightRenderer.update(this.flight, this.camera, this.scene, dt, false);
      this.hud.updateFlightHUD(this.flight);

      if (ev.impactedBeach) {
        this.setPhase('crash_wakeup');
      }
      return;
    }

    if (this.phase === 'crash_wakeup') {
      this.wakeupTimer -= dt;
      const alpha = clamp(this.wakeupTimer / 2.2, 0, 1);
      this.hud.setBlackout(alpha);
      if (this.wakeupTimer <= 0) {
        this.setPhase('survival');
      }
    }

    if (this.phase !== 'survival' && this.phase !== 'crash_wakeup') {
      return;
    }

    // Keyboard look fallback (Arrow keys)
    const keyTurn =
      (this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0);
    const keyLook =
      (this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('ArrowDown') ? 1 : 0);
    if (keyTurn !== 0 || keyLook !== 0) {
      this.player.yaw += keyTurn * 1.95 * dt;
      this.player.pitch = clamp(this.player.pitch + keyLook * 1.45 * dt, -1.42, 1.42);
    }

    // 1. Player Movement
    const forward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const crouch =
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.keys.has('KeyC');

    const moveRes = stepPlayerMovement(
      this.player,
      this.world,
      {
        forward: this.hud.isCraftingOpen() ? 0 : forward,
        strafe: this.hud.isCraftingOpen() ? 0 : strafe,
        sprint,
        crouch,
        jumpPressed: this.jumpQueued,
      },
      dt
    );
    this.jumpQueued = false;

    if (moveRes.splashedWater) this.sound.playSplash();
    this.footstepAccum += moveRes.footstepMovedDist;
    const stepStride = this.player.sprinting ? 2.3 : 1.85;
    if (this.footstepAccum >= stepStride) {
      this.footstepAccum = 0;
      this.sound.playFootstep(this.player.inWater);
    }

    // 2. Day-Night Cycle & Atmospheric Sky/Ocean
    const dnEvents = advanceDayNight(this.dayNight, dt);
    if (dnEvents.enteredDusk) {
      this.hud.showToast(
        'DUSK FALLING — Pale eyes spotted watching from the treeline. Light fires & build stakes!',
        5.5
      );
      this.sound.playStalkerAlert(false);
    }
    if (dnEvents.enteredNight) {
      this.hud.showToast(
        'NIGHTFALL — Forest Stalkers are hunting! Hold your perimeter until 06:00 Dawn!',
        6.0
      );
      this.sound.playStalkerAlert(true);
    }
    if (dnEvents.crossedDawn) {
      this.exitLockSafe();
      this.phase = 'dawn_victory';
      this.hud.showEndScreen(true, Boolean(this.player.CheckpointPos), this.dayNight);
      return;
    }

    const atmos = sampleAtmosphere(this.dayNight.hours);
    this.scene.background = null;
    this.waterSky.update(this.elapsed, atmos, this.player.x, this.player.z);

    // 3. Aim / Bow Draw, Guard Sync, Hold-to-Slash Combo & Camera FOV
    if (this.attackCooldown > 0) this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    const curW = this.player.equippedWeapon;
    this.player.blocking =
      this.mouseRightDown &&
      !this.activeBlueprint &&
      !this.hud.isCraftingOpen() &&
      (curW === 'axe' || curW === 'torch' || curW === 'hands');

    if (
      this.mouseLeftDown &&
      this.attackCooldown <= 0 &&
      !this.activeBlueprint &&
      !this.hud.isCraftingOpen() &&
      (curW === 'axe' || curW === 'spear' || curW === 'torch' || curW === 'hands')
    ) {
      this.handlePrimaryPress();
    }
    const wantsAim =
      (this.player.equippedWeapon === 'bow' &&
        (this.bowDrawing || this.mouseRightDown) &&
        this.inv.arrows > 0) ||
      (this.player.equippedWeapon === 'spear' && this.mouseRightDown) ||
      (this.player.equippedWeapon === 'flare_gun' && this.mouseRightDown);

    if (wantsAim) {
      if (this.player.equippedWeapon === 'bow') this.bowDrawing = true;
      this.aimHoldAmount = Math.min(1, this.aimHoldAmount + dt * 1.85);
    } else {
      this.aimHoldAmount = Math.max(0, this.aimHoldAmount - dt * 4.5);
    }

    const targetFov = 68 - this.aimHoldAmount * 13 + (this.player.sprinting ? 4 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 10);
      this.camera.updateProjectionMatrix();
    }

    // 4. World Systems: Falling Trees, Structures/Cooking, Fishing, Projectiles, Wildlife & Stalkers
    const treeEv = stepTrees(this.world, dt, this.inv);
    if (treeEv.crashedTreeCount > 0) {
      this.sound.playTreeFall();
      if (treeEv.crushedStalkerCount > 0) {
        this.hud.triggerHitmarker(true);
        this.sound.playHitmarker(true);
        this.hud.showToast('CRUSHED STALKER UNDER FALLING TIMBER (+Mutant Bone)!');
      }
    }

    stepStructures(this.world, dt);

    const fishEv = stepFishing(
      this.world,
      this.player,
      this.inv,
      dt,
      this.mouseLeftDown && this.player.equippedWeapon === 'rod',
      this.strikeQueued
    );
    this.strikeQueued = false;
    if (fishEv.splashBite || fishEv.caughtFish) {
      this.sound.playSplash();
      if (fishEv.caughtFish) {
        this.hud.showToast('Caught a Coastal Salmon (+1 Raw Fish)! Grill it on a Campfire.');
      }
    }

    const projEv = stepProjectiles(this.world, this.inv, dt, this.player);
    if (projEv.retrievedSpearFromWater) {
      if (this.spearAutoSwitchRestore) {
        this.player.equippedWeapon = 'spear';
        this.spearAutoSwitchRestore = false;
      }
      this.hud.showToast('Cord-retrieved Spear from coastal surf.');
    }
    if (projEv.hitmarker) {
      this.hud.triggerHitmarker(projEv.headshot);
      this.sound.playHitmarker(projEv.headshot);
      if (projEv.gibEvents && projEv.gibEvents.length > 0) {
        this.islandRenderer.spawnZombieGibs(projEv.gibEvents);
      }
      if (!projEv.caughtFishBySpear && projEv.huntedMeatCount === 0) {
        this.sound.playZombieCrunchHit(Boolean(projEv.dismembered));
      }
      if (projEv.caughtFishBySpear) {
        if (this.spearAutoSwitchRestore && this.inv.unlockedWeapons.spear) {
          this.player.equippedWeapon = 'spear';
          this.spearAutoSwitchRestore = false;
        }
        this.sound.playSplash();
        this.hud.showToast('Spear-fished Coastal Salmon (+1 Raw Fish)!');
      } else if (projEv.huntedMeatCount > 0) {
        this.hud.showToast(`Hunted game (+${projEv.huntedMeatCount} Raw Meat)!`);
      } else if (projEv.killedStalkerCount > 0) {
        this.hud.showToast('INCENDIARY / HEADSHOT KILL! (+18 HP & +Bone)');
      }
    }

    stepWildlife(this.world, this.player, dt);

    const timePhase = getTimePhase(this.dayNight.hours);
    const stalkerEv = stepStalkersAndDirector(
      this.world,
      this.player,
      timePhase,
      this.dayNight.hours,
      dt,
      this.inv
    );
    if (stalkerEv.newScoutSpawned) {
      this.sound.playStalkerAlert(false);
    }
    if (stalkerEv.newNightWaveSpawned) {
      this.sound.playStalkerAlert(true);
      this.hud.showToast('MOVEMENT IN THE TREELINE — Stalker pack closing in!');
    }
    if (stalkerEv.stalkerImpaledOnStakes) {
      this.sound.playHitmarker(true);
      this.hud.showToast('Stalker impaled on your Sharpened Log Stakes!');
    }
    if (stalkerEv.stalkerWindingUp) {
      this.sound.playZombieJawSnap();
    }
    if (stalkerEv.zombieGroan) {
      this.sound.playZombieGroan(stalkerEv.zombieGroan.distance, stalkerEv.zombieGroan.snarl);
    }
    if (stalkerEv.blockedAttack) {
      this.sound.playSnapBuild();
      this.hud.triggerHitmarker(false);
      this.hud.showToast('🛡 BLOCKED CLAW ATTACK — STALKER STAGGERED! COUNTER [LMB]!');
    }
    if (stalkerEv.triggeredSecondWind) {
      this.sound.playThunder(false);
      this.hud.triggerDamageFlash(0.55);
      this.hud.showToast(
        `⚡ SECOND WIND! Monsters blasted back & stunned (${this.player.adrenalineCharges} left) — FIGHT BACK!`,
        4.5
      );
    } else if (stalkerEv.playerHitDamage > 0) {
      this.sound.playPlayerHit();
      this.hud.triggerDamageFlash(0.85);
    }

    // 5. Player Vitals & Campfire Warmth
    const nearLitFire = this.world.structures.some(
      (s) =>
        s.complete &&
        s.lit &&
        (s.kind === 'campfire' || s.kind === 'torch_post') &&
        Math.hypot(s.x - this.player.x, s.z - this.player.z) < 6.2
    );
    const insideShelter = this.world.structures.some(
      (s) =>
        s.complete &&
        s.kind === 'shelter' &&
        Math.hypot(s.x - this.player.x, s.z - this.player.z) < 3.5
    );
    stepPlayerVitals(this.player, dt, {
      isNight: timePhase === 'night' || timePhase === 'dusk',
      nearLitFire,
      insideShelter,
      holdingTorch: this.player.equippedWeapon === 'torch',
    });

    if (this.player.vitals.health <= 0) {
      this.exitLockSafe();
      this.phase = 'gameover';
      this.hud.showEndScreen(false, Boolean(this.player.CheckpointPos), this.dayNight);
      return;
    }

    // 6. Sync Camera, Blueprint Preview, Island 3D Scene & First-Person Viewmodels
    this.camera.position.set(this.player.x, this.player.y, this.player.z);
    this.camera.rotation.set(this.player.pitch, -this.player.yaw, 0);
    this.camera.updateMatrixWorld();

    if (this.activeBlueprint) {
      const bp = this.getBlueprintPlacement();
      this.islandRenderer.updateBlueprintPreview(
        this.activeBlueprint,
        bp.x,
        bp.z,
        bp.yaw,
        bp.valid
      );
    } else {
      this.islandRenderer.updateBlueprintPreview(null, 0, 0, 0, false);
    }

    const rodTip =
      this.player.equippedWeapon === 'rod'
        ? this.viewmodels.getWorldRodTip(this.camera)
        : null;

    this.islandRenderer.update(this.world, this.player, rodTip, this.elapsed, dt, atmos);
    this.viewmodels.update(
      this.player,
      this.inv,
      this.world.fishing,
      this.aimHoldAmount,
      this.elapsed,
      dt
    );
    this.hud.updateSurvivalHUD(
      this.player,
      this.inv,
      this.world,
      this.dayNight,
      this.activeBlueprint,
      dt,
      this.postFx.enabled
    );
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    this.step(dt);
    const showViewmodels = this.phase === 'survival' || this.phase === 'crash_wakeup';
    this.postFx.render(this.renderer, this.scene, this.camera, showViewmodels, () =>
      this.viewmodels.renderOverlay(this.renderer)
    );
  };
}

if (typeof document !== 'undefined' && document.getElementById('webgl-canvas')) {
  const game = new CastawayGame();
  // Expose clean diagnostic handle for automated integration tests
  (window as unknown as { __CASTAWAY_GAME__?: CastawayGame }).__CASTAWAY_GAME__ = game;
}
