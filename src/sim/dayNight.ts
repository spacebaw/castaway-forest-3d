import { clamp, lerp } from '../math/prng';

export type TimeOfDayPhase = 'afternoon' | 'dusk' | 'night' | 'dawn';

export interface DayNightState {
  hours: number; // 0..24
  dayNumber: number;
  survivedFirstNight: boolean;
  totalElapsedSeconds: number;
}

// 1 game hour = 38 real seconds (~5.5 minutes from Dusk 18:00 to Dawn 06:00)
export const REAL_SECONDS_PER_GAME_HOUR = 38.0;

export function createInitialDayNight(): DayNightState {
  return {
    hours: 15.5, // 15:30 PM — crisp golden-slate afternoon right after crash
    dayNumber: 1,
    survivedFirstNight: false,
    totalElapsedSeconds: 0,
  };
}

export function advanceDayNight(
  state: DayNightState,
  dt: number,
  speedMultiplier = 1.0
): { crossedDawn: boolean; enteredDusk: boolean; enteredNight: boolean } {
  const prevPhase = getTimePhase(state.hours);
  const deltaHours = (dt * speedMultiplier) / REAL_SECONDS_PER_GAME_HOUR;
  state.totalElapsedSeconds += dt;

  let nextHours = state.hours + deltaHours;
  let crossedDawn = false;

  if (nextHours >= 24.0) {
    nextHours -= 24.0;
    state.dayNumber += 1;
  }

  // Detect crossing 06:00 AM after surviving the first night
  if (!state.survivedFirstNight && state.dayNumber >= 2 && state.hours < 6.0 && nextHours >= 6.0) {
    crossedDawn = true;
    state.survivedFirstNight = true;
  }

  state.hours = nextHours;
  const nextPhase = getTimePhase(state.hours);

  return {
    crossedDawn,
    enteredDusk: prevPhase !== 'dusk' && nextPhase === 'dusk',
    enteredNight: prevPhase !== 'night' && nextPhase === 'night',
  };
}

export function getTimePhase(hours: number): TimeOfDayPhase {
  const h = ((hours % 24) + 24) % 24;
  if (h >= 5.75 && h < 8.0) return 'dawn';
  if (h >= 8.0 && h < 18.0) return 'afternoon';
  if (h >= 18.0 && h < 20.0) return 'dusk';
  return 'night';
}

export function formatMilitaryTime(hours: number): string {
  const hNorm = ((hours % 24) + 24) % 24;
  const hh = Math.floor(hNorm);
  const mm = Math.floor((hNorm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export interface AtmosphereSample {
  sunElevation: number; // -1..+1
  sunAzimuth: number; // radians
  sunIntensity: number;
  moonIntensity: number;
  ambientIntensity: number;
  fogDensity: number;
  skyTopHex: number;
  skyHorizonHex: number;
  fogHex: number;
  sunColorHex: number;
  starVisibility: number; // 0..1
}

function lerpHex(c1: number, c2: number, t: number): number {
  const k = clamp(t, 0, 1);
  const r1 = (c1 >> 16) & 0xff;
  const g1 = (c1 >> 8) & 0xff;
  const b1 = c1 & 0xff;
  const r2 = (c2 >> 16) & 0xff;
  const g2 = (c2 >> 8) & 0xff;
  const b2 = c2 & 0xff;
  const r = Math.round(lerp(r1, r2, k));
  const g = Math.round(lerp(g1, g2, k));
  const b = Math.round(lerp(b1, b2, k));
  return (r << 16) | (g << 8) | b;
}

export function sampleAtmosphere(hours: number): AtmosphereSample {
  const h = ((hours % 24) + 24) % 24;
  // Sun rises at 06:00, peaks at 12:00, sets at 19:00
  const sunAngle = ((h - 6.0) / 24.0) * Math.PI * 2;
  const sunElevation = Math.sin(sunAngle);
  const sunAzimuth = ((h - 12.0) / 12.0) * Math.PI * 0.85;

  if (h >= 7.5 && h < 17.2) {
    // Crisp overcast/golden coastal afternoon (Sons of the Forest Pacific NW vibe)
    const lateFactor = clamp((h - 15.0) / 2.2, 0, 1);
    return {
      sunElevation,
      sunAzimuth,
      sunIntensity: lerp(2.35, 1.85, lateFactor),
      moonIntensity: 0,
      ambientIntensity: lerp(0.72, 0.56, lateFactor),
      fogDensity: lerp(0.0046, 0.0058, lateFactor),
      skyTopHex: lerpHex(0x274766, 0x2c3b52, lateFactor),
      skyHorizonHex: lerpHex(0x7c93a3, 0xb88463, lateFactor),
      fogHex: lerpHex(0x6d818e, 0x8d7263, lateFactor),
      sunColorHex: lerpHex(0xfff1dc, 0xffb36b, lateFactor),
      starVisibility: 0,
    };
  }

  if (h >= 17.2 && h < 20.1) {
    // Blood-amber dusk transitioning into deep forest twilight
    const t = clamp((h - 17.2) / 2.9, 0, 1);
    return {
      sunElevation,
      sunAzimuth,
      sunIntensity: lerp(1.85, 0.04, t),
      moonIntensity: lerp(0.0, 0.42, t),
      ambientIntensity: lerp(0.56, 0.22, t),
      fogDensity: lerp(0.0058, 0.0092, t),
      skyTopHex: lerpHex(0x2c3b52, 0x070c16, t),
      skyHorizonHex: lerpHex(0xc46b45, 0x121d2d, t),
      fogHex: lerpHex(0x8a5d52, 0x0d1520, t),
      sunColorHex: lerpHex(0xff944d, 0x6b4a5e, t),
      starVisibility: clamp((t - 0.35) / 0.65, 0, 1),
    };
  }

  if (h >= 5.5 && h < 7.5) {
    // Cold misty coastal dawn breaking through pines
    const t = clamp((h - 5.5) / 2.0, 0, 1);
    return {
      sunElevation,
      sunAzimuth,
      sunIntensity: lerp(0.08, 2.1, t),
      moonIntensity: lerp(0.38, 0.0, t),
      ambientIntensity: lerp(0.24, 0.68, t),
      fogDensity: lerp(0.009, 0.0052, t),
      skyTopHex: lerpHex(0x09101d, 0x274766, t),
      skyHorizonHex: lerpHex(0x293244, 0xd99b6c, t < 0.6 ? t / 0.6 : 1 - (t - 0.6) * 0.6),
      fogHex: lerpHex(0x111a26, 0x7c878f, t),
      sunColorHex: lerpHex(0xff8e53, 0xffeacc, t),
      starVisibility: 1 - t,
    };
  }

  // Pitch tense moonlit survival night (20.1 .. 5.5)
  return {
    sunElevation,
    sunAzimuth,
    sunIntensity: 0.0,
    moonIntensity: 0.46,
    ambientIntensity: 0.21,
    fogDensity: 0.0096,
    skyTopHex: 0x050912,
    skyHorizonHex: 0x0e1826,
    fogHex: 0x0a121c,
    sunColorHex: 0x8fb2d9,
    starVisibility: 1.0,
  };
}
