import * as THREE from 'three';
import { clamp, createRng } from '../math/prng';

export interface ProceduralTextureSet {
  bark: THREE.Texture;
  barkNormal: THREE.DataTexture;
  barkRoughness: THREE.DataTexture;
  woodEnd: THREE.Texture;
  woodEndNormal: THREE.DataTexture;
  rock: THREE.DataTexture;
  rockNormal: THREE.DataTexture;
  rockRoughness: THREE.DataTexture;
  sandNormal: THREE.DataTexture;
  pineBough: THREE.DataTexture;
  palmFrond: THREE.DataTexture;
  fernFrond: THREE.DataTexture;
  grassTuft: THREE.DataTexture;
  fuselageMetal: THREE.Texture;
  metalNormal: THREE.DataTexture;
  tacticalSteel: THREE.Texture;
  gloveFabric: THREE.Texture;
  gloveNormal: THREE.DataTexture;
  hideFur: THREE.DataTexture;
  zombieSkin: THREE.DataTexture;
  zombieSkinNormal: THREE.DataTexture;
  tatteredCloth: THREE.DataTexture;
  fishScales: THREE.DataTexture;
  softParticle: THREE.Texture;
  terrainDetail: THREE.Texture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

/**
 * Tileable value noise on power-of-two grid [0..size-1]
 */
function createTileableNoiseGrid(size: number, seed: number): Float32Array {
  const rng = createRng(seed);
  const g = new Float32Array(size * size);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return g;
}

function sampleTileableBilinear(grid: Float32Array, size: number, u: number, v: number): number {
  const mask = size - 1;
  const fx = ((u % 1) + 1) % 1 * size;
  const fy = ((v % 1) + 1) % 1 * size;
  const x0 = Math.floor(fx) & mask;
  const y0 = Math.floor(fy) & mask;
  const x1 = (x0 + 1) & mask;
  const y1 = (y0 + 1) & mask;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const v00 = grid[y0 * size + x0];
  const v10 = grid[y0 * size + x1];
  const v01 = grid[y1 * size + x0];
  const v11 = grid[y1 * size + x1];
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

function heightToNormalTexture(
  height: Float32Array,
  w: number,
  h: number,
  strength: number,
  repeat = true
): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  const maskX = w - 1;
  const maskY = h - 1;

  for (let y = 0; y < h; y++) {
    const ym = (y - 1) & maskY;
    const yp = (y + 1) & maskY;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1) & maskX;
      const xp = (x + 1) & maskX;

      const hL = height[y * w + xm];
      const hR = height[y * w + xp];
      const hD = height[ym * w + x];
      const hU = height[yp * w + x];

      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);

      const idx = (y * w + x) * 4;
      data[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  }
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function scalarToRoughnessTexture(
  rough: Float32Array,
  w: number,
  h: number,
  repeat = true
): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.round(clamp(rough[i], 0.04, 1.0) * 255);
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  }
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function makeSrgbDataTexture(
  data: Uint8Array,
  w: number,
  h: number,
  repeat = false
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = true;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function drawAlphaSegment(
  buf: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  r: number,
  g: number,
  b: number
): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 1));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + radius + 1));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 1));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + radius + 1));

  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = Math.max(0.0001, vx * vx + vy * vy);

  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const t = clamp(((px - x0) * vx + (py - y0) * vy) / lenSq, 0, 1);
      const cx = x0 + vx * t;
      const cy = y0 + vy * t;
      const d = Math.hypot(px - cx, py - cy);
      const effR = radius * (1 - t * 0.42);
      if (d <= effR + 0.65) {
        const cov = clamp(1 - Math.max(0, d - effR * 0.55) / (effR * 0.45 + 0.65), 0, 1);
        const idx = (py * w + px) * 4;
        const prevA = buf[idx + 3] / 255;
        const outA = Math.max(prevA, cov);
        const shade = 0.78 + t * 0.28;
        buf[idx] = Math.round(clamp(r * shade, 0, 255));
        buf[idx + 1] = Math.round(clamp(g * shade, 0, 255));
        buf[idx + 2] = Math.round(clamp(b * shade, 0, 255));
        buf[idx + 3] = Math.round(outA * 255);
      }
    }
  }
}

