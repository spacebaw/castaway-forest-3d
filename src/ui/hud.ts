import {
  BlueprintKind,
  GamePhase,
  InventoryState,
  PlayerState,
  WeaponId,
} from '../types';
import { FlightIntroState } from '../sim/flightIntro';
import { DayNightState, formatMilitaryTime, getTimePhase } from '../sim/dayNight';
import {
  BLUEPRINT_LABELS,
  findClosestCombatTarget,
  findHoveredInteractable,
  WorldSimState,
} from '../sim/worldEntities';
import {
  canCraftRecipe,
  CRAFTING_RECIPES,
  MAX_CARRIED_LOGS,
} from '../sim/inventoryCrafting';
import { BUNKER_SITE, CRASH_SITE, getTerrainHeight, WATER_LEVEL } from '../world/terrain';

export class TacticalHud {
  private readonly titleScreen = document.getElementById('title-screen')!;
  private readonly flightHud = document.getElementById('flight-hud')!;
  private readonly flightBanner = document.getElementById('flight-banner')!;
  private readonly flightSubprompt = document.getElementById('flight-subprompt')!;
  private readonly survivalHud = document.getElementById('survival-hud')!;
  private readonly craftingModal = document.getElementById('crafting-modal')!;
  private readonly endModal = document.getElementById('end-modal')!;
  private readonly blackoutOverlay = document.getElementById('blackout-overlay')!;
  private readonly damageVignette = document.getElementById('damage-vignette')!;

  private readonly dayPhaseEl = document.getElementById('hud-day-phase')!;
  private readonly clockEl = document.getElementById('hud-clock')!;
  private readonly objectivesList = document.getElementById('objectives-list')!;
  private readonly toastBanner = document.getElementById('toast-banner')!;
  private readonly interactPrompt = document.getElementById('interact-prompt')!;
  private readonly hitmarkerEl = document.getElementById('hitmarker')!;

  private readonly fishingHud = document.getElementById('fishing-hud')!;
  private readonly fishingStatus = document.getElementById('fishing-status')!;
  private readonly tensionFill = document.getElementById('tension-fill')!;
  private readonly combatTargetHud = document.getElementById('combat-target-hud')!;
  private readonly ctName = document.getElementById('ct-name')!;
  private readonly ctState = document.getElementById('ct-state')!;
  private readonly ctBarFill = document.getElementById('ct-bar-fill')!;
  private readonly ctHint = document.getElementById('ct-hint')!;

  private readonly buildBar = document.getElementById('build-bar')!;
  private readonly gpsDevice = document.getElementById('gps-device')!;
  private readonly gpsCanvas = document.getElementById('gps-canvas') as HTMLCanvasElement;
  private readonly gpsCtx = this.gpsCanvas.getContext('2d')!;
  private readonly gpsFooter = document.getElementById('gps-footer')!;
  private readonly gpsBgImage: ImageData;

  private toastTimer = 0;
  private hitmarkerTimer = 0;
  private damageFlash = 0;
  private gpsZoomed = false;

  constructor() {
    // Pre-render topographic island map onto ImageData for crisp 60fps GPS rendering!
    this.gpsBgImage = this.prerenderTopoMap();
  }

