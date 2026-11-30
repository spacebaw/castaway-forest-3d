import { clamp, createRng } from '../math/prng';

export type FlightStage =
  | 'nyc_climbout'
  | 'storm_turbulence'
  | 'engine_fire_glide'
  | 'beach_impact'
  | 'crashed';

export interface StormCellHazard {
  id: number;
  offsetX: number; // -1..+1 lateral corridor
  offsetY: number; // -1..+1 vertical corridor
  zDist: number; // meters ahead of cockpit
  active: boolean;
}

export interface FlightIntroState {
  elapsed: number;
  duration: number;
  stage: FlightStage;
  altitudeFeet: number;
  airspeedKnots: number;
  roll: number; // radians (-0.85..+0.85)
  pitch: number; // radians (-0.5..+0.5)
  lateralOffset: number; // -40..+40m
  verticalOffset: number; // -20..+20m
  hullIntegrity: number; // 0..100 (visual stress, never kills player in intro)
  engineFire: boolean;
  fireSuppressed: boolean;
  masterWarning: boolean;
  windshieldCracked: boolean;
  lightningFlash: number; // 0..1 screen/sky illumination
  turbulenceShake: number; // 0..1
  islandVisibility: number; // 0..1
  blackoutAlpha: number; // 0..1 at final impact
  statusBanner: string;
  subPrompt: string;
  hazards: StormCellHazard[];
}

export const FLIGHT_INTRO_DURATION = 29.0;

export function createFlightIntroState(seed = 2026): FlightIntroState {
  const rng = createRng(seed);
  const hazards: StormCellHazard[] = [];
  for (let i = 0; i < 6; i++) {
    hazards.push({
      id: i + 1,
      offsetX: (rng() * 2 - 1) * 18,
      offsetY: (rng() * 2 - 1) * 7,
      zDist: 180 + i * 145,
      active: true,
    });
  }

  return {
    elapsed: 0,
    duration: FLIGHT_INTRO_DURATION,
    stage: 'nyc_climbout',
    altitudeFeet: 2850,
    airspeedKnots: 215,
    roll: 0,
    pitch: 0.06,
    lateralOffset: 0,
    verticalOffset: 0,
    hullIntegrity: 100,
    engineFire: false,
    fireSuppressed: false,
    masterWarning: false,
    windshieldCracked: false,
    lightningFlash: 0,
    turbulenceShake: 0.12,
    islandVisibility: 0,
    blackoutAlpha: 0,
    statusBanner: 'DEPARTING NYC // JFK CHARTER FLIGHT 409 — ATLANTIC STORM FRONT AHEAD',
    subPrompt: 'STEER YOKE [W/A/S/D or MOUSE] TO HOLD WINGS LEVEL',
    hazards,
  };
}

export interface FlightControlsInput {
  rollInput: number; // -1 (left) .. +1 (right)
  pitchInput: number; // -1 (nose down) .. +1 (pull up)
  suppressFirePressed: boolean;
}

export interface FlightStepEvents {
  lightningStruckEngine: boolean;
  lightningAmbient: boolean;
  fireSuppressedNow: boolean;
  impactedBeach: boolean;
}