function buildPineBoughTexture(seed: number): THREE.DataTexture {
  const w = 256;
  const h = 256;
  const data = new Uint8Array(w * h * 4);
  const rng = createRng(seed);

  // Woody central branch & forked lateral sub-twigs radiating from (128, 248) toward tip (128, 18)
  drawAlphaSegment(data, w, h, 128, 250, 128, 28, 3.6, 72, 50, 34);

  const subBranches: Array<[number, number, number, number]> = [];
  for (let tier = 0; tier < 9; tier++) {
    const frac = tier / 8;
    const sy = 232 - frac * 188;
    const span = (108 - frac * 76);
    for (const side of [-1, 1]) {
      const ex = 128 + side * span * (0.82 + rng() * 0.25);
      const ey = sy - 18 - rng() * 16;
      drawAlphaSegment(data, w, h, 128, sy, ex, ey, 2.2 - frac * 0.9, 66, 48, 32);
      subBranches.push([128, sy, ex, ey]);
    }
  }
  subBranches.push([128, 65, 128, 14]);

  // Hundreds of layered dark Sitka/Douglas pine needles along every twig
  for (const [bx0, by0, bx1, by1] of subBranches) {
    const dx = bx1 - bx0;
    const dy = by1 - by0;
    const bLen = Math.hypot(dx, dy);
    const steps = Math.max(10, Math.floor(bLen * 0.55));
    const dirAng = Math.atan2(dy, dx);

    for (let s = 0; s <= steps; s++) {
      const k = s / steps;
      const ox = bx0 + dx * k;
      const oy = by0 + dy * k;
      for (const sgn of [-1, 1]) {
        const nAng = dirAng + sgn * (0.52 + rng() * 0.35);
        const nLen = (15 + rng() * 13) * (1 - k * 0.32);
        const nx = ox + Math.cos(nAng) * nLen;
        const ny = oy + Math.sin(nAng) * nLen;
        const tint = rng();
        const nr = tint < 0.35 ? 24 : tint < 0.75 ? 35 : 46;
        const ng = tint < 0.35 ? 48 : tint < 0.75 ? 64 : 78;
        const nb = tint < 0.35 ? 32 : tint < 0.75 ? 38 : 44;
        drawAlphaSegment(data, w, h, ox, oy, nx, ny, 1.45, nr, ng, nb);
      }
    }
  }

  return makeSrgbDataTexture(data, w, h, false);
}

function buildPalmFrondTexture(seed: number): THREE.DataTexture {
  const w = 256;
  const h = 256;
  const data = new Uint8Array(w * h * 4);
  const rng = createRng(seed);

  // Central palm rachis from base (128, 250) to tip (128, 8)
  drawAlphaSegment(data, w, h, 128, 252, 128, 10, 3.2, 86, 94, 46);

  // 34 paired tapering pinnate leaflets
  for (let i = 0; i < 34; i++) {
    const frac = i / 33;
    const sy = 240 - frac * 222;
    const envelope = Math.sin(Math.pow(frac, 0.72) * Math.PI);
    const leafLen = 18 + envelope * 94;

    for (const side of [-1, 1]) {
      const droop = -0.32 + frac * 0.65 + (rng() - 0.5) * 0.1;
      const ang = (side > 0 ? 0 : Math.PI) + side * droop;
      const mx = 128 + Math.cos(ang) * leafLen * 0.55;
      const my = sy + Math.sin(ang) * leafLen * 0.35 - 6;
      const ex = 128 + Math.cos(ang) * leafLen;
      const ey = sy + Math.sin(ang) * leafLen * 0.75 + 8 * envelope;

      const dryTip = rng() < 0.14;
      const r = dryTip ? 104 : 44 + Math.floor(rng() * 20);
      const g = dryTip ? 92 : 76 + Math.floor(rng() * 24);
      const b = dryTip ? 48 : 34 + Math.floor(rng() * 14);
      drawAlphaSegment(data, w, h, 128, sy, mx, my, 2.3, r, g, b);
      drawAlphaSegment(data, w, h, mx, my, ex, ey, 1.5, r + 10, g + 8, b + 4);
    }
  }

  return makeSrgbDataTexture(data, w, h, false);
}