  private prerenderTopoMap(): ImageData {
    const w = this.gpsCanvas.width;
    const h = this.gpsCanvas.height;
    const img = this.gpsCtx.createImageData(w, h);
    const scale = 360 / w; // Covers -180m..+180m

    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const wx = (px - w * 0.5) * scale;
        const wz = (py - h * 0.5) * scale;
        const elev = getTerrainHeight(wx, wz);

        let r = 8;
        let g = 24;
        let b = 22;

        if (elev < WATER_LEVEL - 2.0) {
          r = 6;
          g = 19;
          b = 26;
        } else if (elev < WATER_LEVEL) {
          // Shallow fishing surf ring
          r = 15;
          g = 48;
          b = 52;
        } else if (elev < 2.7) {
          // Sandy/rocky coastline
          r = 66;
          g = 72;
          b = 52;
        } else {
          // Forest interior + contour lines every 4m
          const contour = Math.abs((elev % 4.0) - 2.0) < 0.22 ? 22 : 0;
          r = 20 + Math.min(35, elev * 1.4) + contour;
          g = 48 + Math.min(48, elev * 2.1) + contour;
          b = 30 + contour * 0.5;
        }

        const idx = (py * w + px) * 4;
        img.data[idx] = r;
        img.data[idx + 1] = g;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
      }
    }
    return img;
  }

  public showToast(msg: string, duration = 3.2): void {
    if (!msg) return;
    this.toastBanner.textContent = msg;
    this.toastBanner.classList.add('visible');
    this.toastTimer = duration;
  }

  public triggerHitmarker(headshot = false): void {
    this.hitmarkerEl.classList.toggle('headshot', headshot);
    this.hitmarkerEl.classList.add('active');
    this.hitmarkerTimer = 0.14;
  }

  public triggerDamageFlash(intensity = 0.85): void {
    this.damageFlash = Math.min(1, Math.max(this.damageFlash, intensity));
  }

  public setPhaseUI(phase: GamePhase): void {
    this.titleScreen.classList.toggle('active', phase === 'title');
    this.flightHud.classList.toggle('hidden', phase !== 'flight_intro');
    this.survivalHud.classList.toggle('hidden', phase !== 'survival' && phase !== 'crash_wakeup');
    if (phase !== 'gameover' && phase !== 'dawn_victory') {
      this.endModal.classList.remove('active');
    }
  }

  public showEndScreen(
    victory: boolean,
    hasCheckpoint: boolean,
    dayNight: DayNightState
  ): void {
    const eyebrow = document.getElementById('end-eyebrow')!;
    const title = document.getElementById('end-title')!;
    const summary = document.getElementById('end-summary')!;
    const btnCont = document.getElementById('btn-continue-respawn')!;

    if (victory) {
      eyebrow.textContent = `DAY ${dayNight.dayNumber} • 06:00 DAWN`;
      title.textContent = 'FIRST NIGHT SURVIVED';
      summary.textContent =
        'Golden coastal sunlight pierces the dark pines. The nocturnal forest stalkers have retreated into the interior ridge caves. You held your perimeter and survived the first night.';
      btnCont.textContent = 'KEEP SURVIVING (SANDBOX DAY 2+)';
    } else {
      eyebrow.textContent = `KIA // ${formatMilitaryTime(dayNight.hours)}`;
      title.textContent = 'OVERRUN IN THE DARK';
      summary.textContent = hasCheckpoint
        ? 'You collapsed from your injuries, but your A-Frame Log Shelter checkpoint stands ready.'
        : 'The island claimed another survivor. Fortify your camp with sharpened log stakes, keep a torch lit, and cook provisions before nightfall.';
      btnCont.textContent = hasCheckpoint ? 'RESPAWN AT SHELTER' : 'RESPAWN AT CRASH BEACH';
    }

    this.endModal.classList.add('active');
  }

  public updateFlightHUD(flight: FlightIntroState): void {
    this.flightBanner.textContent = flight.statusBanner;
    this.flightBanner.classList.toggle('danger', flight.engineFire);
    this.flightSubprompt.textContent = flight.subPrompt;
    this.blackoutOverlay.style.opacity = String(flight.blackoutAlpha);
  }

  public setBlackout(alpha: number): void {
    this.blackoutOverlay.style.opacity = String(Math.max(0, Math.min(1, alpha)));
  }

  public updateSurvivalHUD(
    player: PlayerState,
    inv: InventoryState,
    world: WorldSimState,
    dayNight: DayNightState,
    activeBlueprint: BlueprintKind | null,
    dt: number,
    postFxEnabled = true
  ): void {
    // Timers
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastBanner.classList.remove('visible');
      }
    }
    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) {
        this.hitmarkerEl.classList.remove('active');
      }
    }
    if (this.damageFlash > 0) {
      this.damageFlash = Math.max(0, this.damageFlash - dt * 2.2);
    }
    const lowHpPulse = player.vitals.health < 30 ? (1 - player.vitals.health / 30) * 0.55 : 0;
    this.damageVignette.style.opacity = String(Math.max(this.damageFlash, lowHpPulse));

    // Day & Clock
    const phase = getTimePhase(dayNight.hours).toUpperCase();
    this.dayPhaseEl.textContent = `DAY ${dayNight.dayNumber} • ${phase}`;
    this.clockEl.textContent = formatMilitaryTime(dayNight.hours);

    // Dynamic First-Night Objectives
    const hasAxe = inv.unlockedWeapons.axe;
    const hasCampOrShelter = world.structures.some(
      (s) => s.complete && (s.kind === 'campfire' || s.kind === 'shelter')
    );
    const hasCraftedGear =
      inv.unlockedWeapons.spear || inv.unlockedWeapons.bow || inv.unlockedWeapons.rod;
    const hasCookedOrStakes =
      inv.cooked_fish > 0 ||
      inv.cooked_meat > 0 ||
      world.structures.some((s) => s.complete && s.kind === 'stakes');

    const objs = [
      { done: hasAxe, text: 'Axe Ready [1] — Loot orange crash case ahead [E]' },
      { done: hasCampOrShelter, text: 'Chop trees & Snap-Build Campfire or Shelter [B]' },
      { done: hasCraftedGear, text: 'Craft Spear, Bow, or Fishing Rod in Pack [TAB]' },
      { done: hasCookedOrStakes, text: 'Fish/Hunt & Grill food + place Log Stakes' },
      { done: dayNight.survivedFirstNight, text: 'Fight off Stalkers ([LMB]/[RMB]/[Q] or [H] Lure)' },
    ];
    this.objectivesList.innerHTML = objs
      .map((o) => `<li class="${o.done ? 'done' : ''}">${o.done ? '✓' : '▸'} ${o.text}</li>`)
      .join('');

    // Vitals Bars
    const setBar = (id: string, val: number) => {
      const bar = document.getElementById(`bar-${id}`);
      const txt = document.getElementById(`val-${id}`);
      if (bar) bar.style.width = `${Math.round(val)}%`;
      if (txt) txt.textContent = String(Math.round(val));
    };
    setBar('hp', player.vitals.health);
    setBar('armor', player.vitals.armor);
    setBar('stamina', player.vitals.stamina);
    setBar('hunger', player.vitals.hunger);
    setBar('hydration', player.vitals.hydration);
    setBar('warmth', player.vitals.warmth);

    // Adrenaline Second-Wind & Shoulder Log Badges
    const adrBadge = document.getElementById('adrenaline-badge')!;
    adrBadge.textContent = `⚡ SECOND WIND: ${player.adrenalineCharges}/3`;
    adrBadge.style.opacity = player.adrenalineCharges > 0 ? '1' : '0.45';

    const logBadge = document.getElementById('shoulder-log-badge')!;
    logBadge.classList.toggle('hidden', inv.logs === 0);
    logBadge.textContent = `SHOULDER LOGS: ${inv.logs}/${MAX_CARRIED_LOGS} [G DROP]`;

    // Hotbar active & locked states
    const slots = document.querySelectorAll<HTMLElement>('.hotbar .slot[data-slot]');
    slots.forEach((el) => {
      const w = el.dataset.slot as WeaponId;
      el.classList.toggle('active', player.equippedWeapon === w);
      el.classList.toggle('locked', !inv.unlockedWeapons[w]);
    });
    document.getElementById('hud-arrows')!.textContent = String(inv.arrows);
    document.getElementById('hud-flares')!.textContent = String(inv.flares);
    const totalFood = inv.cooked_fish + inv.cooked_meat + inv.ration + inv.medkit;
    document.getElementById('hud-food')!.textContent = String(totalFood);
    document.getElementById('slot-light')!.classList.toggle('active', player.flashlightOn);
    document.getElementById('slot-build')!.classList.toggle('active', activeBlueprint !== null);
    document.getElementById('slot-fx')!.classList.toggle('active', postFxEnabled);

    // Blueprint Bar
    this.buildBar.classList.toggle('hidden', activeBlueprint === null);
    if (activeBlueprint) {
      document.querySelectorAll<HTMLElement>('.bp-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.bp === activeBlueprint);
      });
    }

    // Hover Interaction Prompt
    const hovered = findHoveredInteractable(world, player);
    if (hovered) {
      this.interactPrompt.classList.remove('hidden');
      if (hovered.type === 'drop') {
        this.interactPrompt.textContent = `[E] Pick up ${hovered.drop.label}`;
      } else {
        const s = hovered.structure;
        if (!s.complete) {
          this.interactPrompt.textContent = `[E] Snap Materials -> ${BLUEPRINT_LABELS[s.kind]} (${s.added.logs}/${s.required.logs} Log, ${s.added.sticks}/${s.required.sticks} Stick, ${s.added.stones}/${s.required.stones} Stone)`;
        } else if (s.kind === 'campfire') {
          if (!s.lit) {
            this.interactPrompt.textContent = '[E] Ignite Campfire';
          } else if (s.cooking?.cooked) {
            this.interactPrompt.textContent = '[E] Collect Sizzling Cooked Food!';
          } else if (s.cooking) {
            this.interactPrompt.textContent = `Cooking on Spit (${Math.round(s.cooking.progress * 100)}%)...`;
          } else if (inv.raw_fish > 0 || inv.raw_meat > 0) {
            this.interactPrompt.textContent = '[E] Grill Raw Fish / Meat over Fire';
          } else {
            this.interactPrompt.textContent = '[E] Campfire (Warmth Active)';
          }
        } else if (s.kind === 'shelter') {
          this.interactPrompt.textContent = '[E] Save Checkpoint & Drink Caught Rainwater';
        } else if (s.kind === 'torch_post') {
          this.interactPrompt.textContent = s.lit
            ? 'Perimeter Torch (Repelling Stalkers)'
            : '[E] Relight Standing Perimeter Torch';
        } else {
          this.interactPrompt.textContent = `[E] Inspect / Repair ${BLUEPRINT_LABELS[s.kind]}`;
        }
      }
    } else {
      this.interactPrompt.classList.add('hidden');
    }

    // Fishing Tension HUD
    const fs = world.fishing;
    const showFishHud = fs.phase !== 'idle';
    this.fishingHud.classList.toggle('hidden', !showFishHud);
    if (showFishHud) {
      this.fishingStatus.textContent = fs.message || fs.phase.toUpperCase();
      this.tensionFill.style.width = `${Math.min(100, Math.round(fs.tension))}%`;
      this.tensionFill.style.background =
        fs.tension > 75 ? '#e03428' : fs.fishPulling ? '#e29a3b' : '#69cf88';
    }

    // Enemy Target Health & Counter-Attack HUD
    const targetInfo =
      fs.phase === 'idle' ? findClosestCombatTarget(world, player, 24.0) : null;
    if (targetInfo) {
      const st = targetInfo.stalker;
      this.combatTargetHud.classList.remove('hidden');
      this.combatTargetHud.classList.toggle('windup', st.behavior === 'windup');
      this.ctName.textContent =
        st.kind === 'pale_brute' ? 'BLOATED CORPSE BRUTE' : 'RISEN ZOMBIE';
      const pct = Math.max(0, Math.min(100, Math.round((st.hp / st.maxHp) * 100)));
      this.ctBarFill.style.width = `${pct}%`;

      this.ctState.classList.remove('danger', 'stunned');
      if (st.behavior === 'windup') {
        this.ctState.textContent = '⚠ LUNGE WINDUP!';
        this.ctState.classList.add('danger');
        this.ctHint.textContent = 'COUNTER NOW [LMB] • BLOCK [RMB] • SHOVE [Q]!';
      } else if (st.behavior === 'flinching') {
        this.ctState.textContent = 'STUNNED — FINISH IT!';
        this.ctState.classList.add('stunned');
        this.ctHint.textContent = 'HOLD [LMB] TO CLEAVE WHILE STAGGERED!';
      } else if (st.behavior === 'burning') {
        this.ctState.textContent = 'BURNING!';
        this.ctState.classList.add('stunned');
        this.ctHint.textContent = '[LMB] SLASH • [Q] SHOVE';
      } else if (st.behavior === 'stalking_treeline') {
        this.ctState.textContent = `${Math.round(targetInfo.dist)}M • SCOUTING`;
        this.ctHint.textContent = 'RUSH IN OR PRESS [H] TO CHALLENGE!';
      } else {
        this.ctState.textContent = `${Math.round(targetInfo.dist)}M • ${st.behavior.toUpperCase()}`;
        this.ctHint.textContent = player.blocking
          ? '🛡 GUARD UP (80% DMG BLOCK) • [LMB] BASH!'
          : '[LMB] HOLD SLASH • [RMB] BLOCK • [Q] SHOVE';
      }
    } else {
      this.combatTargetHud.classList.add('hidden');
    }

    // Handheld Tactical GPS Canvas
    this.gpsDevice.classList.toggle('zoomed', this.gpsZoomed);
    this.renderGPS(player, world);
  }

  public setGpsZoomed(zoomed: boolean): void {
    this.gpsZoomed = zoomed;
    this.gpsDevice.classList.toggle('zoomed', zoomed);
  }

  private renderGPS(player: PlayerState, world: WorldSimState): void {
    const ctx = this.gpsCtx;
    const w = this.gpsCanvas.width;
    const h = this.gpsCanvas.height;
    const scale = w / 360;

    ctx.putImageData(this.gpsBgImage, 0, 0);

    const toPx = (wx: number, wz: number): [number, number] => [
      w * 0.5 + wx * scale,
      h * 0.5 + wz * scale,
    ];

    // Tactical grid crosshairs
    ctx.strokeStyle = 'rgba(110, 220, 155, 0.14)';
    ctx.lineWidth = 1;
    for (let g = 35; g < w; g += 35) {
      ctx.beginPath();
      ctx.moveTo(g, 0);
      ctx.lineTo(g, h);
      ctx.moveTo(0, g);
      ctx.lineTo(w, g);
      ctx.stroke();
    }

    // Crash Site Emergency Beacon
    const [cx, cz] = toPx(CRASH_SITE.x, CRASH_SITE.z);
    ctx.fillStyle = '#ff9c38';
    ctx.beginPath();
    ctx.arc(cx, cz, 4, 0, Math.PI * 2);
    ctx.fill();

    // Western Fishing Cove Marker
    const [fx, fz] = toPx(-96, 24);
    ctx.strokeStyle = '#69d8f0';
    ctx.beginPath();
    ctx.arc(fx, fz, 4, 0, Math.PI * 2);
    ctx.stroke();

    // Coastal Munitions Bunker Marker (Flare Gun + Heavy Armor!)
    const [bx, bz] = toPx(BUNKER_SITE.x, BUNKER_SITE.z);
    ctx.fillStyle = '#ffe066';
    ctx.beginPath();
    ctx.moveTo(bx, bz - 5);
    ctx.lineTo(bx + 4.5, bz);
    ctx.lineTo(bx, bz + 5);
    ctx.lineTo(bx - 4.5, bz);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffe066';
    ctx.font = 'bold 8px monospace';
    ctx.fillText('BNK', bx + 6, bz + 3);

    // Active Ground Flares on GPS
    for (const gf of world.groundFlares) {
      const [gx, gz] = toPx(gf.x, gf.z);
      ctx.fillStyle = '#ff4b2b';
      ctx.beginPath();
      ctx.arc(gx, gz, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player Built Structures (Campfires & Shelters)
    for (const s of world.structures) {
      const [sx, sz] = toPx(s.x, s.z);
      ctx.fillStyle = s.complete ? '#69cf88' : '#69d8f0';
      ctx.fillRect(sx - 3, sz - 3, 6, 6);
    }

    // Nocturnal Stalker Proximity Blips (within 55m!)
    let nearbyThreats = 0;
    for (const st of world.stalkers) {
      if (st.behavior === 'dead') continue;
      if (Math.hypot(st.x - player.x, st.z - player.z) < 55) {
        nearbyThreats++;
        const [tx, tz] = toPx(st.x, st.z);
        ctx.fillStyle = '#ff2d24';
        ctx.beginPath();
        ctx.arc(tx, tz, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Player Heading Cone & Dot
    const [px, pz] = toPx(player.x, player.z);
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(player.yaw);
    ctx.fillStyle = 'rgba(130, 255, 180, 0.24)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-12, -26);
    ctx.lineTo(12, -26);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.lineTo(4, 4);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    this.gpsFooter.textContent =
      nearbyThreats > 0
        ? `ALERT: ${nearbyThreats} HOSTILE MOTION SIGNALS`
        : `POS ${Math.round(player.x)}E, ${Math.round(-player.z)}N`;
  }

  public renderCraftingModal(
    inv: InventoryState,
    onCraft: (recipeId: string) => void
  ): void {
    const invGrid = document.getElementById('inventory-grid')!;
    const items: Array<[string, number]> = [
      ['Shoulder Logs', inv.logs],
      ['Forest Sticks', inv.sticks],
      ['Flint Stones', inv.stones],
      ['Braided Rope', inv.rope],
      ['Wreckage Cloth', inv.cloth],
      ['Pine Resin', inv.resin],
      ['Mutant Bones', inv.bones],
      ['Stone Arrows', inv.arrows],
      ['26.5mm Flares', inv.flares],
      ['Raw Fish', inv.raw_fish],
      ['Roasted Fish', inv.cooked_fish],
      ['Raw Game Meat', inv.raw_meat],
      ['Grilled Meat', inv.cooked_meat],
      ['Flight Rations', inv.ration],
      ['Medkits', inv.medkit],
    ];
    invGrid.innerHTML = items
      .map(
        ([label, count]) =>
          `<div class="inv-cell"><span>${label}</span><strong>${count}</strong></div>`
      )
      .join('');

    const recList = document.getElementById('recipes-list')!;
    recList.innerHTML = '';
    for (const r of CRAFTING_RECIPES) {
      const craftable = canCraftRecipe(inv, r);
      const alreadyOwned = Boolean(
        r.grantsWeapon && inv.unlockedWeapons[r.grantsWeapon] && !r.grantsResource
      );
      const costStr = Object.entries(r.costs)
        .map(([k, v]) => `${v} ${k}`)
        .join(' + ');

      const card = document.createElement('div');
      card.className = 'recipe-card';
      card.innerHTML = `
        <div class="recipe-info">
          <div class="r-title">${r.name}</div>
          <div class="r-sub">${r.subtitle}</div>
          <div class="r-cost">COST: ${costStr}</div>
        </div>
      `;
      const btn = document.createElement('button');
      btn.className = craftable ? 'btn-primary' : 'btn-secondary';
      btn.textContent = alreadyOwned ? 'CRAFTED' : 'CRAFT';
      btn.disabled = !craftable;
      if (!craftable) btn.style.opacity = '0.45';
      btn.addEventListener('click', () => onCraft(r.id));
      card.appendChild(btn);
      recList.appendChild(card);
    }
  }

  public setCraftingOpen(open: boolean): void {
    this.craftingModal.classList.toggle('active', open);
  }

  public isCraftingOpen(): boolean {
    return this.craftingModal.classList.contains('active');
  }
}