export function stepFlightIntro(
  state: FlightIntroState,
  dt: number,
  input: FlightControlsInput
): FlightStepEvents {
  const events: FlightStepEvents = {
    lightningStruckEngine: false,
    lightningAmbient: false,
    fireSuppressedNow: false,
    impactedBeach: false,
  };

  if (state.stage === 'crashed') return events;

  const prevElapsed = state.elapsed;
  state.elapsed = Math.min(state.duration, state.elapsed + dt);
  const t = state.elapsed;

  // Decay flash
  state.lightningFlash = Math.max(0, state.lightningFlash - dt * 2.6);

  // Stage transitions
  if (t < 7.5) {
    state.stage = 'nyc_climbout';
    state.altitudeFeet = 2850 + t * 55;
    state.airspeedKnots = 215 - t * 1.2;
    state.turbulenceShake = 0.14 + (t / 7.5) * 0.22;
    state.statusBanner = 'CLIMBING OUT OF DUSK MANHATTAN — ENTERING CATEGORY 4 SQUALL LINE';
    state.subPrompt = 'BANK WITH [A / D] OR MOUSE TO FIGHT CROSSWIND GUSTS';
  } else if (t < 15.5) {
    state.stage = 'storm_turbulence';
    state.altitudeFeet = 3260 - (t - 7.5) * 95;
    state.airspeedKnots = 204 + Math.sin(t * 3.2) * 9;
    state.turbulenceShake = 0.45;
    state.statusBanner = 'SEVERE OCEAN TURBULENCE — DODGE LIGHTNING CELLS IN FLIGHT PATH';
    state.subPrompt = 'STEER AROUND STORM CELLS [W/A/S/D] — WATCH RADAR';

    // Periodic ambient lightning
    if (Math.floor(prevElapsed * 0.55) !== Math.floor(t * 0.55)) {
      state.lightningFlash = 0.85;
      events.lightningAmbient = true;
    }
  } else if (t < 25.8) {
    if (prevElapsed < 15.5) {
      // Direct lightning strike on starboard engine!
      state.engineFire = true;
      state.masterWarning = true;
      state.windshieldCracked = true;
      state.lightningFlash = 1.0;
      state.hullIntegrity = Math.max(35, state.hullIntegrity - 38);
      events.lightningStruckEngine = true;
    }
    state.stage = 'engine_fire_glide';

    if (input.suppressFirePressed && !state.fireSuppressed) {
      state.fireSuppressed = true;
      events.fireSuppressedNow = true;
    }

    const descentRate = state.fireSuppressed ? 215 : 255;
    state.altitudeFeet = Math.max(85, 2500 - (t - 15.5) * descentRate);
    state.airspeedKnots = 168 - (t - 15.5) * 3.2;
    state.turbulenceShake = state.fireSuppressed ? 0.52 : 0.78;
    state.islandVisibility = clamp((t - 18.0) / 6.5, 0, 1);

    if (!state.fireSuppressed) {
      state.statusBanner = 'MASTER WARNING // STARBOARD ENGINE FIRE — DUAL HYDRAULIC FAILURE!';
      state.subPrompt = 'PRESS [E] TO PULL EMERGENCY FIRE CUTOFF • GLIDE TOWARD ISLAND BEACH [W/A/S/D]';
    } else {
      state.statusBanner = 'FUEL CUTOFF ENGAGED — UNCHARTED ISLAND REEF SPOTTED AHEAD!';
      state.subPrompt = 'HOLD NOSE UP [S / W] & AIM FOR THE SOUTHERN SURF BEACH!';
    }

    if (Math.floor(prevElapsed * 0.45) !== Math.floor(t * 0.45)) {
      state.lightningFlash = 0.72;
      events.lightningAmbient = true;
    }
  } else if (t < state.duration) {
    state.stage = 'beach_impact';
    const impactProgress = (t - 25.8) / (state.duration - 25.8);
    state.altitudeFeet = Math.max(8, 120 * (1 - impactProgress));
    state.airspeedKnots = Math.max(0, 132 * (1 - impactProgress * 0.92));
    state.turbulenceShake = 1.0;
    state.statusBanner = 'BRACE FOR IMPACT! TREELINE & SURF COLLISION!';
    state.subPrompt = 'HOLD WINGS LEVEL!';
    state.blackoutAlpha = clamp((impactProgress - 0.42) / 0.55, 0, 1);
  }

  // Aerodynamic roll & pitch response + asymmetric thrust pull when starboard engine is burning
  const fireRollPull = state.engineFire ? (state.fireSuppressed ? 0.24 : 0.52) : 0;
  const gustRoll =
    Math.sin(t * 2.7) * 0.22 * state.turbulenceShake +
    Math.cos(t * 5.9) * 0.14 * state.turbulenceShake;
  const gustPitch = Math.sin(t * 3.4 + 1.2) * 0.12 * state.turbulenceShake;

  const targetRoll = clamp(input.rollInput * 0.68 + fireRollPull + gustRoll, -0.85, 0.85);
  const targetPitch = clamp(input.pitchInput * 0.38 + gustPitch - (state.engineFire ? 0.12 : -0.04), -0.45, 0.42);

  state.roll += (targetRoll - state.roll) * Math.min(1, dt * 4.5);
  state.pitch += (targetPitch - state.pitch) * Math.min(1, dt * 4.0);

  state.lateralOffset = clamp(state.lateralOffset + state.roll * 22 * dt, -36, 36);
  state.verticalOffset = clamp(state.verticalOffset + state.pitch * 15 * dt, -16, 16);

  // Advance storm cell hazards
  const forwardSpeed = state.airspeedKnots * 0.52;
  for (const h of state.hazards) {
    if (!h.active) continue;
    h.zDist -= forwardSpeed * dt;
    if (h.zDist <= 8 && h.zDist >= -12) {
      const dist = Math.hypot(state.lateralOffset - h.offsetX, state.verticalOffset - h.offsetY);
      if (dist < 10.5) {
        h.active = false;
        state.lightningFlash = 0.95;
        state.hullIntegrity = Math.max(20, state.hullIntegrity - 10);
        events.lightningAmbient = true;
      }
    }
    if (h.zDist < -25) {
      h.zDist += 780;
    }
  }

  if (state.elapsed >= state.duration) {
    state.stage = 'crashed';
    state.blackoutAlpha = 1;
    events.impactedBeach = true;
  }

  return events;
}