function buildFernFrondTexture(seed: number): THREE.DataTexture {
  const w = 128;
  const h = 256;
  const data = new Uint8Array(w * h * 4);
  const rng = createRng(seed);

  // Sword-fern dark rachis stem from base (64, 252) to apex (64, 12)
  drawAlphaSegment(data, w, h, 64, 252, 64, 12, 2.0, 42, 58, 28);

  for (let i = 0; i < 26; i++) {
    const frac = i / 25;
    const sy = 238 - frac * 218;
    const env = Math.sin(Math.pow(frac, 0.65) * Math.PI * 0.96);
    const pLen = 8 + env * 46;
    for (const side of [-1, 1]) {
      const ex = 64 + side * pLen;
      const ey = sy - 5 - frac * 6 + (rng() - 0.5) * 3;
      const r = 34 + Math.floor(frac * 18 + rng() * 10);
      const g = 66 + Math.floor(frac * 26 + rng() * 14);
      const b = 28 + Math.floor(rng() * 10);
      drawAlphaSegment(data, w, h, 64, sy, ex, ey, 2.6 * (1 - frac * 0.45), r, g, b);
    }
  }

  return makeSrgbDataTexture(data, w, h, false);
}

function buildGrassTuftTexture(seed: number): THREE.DataTexture {
  const w = 128;
  const h = 128;
  const data = new Uint8Array(w * h * 4);
  const rng = createRng(seed);

  for (let i = 0; i < 22; i++) {
    const bx = 20 + (i / 21) * 88 + (rng() - 0.5) * 5;
    const lean = (bx - 64) * 0.52 + (rng() - 0.5) * 26;
    const topY = 10 + rng() * 44;
    const midX = bx + lean * 0.42;
    const midY = (126 + topY) * 0.52;
    const tipX = bx + lean;
    const dry = rng() < 0.25;
    const r = dry ? 112 : 46 + Math.floor(rng() * 22);
    const g = dry ? 104 : 74 + Math.floor(rng() * 24);
    const b = dry ? 58 : 36 + Math.floor(rng() * 12);
    drawAlphaSegment(data, w, h, bx, 126, midX, midY, 2.2, Math.floor(r * 0.68), Math.floor(g * 0.68), Math.floor(b * 0.68));
    drawAlphaSegment(data, w, h, midX, midY, tipX, topY, 1.4, r, g, b);
  }

  return makeSrgbDataTexture(data, w, h, false);
}

