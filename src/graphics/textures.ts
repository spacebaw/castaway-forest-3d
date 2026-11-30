import * as THREE from 'three';
import { createRng } from '../math/prng';

export interface ProceduralTextureSet {
  bark: THREE.CanvasTexture;
  woodEnd: THREE.CanvasTexture;
  fuselageMetal: THREE.CanvasTexture;
  tacticalSteel: THREE.CanvasTexture;
  gloveFabric: THREE.CanvasTexture;
  softParticle: THREE.CanvasTexture;
  terrainDetail: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

export function createProceduralTextures(): ProceduralTextureSet {
  const rng = createRng(9001);

  // 1. Gritty Pine Bark Texture
  const [barkC, barkCtx] = makeCanvas(256, 256);
  barkCtx.fillStyle = '#36291f';
  barkCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const x = rng() * 256;
    const y = rng() * 256;
    const w = 2 + rng() * 6;
    const h = 18 + rng() * 55;
    barkCtx.fillStyle = rng() < 0.45 ? '#231a13' : rng() < 0.75 ? '#48382b' : '#2d3325';
    barkCtx.fillRect(x, y, w, h);
  }
  const bark = new THREE.CanvasTexture(barkC);
  bark.wrapS = bark.wrapT = THREE.RepeatWrapping;
  bark.colorSpace = THREE.SRGBColorSpace;

  // 2. Cut Timber End-Grain Rings
  const [endC, endCtx] = makeCanvas(128, 128);
  endCtx.fillStyle = '#b99362';
  endCtx.fillRect(0, 0, 128, 128);
  for (let r = 60; r > 4; r -= 5) {
    endCtx.strokeStyle = r % 10 === 0 ? '#8c683d' : '#caa675';
    endCtx.lineWidth = 2.2;
    endCtx.beginPath();
    endCtx.arc(64, 64, r + (rng() - 0.5) * 2, 0, Math.PI * 2);
    endCtx.stroke();
  }
  const woodEnd = new THREE.CanvasTexture(endC);
  woodEnd.colorSpace = THREE.SRGBColorSpace;

  // 3. Scorched & Riveted Aircraft Fuselage Aluminum
  const [fuseC, fuseCtx] = makeCanvas(512, 256);
  fuseCtx.fillStyle = '#bfc6cc';
  fuseCtx.fillRect(0, 0, 512, 256);
  // Navy & crimson executive chartercheatline stripe
  fuseCtx.fillStyle = '#182b44';
  fuseCtx.fillRect(0, 108, 512, 24);
  fuseCtx.fillStyle = '#9e2a22';
  fuseCtx.fillRect(0, 134, 512, 10);
  // Panel seams & rivets
  fuseCtx.strokeStyle = 'rgba(30,35,40,0.45)';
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
    grad.addColorStop(0, 'rgba(18,16,15,0.62)');
    grad.addColorStop(1, 'rgba(18,16,15,0)');
    fuseCtx.fillStyle = grad;
    fuseCtx.fillRect(sx - rad, sy - rad, rad * 2, rad * 2);
  }
  const fuselageMetal = new THREE.CanvasTexture(fuseC);
  fuselageMetal.wrapS = fuselageMetal.wrapT = THREE.RepeatWrapping;
  fuselageMetal.colorSpace = THREE.SRGBColorSpace;

  // 4. Brushed Dark Tactical Steel
  const [steelC, steelCtx] = makeCanvas(256, 256);
  steelCtx.fillStyle = '#25292e';
  steelCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 500; i++) {
    const y = rng() * 256;
    steelCtx.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.12)';
    steelCtx.fillRect(0, y, 256, 1 + rng() * 1.5);
  }
  const tacticalSteel = new THREE.CanvasTexture(steelC);
  tacticalSteel.wrapS = tacticalSteel.wrapT = THREE.RepeatWrapping;
  tacticalSteel.colorSpace = THREE.SRGBColorSpace;

  // 5. Ripstop Tactical Sleeve / Knuckle Glove Weave
  const [gloveC, gloveCtx] = makeCanvas(128, 128);
  gloveCtx.fillStyle = '#262a24';
  gloveCtx.fillRect(0, 0, 128, 128);
  gloveCtx.strokeStyle = 'rgba(0,0,0,0.28)';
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

  // 6. Soft Radial Smoke / Fire / Glow Sprite
  const [partC, partCtx] = makeCanvas(128, 128);
  const pGrad = partCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  pGrad.addColorStop(0, 'rgba(255,255,255,1)');
  pGrad.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  pGrad.addColorStop(1, 'rgba(255,255,255,0)');
  partCtx.fillStyle = pGrad;
  partCtx.fillRect(0, 0, 128, 128);
  const softParticle = new THREE.CanvasTexture(partC);

  // 7. Micro-grit Terrain Detail Map (Pine needles, pebbles, sand grain)
  const [terrC, terrCtx] = makeCanvas(256, 256);
  terrCtx.fillStyle = '#bcbcbc';
  terrCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const x = rng() * 256;
    const y = rng() * 256;
    const shade = Math.floor(145 + rng() * 85);
    terrCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    terrCtx.fillRect(x, y, 2 + rng() * 3, 2 + rng() * 3);
  }
  const terrainDetail = new THREE.CanvasTexture(terrC);
  terrainDetail.wrapS = terrainDetail.wrapT = THREE.RepeatWrapping;
  terrainDetail.repeat.set(48, 48);
  terrainDetail.colorSpace = THREE.SRGBColorSpace;

  return {
    bark,
    woodEnd,
    fuselageMetal,
    tacticalSteel,
    gloveFabric,
    softParticle,
    terrainDetail,
  };
}