export function createProceduralTextures(): ProceduralTextureSet {
  const rng = createRng(9001);
  const nGrid16 = createTileableNoiseGrid(16, 101);
  const nGrid64 = createTileableNoiseGrid(64, 307);

  // --------------------------------------------------------------------------
  // 1. Furrowed Conifer Bark Albedo + Normal + Roughness (256x256 tileable)
  // --------------------------------------------------------------------------
  const barkSize = 256;
  const barkHeight = new Float32Array(barkSize * barkSize);
  const barkRough = new Float32Array(barkSize * barkSize);
  const barkRgba = new Uint8Array(barkSize * barkSize * 4);

  for (let y = 0; y < barkSize; y++) {
    const v = y / barkSize;
    for (let x = 0; x < barkSize; x++) {
      const u = x / barkSize;
      // Deep vertical bark furrows warped horizontally
      const warp = sampleTileableBilinear(nGrid16, 16, u * 2, v * 2) * 0.14;
      const ridge = Math.abs(Math.sin((u + warp) * Math.PI * 14));
      const plate = Math.pow(ridge, 0.58);
      const micro = sampleTileableBilinear(nGrid64, 64, u * 4, v * 8);
      const crack = sampleTileableBilinear(nGrid64, 64, u * 8, v * 2);

      const hVal = clamp(plate * 0.72 + micro * 0.22 - (crack < 0.24 ? 0.25 : 0), 0, 1);
      const idx = y * barkSize + x;
      barkHeight[idx] = hVal;
      barkRough[idx] = clamp(0.96 - hVal * 0.22, 0.68, 0.98);

      // Rich reddish-umbrage bark plates + dark crevice AO + occasional lichen fleck
      const lichen = micro > 0.84 && crack > 0.66;
      const pIdx = idx * 4;
      if (lichen) {
        barkRgba[pIdx] = 66;
        barkRgba[pIdx + 1] = 82;
        barkRgba[pIdx + 2] = 56;
      } else {
        barkRgba[pIdx] = Math.round(24 + hVal * 58 + micro * 12);
        barkRgba[pIdx + 1] = Math.round(18 + hVal * 42 + micro * 9);
        barkRgba[pIdx + 2] = Math.round(14 + hVal * 29 + micro * 6);
      }
      barkRgba[pIdx + 3] = 255;
    }
  }
  const bark = makeSrgbDataTexture(barkRgba, barkSize, barkSize, true);
  const barkNormal = heightToNormalTexture(barkHeight, barkSize, barkSize, 3.8, true);
  const barkRoughness = scalarToRoughnessTexture(barkRough, barkSize, barkSize, true);

  // --------------------------------------------------------------------------
  // 2. Cut Timber End-Grain Albedo + Normal Map (128x128)
  // --------------------------------------------------------------------------
  const endSize = 128;
  const endHeight = new Float32Array(endSize * endSize);
  const endRgba = new Uint8Array(endSize * endSize * 4);
  for (let y = 0; y < endSize; y++) {
    for (let x = 0; x < endSize; x++) {
      const dx = (x - 64) / 64;
      const dy = (y - 64) / 64;
      const rad = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const wobble = sampleTileableBilinear(nGrid16, 16, dx * 0.5 + 0.5, dy * 0.5 + 0.5) * 0.06;
      const ringWave = Math.sin((rad + wobble) * 52) * 0.5 + 0.5;
      const radialCheck = Math.abs(Math.sin(ang * 3 + 0.7)) > 0.992 && rad > 0.12 && rad < 0.82 ? -0.45 : 0;
      const sawKerf = Math.sin(x * 0.45 + y * 0.12) * 0.08;
      const hVal = clamp(0.55 + ringWave * 0.25 + radialCheck + sawKerf, 0, 1);
      const idx = y * endSize + x;
      endHeight[idx] = hVal;

      // Darker amber heartwood inside rad < 0.52, pale sapwood outside
      const sap = clamp((rad - 0.46) / 0.22, 0, 1);
      const baseR = 152 + sap * 46 - (1 - ringWave) * 28 + radialCheck * 95;
      const baseG = 112 + sap * 42 - (1 - ringWave) * 24 + radialCheck * 75;
      const baseB = 68 + sap * 32 - (1 - ringWave) * 18 + radialCheck * 50;
      const pIdx = idx * 4;
      endRgba[pIdx] = Math.round(clamp(baseR, 28, 225));
      endRgba[pIdx + 1] = Math.round(clamp(baseG, 20, 195));
      endRgba[pIdx + 2] = Math.round(clamp(baseB, 14, 145));
      endRgba[pIdx + 3] = 255;
    }
  }
  const woodEnd = makeSrgbDataTexture(endRgba, endSize, endSize, false);
  const woodEndNormal = heightToNormalTexture(endHeight, endSize, endSize, 2.6, false);

  // --------------------------------------------------------------------------
  // 3. Stratified Coastal Granite / Basalt Albedo + Normal + Roughness (256x256)
  // --------------------------------------------------------------------------
  const rockSize = 256;
  const rockHeight = new Float32Array(rockSize * rockSize);
  const rockRough = new Float32Array(rockSize * rockSize);
  const rockRgba = new Uint8Array(rockSize * rockSize * 4);
  for (let y = 0; y < rockSize; y++) {
    const v = y / rockSize;
    for (let x = 0; x < rockSize; x++) {
      const u = x / rockSize;
      const n1 = sampleTileableBilinear(nGrid16, 16, u * 2, v * 2);
      const n2 = sampleTileableBilinear(nGrid64, 64, u * 3, v * 3);
      const n3 = sampleTileableBilinear(nGrid64, 64, u * 9, v * 9);
      // Stratified horizontal rock ledges + angular fracture crevices
      const strata = Math.sin((v * 7.0 + n1 * 0.55) * Math.PI * 2) * 0.5 + 0.5;
      const fracture = 1.0 - Math.abs(n2 * 2.0 - 1.0);
      const hVal = clamp(strata * 0.42 + Math.pow(fracture, 1.5) * 0.44 + n3 * 0.22, 0, 1);

      const idx = y * rockSize + x;
      rockHeight[idx] = hVal;
      rockRough[idx] = clamp(0.95 - hVal * 0.34, 0.52, 0.97);

      const shade = 52 + hVal * 72 + (n3 - 0.5) * 24;
      const pIdx = idx * 4;
      rockRgba[pIdx] = Math.round(clamp(shade * 0.97, 22, 168));
      rockRgba[pIdx + 1] = Math.round(clamp(shade * 1.0, 24, 172));
      rockRgba[pIdx + 2] = Math.round(clamp(shade * 1.04, 28, 180));
      rockRgba[pIdx + 3] = 255;
    }
  }
  const rock = makeSrgbDataTexture(rockRgba, rockSize, rockSize, true);
  const rockNormal = heightToNormalTexture(rockHeight, rockSize, rockSize, 4.4, true);
  const rockRoughness = scalarToRoughnessTexture(rockRough, rockSize, rockSize, true);

  // --------------------------------------------------------------------------
  // 4. Wave-Rippled Tidal Sand Micro-Normal Map (256x256 tileable)
  // --------------------------------------------------------------------------
  const sandSize = 256;
  const sandHeight = new Float32Array(sandSize * sandSize);
  for (let y = 0; y < sandSize; y++) {
    const v = y / sandSize;
    for (let x = 0; x < sandSize; x++) {
      const u = x / sandSize;
      const warp = sampleTileableBilinear(nGrid16, 16, u * 2, v * 2) * 0.22;
      const ripples = Math.sin((v * 12 + warp) * Math.PI * 2) * 0.5 + 0.5;
      const grain = sampleTileableBilinear(nGrid64, 64, u * 12, v * 12);
      sandHeight[y * sandSize + x] = ripples * 0.62 + grain * 0.38;
    }
  }
  const sandNormal = heightToNormalTexture(sandHeight, sandSize, sandSize, 2.1, true);

  // --------------------------------------------------------------------------
  // 5. Alpha-Cutout Foliage Atlases (Pine Boughs, Palm Fronds, Ferns, Grass)
  // --------------------------------------------------------------------------
  const pineBough = buildPineBoughTexture(4401);
  const palmFrond = buildPalmFrondTexture(5503);
  const fernFrond = buildFernFrondTexture(6607);
  const grassTuft = buildGrassTuftTexture(7717);

  // --------------------------------------------------------------------------
  // 6. Scorched & Riveted Aircraft Fuselage Aluminum + Rivet/Steel Normal Map
  // --------------------------------------------------------------------------
  const [fuseC, fuseCtx] = makeCanvas(512, 256);
  fuseCtx.fillStyle = '#c4cbd2';
  fuseCtx.fillRect(0, 0, 512, 256);
  // Navy & crimson executive charter cheatline stripe
  fuseCtx.fillStyle = '#162840';
  fuseCtx.fillRect(0, 106, 512, 26);
  fuseCtx.fillStyle = '#a32820';
  fuseCtx.fillRect(0, 134, 512, 9);
  // Cabin windows row above cheatline
  fuseCtx.fillStyle = '#0e1620';
  for (let wx = 22; wx < 500; wx += 44) {
    fuseCtx.fillRect(wx, 68, 20, 26);
  }
  // Panel seams & rivets
  fuseCtx.strokeStyle = 'rgba(25,30,36,0.52)';
  fuseCtx.lineWidth = 1.5;
  for (let x = 0; x < 512; x += 64) {
    fuseCtx.beginPath();
    fuseCtx.moveTo(x, 0);
    fuseCtx.lineTo(x, 256);
    fuseCtx.stroke();
  }
  // Soot & scorch streaks
  for (let i = 0; i < 95; i++) {
    const sx = rng() * 512;
    const sy = rng() * 256;
    const rad = 12 + rng() * 38;
    const grad = fuseCtx.createRadialGradient(sx, sy, 2, sx, sy, rad);
    grad.addColorStop(0, 'rgba(16,14,13,0.65)');
    grad.addColorStop(1, 'rgba(16,14,13,0)');
    fuseCtx.fillStyle = grad;
    fuseCtx.fillRect(sx - rad, sy - rad, rad * 2, rad * 2);
  }
  const fuselageMetal = new THREE.CanvasTexture(fuseC);
  fuselageMetal.wrapS = fuselageMetal.wrapT = THREE.RepeatWrapping;
  fuselageMetal.colorSpace = THREE.SRGBColorSpace;

  const metalSize = 128;
  const metalHeight = new Float32Array(metalSize * metalSize);
  for (let y = 0; y < metalSize; y++) {
    const brush = sampleTileableBilinear(nGrid64, 64, 0.2, (y / metalSize) * 16) * 0.28;
    for (let x = 0; x < metalSize; x++) {
      const seam = x % 32 === 0 || y % 64 === 0 ? -0.55 : 0;
      const rivet =
        (x % 32 === 3 || x % 32 === 29) && y % 8 === 4 ? 0.55 : 0;
      metalHeight[y * metalSize + x] = 0.5 + brush + seam + rivet;
    }
  }
  const metalNormal = heightToNormalTexture(metalHeight, metalSize, metalSize, 2.2, true);

  // --------------------------------------------------------------------------
  // 7. Brushed Dark Tactical Steel & Ripstop Knuckle Glove + Normal
  // --------------------------------------------------------------------------
  const [steelC, steelCtx] = makeCanvas(256, 256);
  steelCtx.fillStyle = '#262b31';
  steelCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 520; i++) {
    const y = rng() * 256;
    steelCtx.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.14)';
    steelCtx.fillRect(0, y, 256, 1 + rng() * 1.5);
  }
  const tacticalSteel = new THREE.CanvasTexture(steelC);
  tacticalSteel.wrapS = tacticalSteel.wrapT = THREE.RepeatWrapping;
  tacticalSteel.colorSpace = THREE.SRGBColorSpace;

  const [gloveC, gloveCtx] = makeCanvas(128, 128);
  gloveCtx.fillStyle = '#252923';
  gloveCtx.fillRect(0, 0, 128, 128);
  gloveCtx.strokeStyle = 'rgba(0,0,0,0.32)';
  gloveCtx.lineWidth = 1;
  for (let i = 0; i < 128; i += 6) {
    gloveCtx.beginPath();
    gloveCtx.moveTo(i, 0);
    gloveCtx.lineTo(i, 128);
    gloveCtx.moveTo(0, i);
    gloveCtx.lineTo(128, i);
    gloveCtx.stroke();
  }
  const gloveFabric = new THREE.CanvasTexture(gloveC);
  gloveFabric.wrapS = gloveFabric.wrapT = THREE.RepeatWrapping;
  gloveFabric.colorSpace = THREE.SRGBColorSpace;

  const gloveHeight = new Float32Array(64 * 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      gloveHeight[y * 64 + x] = ((x % 4 === 0) || (y % 4 === 0)) ? 0.35 : 0.72;
    }
  }
  const gloveNormal = heightToNormalTexture(gloveHeight, 64, 64, 1.8, true);

  // --------------------------------------------------------------------------
  // 8. Organic Fur / Mottled Hide & Iridescent Salmon Scales
  // --------------------------------------------------------------------------
  const furSize = 128;
  const furRgba = new Uint8Array(furSize * furSize * 4);
  for (let y = 0; y < furSize; y++) {
    for (let x = 0; x < furSize; x++) {
      const streak = sampleTileableBilinear(nGrid64, 64, (x / furSize) * 4, (y / furSize) * 14);
      const blotch = sampleTileableBilinear(nGrid16, 16, (x / furSize) * 2, (y / furSize) * 2);
      const val = Math.round(clamp(138 + (streak - 0.5) * 68 + (blotch - 0.5) * 48, 55, 235));
      const idx = (y * furSize + x) * 4;
      furRgba[idx] = val;
      furRgba[idx + 1] = Math.round(val * 0.96);
      furRgba[idx + 2] = Math.round(val * 0.91);
      furRgba[idx + 3] = 255;
    }
  }
  const hideFur = makeSrgbDataTexture(furRgba, furSize, furSize, true);

  // Necrotic Decaying Human Zombie Skin + Vein/Lesion Normal Map + Shredded Dirty Clothing
  const zSize = 256;
  const zRgba = new Uint8Array(zSize * zSize * 4);
  const zHeight = new Float32Array(zSize * zSize);
  for (let y = 0; y < zSize; y++) {
    const v = y / zSize;
    for (let x = 0; x < zSize; x++) {
      const u = x / zSize;
      const livor = sampleTileableBilinear(nGrid16, 16, u * 2, v * 2);
      const mottle = sampleTileableBilinear(nGrid64, 64, u * 5, v * 5);
      const fine = sampleTileableBilinear(nGrid64, 64, u * 13, v * 13);

      // Branching dark necrotic veins (ridge crease in noise)
      const veinField = Math.abs(sampleTileableBilinear(nGrid64, 64, u * 4 + livor * 0.25, v * 6) - 0.5);
      const veinMask = clamp(1.0 - veinField * 18.0, 0, 1);

      // Sunken sores / necrotic lesions
      const soreMask = mottle < 0.19 && fine < 0.42 ? clamp((0.2 - mottle) * 8.0, 0, 1) : 0;

      const idx = y * zSize + x;
      zHeight[idx] = clamp(0.58 + (fine - 0.5) * 0.28 - veinMask * 0.24 - soreMask * 0.42, 0, 1);

      // Pallid grey-green corpse skin + purple livor mortis bruising + dark veins & crimson-brown sores
      let r = 108 + (livor - 0.5) * 34 + (mottle - 0.5) * 26;
      let g = 116 + (mottle - 0.5) * 30 - (livor > 0.6 ? 16 : 0);
      let b = 100 + (livor - 0.5) * 42;

      // Dark bluish-purple necrotic veins
      r = r * (1 - veinMask * 0.55) + 34 * veinMask * 0.55;
      g = g * (1 - veinMask * 0.68) + 24 * veinMask * 0.68;
      b = b * (1 - veinMask * 0.45) + 48 * veinMask * 0.45;

      // Raw dark-crimson necrotic lesions
      if (soreMask > 0) {
        r = r * (1 - soreMask * 0.78) + 88 * soreMask * 0.78;
        g = g * (1 - soreMask * 0.85) + 20 * soreMask * 0.85;
        b = b * (1 - soreMask * 0.85) + 18 * soreMask * 0.85;
      }

      const pIdx = idx * 4;
      zRgba[pIdx] = Math.round(clamp(r, 18, 185));
      zRgba[pIdx + 1] = Math.round(clamp(g, 16, 190));
      zRgba[pIdx + 2] = Math.round(clamp(b, 16, 178));
      zRgba[pIdx + 3] = 255;
    }
  }
  const zombieSkin = makeSrgbDataTexture(zRgba, zSize, zSize, true);
  const zombieSkinNormal = heightToNormalTexture(zHeight, zSize, zSize, 3.4, true);

  const clothSize = 128;
  const clothRgba = new Uint8Array(clothSize * clothSize * 4);
  for (let y = 0; y < clothSize; y++) {
    for (let x = 0; x < clothSize; x++) {
      const u = x / clothSize;
      const v = y / clothSize;
      const grime = sampleTileableBilinear(nGrid16, 16, u * 3, v * 3);
      const stain = sampleTileableBilinear(nGrid64, 64, u * 6, v * 6);
      const weave = ((x + y) % 3 === 0) ? -10 : 6;
      const driedBlood = stain < 0.24 && grime > 0.42;
      const pIdx = (y * clothSize + x) * 4;
      if (driedBlood) {
        clothRgba[pIdx] = Math.round(clamp(74 + weave, 25, 120));
        clothRgba[pIdx + 1] = Math.round(clamp(24 + weave * 0.4, 10, 60));
        clothRgba[pIdx + 2] = Math.round(clamp(22 + weave * 0.4, 10, 60));
      } else {
        const base = 92 + (grime - 0.5) * 48 + weave;
        clothRgba[pIdx] = Math.round(clamp(base * 0.94, 28, 155));
        clothRgba[pIdx + 1] = Math.round(clamp(base * 0.98, 30, 160));
        clothRgba[pIdx + 2] = Math.round(clamp(base * 1.02, 32, 168));
      }
      clothRgba[pIdx + 3] = 255;
    }
  }
  const tatteredCloth = makeSrgbDataTexture(clothRgba, clothSize, clothSize, true);

  const fishSize = 128;
  const fishRgba = new Uint8Array(fishSize * fishSize * 4);
  for (let y = 0; y < fishSize; y++) {
    const dorsal = y / fishSize; // 0 = dark olive-teal back, 1 = silver belly
    for (let x = 0; x < fishSize; x++) {
      const scaleGrid = Math.abs(Math.sin(x * 0.65 + (y % 4) * 0.8) * Math.cos(y * 0.65));
      const spot = dorsal < 0.48 && ((x * 17 + y * 31) % 29 === 0) ? -45 : 0;
      const r = clamp(44 + dorsal * 168 + scaleGrid * 22 + spot, 20, 240);
      const g = clamp(78 + dorsal * 142 + scaleGrid * 24 + spot, 35, 245);
      const b = clamp(88 + dorsal * 136 + scaleGrid * 26 + spot, 40, 248);
      const idx = (y * fishSize + x) * 4;
      fishRgba[idx] = Math.round(r);
      fishRgba[idx + 1] = Math.round(g);
      fishRgba[idx + 2] = Math.round(b);
      fishRgba[idx + 3] = 255;
    }
  }
  const fishScales = makeSrgbDataTexture(fishRgba, fishSize, fishSize, true);

  // --------------------------------------------------------------------------
  // 9. Soft Volumetric Smoke / Mist Sprite & Micro-Grit Terrain Detail Map
  // --------------------------------------------------------------------------
  const [partC, partCtx] = makeCanvas(128, 128);
  const pGrad = partCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  pGrad.addColorStop(0, 'rgba(255,255,255,0.95)');
  pGrad.addColorStop(0.38, 'rgba(255,255,255,0.48)');
  pGrad.addColorStop(0.75, 'rgba(255,255,255,0.14)');
  pGrad.addColorStop(1, 'rgba(255,255,255,0)');
  partCtx.fillStyle = pGrad;
  partCtx.fillRect(0, 0, 128, 128);
  const softParticle = new THREE.CanvasTexture(partC);

  const [terrC, terrCtx] = makeCanvas(256, 256);
  terrCtx.fillStyle = '#b8b6b0';
  terrCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const x = rng() * 256;
    const y = rng() * 256;
    const shade = Math.floor(132 + rng() * 98);
    const warm = Math.floor((rng() - 0.5) * 14);
    terrCtx.fillStyle = `rgb(${shade + warm},${shade},${shade - warm})`;
    terrCtx.fillRect(x, y, 1.5 + rng() * 3.2, 1.5 + rng() * 3.2);
  }
  const terrainDetail = new THREE.CanvasTexture(terrC);
  terrainDetail.wrapS = terrainDetail.wrapT = THREE.RepeatWrapping;
  terrainDetail.repeat.set(56, 56);
  terrainDetail.colorSpace = THREE.SRGBColorSpace;

  return {
    bark,
    barkNormal,
    barkRoughness,
    woodEnd,
    woodEndNormal,
    rock,
    rockNormal,
    rockRoughness,
    sandNormal,
    pineBough,
    palmFrond,
    fernFrond,
    grassTuft,
    fuselageMetal,
    metalNormal,
    tacticalSteel,
    gloveFabric,
    gloveNormal,
    hideFur,
    zombieSkin,
    zombieSkinNormal,
    tatteredCloth,
    fishScales,
    softParticle,
    terrainDetail,
  };
}
