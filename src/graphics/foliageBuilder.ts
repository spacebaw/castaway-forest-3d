import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TreeSpecies } from '../types';
import { WorldSimState } from '../sim/worldEntities';
import {
  CRASH_SITE,
  getBiome,
  getTerrainHeight,
  getTerrainSlope,
  PLAYER_CRASH_SPAWN,
} from '../world/terrain';
import { AtmosphereSample } from '../sim/dayNight';
import { clamp, createRng } from '../math/prng';
import { ProceduralTextureSet } from './textures';

export interface FoliageSystemHandle {
  group: THREE.Group;
  undergrowthTotalCount: number;
  update: (
    elapsed: number,
    atmos: AtmosphereSample | null,
    focusX: number,
    focusZ: number
  ) => void;
}

/**
 * Injects GPU vertex wind sway into a MeshStandardMaterial so instanced & dynamic foliage sways smoothly.
 */
export function applyWindSwayShader(
  material: THREE.MeshStandardMaterial,
  uTime: { value: number },
  swayAmp: number,
  heightRef: number,
  flutterAmp = 0.04,
  cacheKey = 'wind_sway'
): void {
  material.customProgramCacheKey = () => `${cacheKey}_${swayAmp}_${heightRef}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uWindTime;
        `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        float hNorm = clamp(transformed.y / ${heightRef.toFixed(2)}, 0.0, 1.4);
        float bendWeight = hNorm * hNorm;
        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = instanceMatrix[3].xyz;
        #else
          instOrigin = modelMatrix[3].xyz;
        #endif
        float phase = (instOrigin.x * 0.13 + instOrigin.z * 0.11) + uWindTime * 1.45;
        float gust = 0.72 + 0.28 * sin(uWindTime * 0.43 + instOrigin.x * 0.04);
        transformed.x += sin(phase) * ${(swayAmp).toFixed(4)} * bendWeight * gust;
        transformed.z += cos(phase * 0.84 + 0.6) * ${(swayAmp * 0.75).toFixed(4)} * bendWeight * gust;
        transformed.y += sin(phase * 2.7 + transformed.x * 2.4 + transformed.z * 2.1) * ${flutterAmp.toFixed(4)} * clamp(hNorm, 0.0, 1.0);
        `
      );
  };
}

/**
 * Builds realistic conifer trunk geometry (tapered trunk + 4 buttress root flares + dead lower branch stubs).
 */
export function buildConiferTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const main = new THREE.CylinderGeometry(0.14, 0.44, 11.4, 9, 4);
  // Subtle organic curve along height
  const pos = main.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + 5.7;
    const t = clamp(y / 11.4, 0, 1);
    const flare = t < 0.12 ? (1 - t / 0.12) * 0.18 : 0;
    pos.setX(i, pos.getX(i) * (1 + flare) + Math.sin(t * 3.1) * 0.08 * t);
    pos.setZ(i, pos.getZ(i) * (1 + flare) + Math.cos(t * 2.4) * 0.06 * t);
    pos.setY(i, y);
  }
  main.computeVertexNormals();
  parts.push(main);

  // 4 Gnarled Root Buttresses
  for (let r = 0; r < 4; r++) {
    const ang = (r / 4) * Math.PI * 2 + 0.35;
    const root = new THREE.CylinderGeometry(0.06, 0.18, 1.45, 5);
    root.translate(0, 0.62, 0);
    root.rotateZ(-0.58);
    root.rotateY(ang);
    root.translate(Math.cos(ang) * 0.22, -0.05, -Math.sin(ang) * 0.22);
    parts.push(root);
  }

  // 5 Dead Lower Snag Branch Stubs (characteristic of dense Sons-of-the-Forest conifers!)
  for (let s = 0; s < 5; s++) {
    const ang = s * 2.15 + 0.4;
    const stub = new THREE.CylinderGeometry(0.018, 0.048, 0.85, 5);
    stub.translate(0, 0.42, 0);
    stub.rotateZ(-1.28);
    stub.rotateY(ang);
    stub.translate(0, 2.1 + s * 0.58, 0);
    parts.push(stub);
  }

  return mergeGeometries(parts, false)!;
}

/**
 * Builds 6-tier layered, drooping alpha-cutout conifer needle bough crown (replaces solid cones!).
 */
export function buildConiferBoughCrownGeometry(startY = 3.2, totalH = 9.4): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tiers = 6;

  for (let t = 0; t < tiers; t++) {
    const frac = t / (tiers - 1);
    const tierY = startY + frac * totalH * 0.86;
    const boughsInTier = t < 2 ? 7 : t < 4 ? 6 : 5;
    const boughLen = (3.35 - frac * 2.05);
    const boughWidth = (2.45 - frac * 1.35);
    const droopPitch = 0.44 - frac * 0.24; // Lower boughs droop heavier under weight

    for (let b = 0; b < boughsInTier; b++) {
      const azim = (b / boughsInTier) * Math.PI * 2 + t * 0.68 + (b % 2) * 0.14;

      // 2-segment arched bough card with UV base at (0.5, 0) (trunk) -> tip at (0.5, 1)
      const card = new THREE.PlaneGeometry(boughWidth, boughLen, 2, 2);
      // PlaneGeometry has v=1 at top (+y) and v=0 at bottom (-y); our texture has base at y=250 (bottom, v=0 in canvas -> flipY=true makes canvas top v=1, canvas bottom v=0!)
      // So shifting plane by +boughLen*0.5 puts v=0 at y=0 (trunk) and v=1 at y=boughLen (tip)!
      card.translate(0, boughLen * 0.48, 0);

      // Arch & cup the bough card in 3D so it has real volume from every angle
      const p = card.attributes.position as THREE.BufferAttribute;
      for (let vi = 0; vi < p.count; vi++) {
        const lx = p.getX(vi);
        const ly = p.getY(vi);
        const outFrac = clamp(ly / boughLen, 0, 1);
        // Arch upward near trunk then droop toward tip + slight V-cup across width
        const archZ = Math.sin(outFrac * Math.PI) * 0.22 - outFrac * outFrac * 0.38;
        const cupZ = -Math.abs(lx) * 0.16;
        p.setZ(vi, archZ + cupZ);
      }
      card.computeVertexNormals();

      // Rotate outward horizontally (PI/2 - droop) then around trunk Y
      card.rotateX(Math.PI * 0.5 + droopPitch);
      card.rotateY(azim);
      card.translate(0, tierY + (b % 2) * 0.22, 0);
      parts.push(card);
    }
  }

  // Crown leader spire at very top (crossed vertical bough tips)
  for (let c = 0; c < 3; c++) {
    const leader = new THREE.PlaneGeometry(1.15, 2.1, 1, 1);
    leader.translate(0, 1.0, 0);
    leader.rotateY((c / 3) * Math.PI);
    leader.translate(0, startY + totalH * 0.82, 0);
    parts.push(leader);
  }

  return mergeGeometries(parts, false)!;
}

/**
 * Builds curved, ringed coastal palm trunk geometry.
 */
export function buildPalmTrunkGeometry(): THREE.BufferGeometry {
  const segsY = 10;
  const trunk = new THREE.CylinderGeometry(0.15, 0.32, 7.9, 8, segsY);
  const pos = trunk.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + 3.95;
    const t = clamp(y / 7.9, 0, 1);
    const ring = 1.0 + Math.sin(y * 9.5) * 0.06;
    const curveX = Math.pow(t, 1.65) * 0.92;
    const curveZ = Math.sin(t * 2.2) * 0.25;
    pos.setX(i, pos.getX(i) * ring + curveX);
    pos.setZ(i, pos.getZ(i) * ring + curveZ);
    pos.setY(i, y);
  }
  trunk.computeVertexNormals();
  return trunk;
}

/**
 * Builds 9 arching pinnate palm fronds + coconut cluster at crown top (0.92, 7.85, 0.12).
 */
export function buildPalmFrondCrownGeometry(
  crownX = 0.92,
  crownY = 7.82,
  crownZ = 0.22
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const frondCount = 9;

  for (let f = 0; f < frondCount; f++) {
    const azim = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.18;
    const lift = f < 4 ? 0.18 : -0.14;
    const len = f < 4 ? 3.15 : 3.55;

    const card = new THREE.PlaneGeometry(1.65, len, 2, 4);
    card.translate(0, len * 0.48, 0);

    const p = card.attributes.position as THREE.BufferAttribute;
    for (let vi = 0; vi < p.count; vi++) {
      const lx = p.getX(vi);
      const ly = p.getY(vi);
      const k = clamp(ly / len, 0, 1);
      // Graceful parabolic palm frond arch + leaflet V-fold
      const arch = Math.sin(k * Math.PI * 0.85) * 0.52 - k * k * 1.15;
      const vFold = -Math.abs(lx) * 0.24;
      p.setZ(vi, arch + vFold);
    }
    card.computeVertexNormals();

    card.rotateX(Math.PI * 0.5 - lift);
    card.rotateY(azim);
    card.translate(crownX, crownY, crownZ);
    parts.push(card);
  }

  return mergeGeometries(parts, false)!;
}

/**
 * Builds a 5-frond rosette Pacific NW Sword Fern geometry.
 */
function buildSwordFernGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const frondCount = 5;
  for (let i = 0; i < frondCount; i++) {
    const azim = (i / frondCount) * Math.PI * 2 + 0.3;
    const card = new THREE.PlaneGeometry(0.46, 0.98, 1, 3);
    card.translate(0, 0.49, 0);
    const p = card.attributes.position as THREE.BufferAttribute;
    for (let vi = 0; vi < p.count; vi++) {
      const k = clamp(p.getY(vi) / 0.98, 0, 1);
      p.setZ(vi, Math.sin(k * Math.PI * 0.8) * 0.14 - k * k * 0.28);
    }
    card.computeVertexNormals();
    card.rotateX(0.68 + (i % 2) * 0.14);
    card.rotateY(azim);
    parts.push(card);
  }
  return mergeGeometries(parts, false)!;
}

/**
 * Builds a 3-plane crossed wild grass tuft geometry.
 */
function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const card = new THREE.PlaneGeometry(0.68, 0.62, 1, 1);
    card.translate(0, 0.29, 0);
    card.rotateY((i / 3) * Math.PI);
    parts.push(card);
  }
  return mergeGeometries(parts, false)!;
}

/**
 * Creates a dynamic chopped/falling tree mesh matching the upgraded multi-tier foliage & splintered stump.
 */
export function createRealisticDynamicTreeMesh(
  species: TreeSpecies,
  scale: number,
  mats: {
    barkMat: THREE.Material;
    logEndMat: THREE.Material;
    pineBoughMat: THREE.Material;
    spruceBoughMat: THREE.Material;
    palmFrondMat: THREE.Material;
  },
  sharedCrownGeoms: {
    coniferUpperBoughs: THREE.BufferGeometry;
    palmUpperFronds: THREE.BufferGeometry;
  }
): { root: THREE.Group; pivot: THREE.Group; trunk: THREE.Group } {
  const root = new THREE.Group();

  // 1. Permanent Rooted Stump with jagged wood splinters & cut heartwood rings
  const stump = new THREE.Mesh(
    new THREE.CylinderGeometry(0.31 * scale, 0.45 * scale, 0.76, 9),
    [mats.barkMat, mats.logEndMat, mats.logEndMat]
  );
  stump.position.y = 0.37;
  stump.castShadow = true;
  stump.receiveShadow = true;
  root.add(stump);

  for (let sp = 0; sp < 5; sp++) {
    const ang = (sp / 5) * Math.PI * 2;
    const splinter = new THREE.Mesh(
      new THREE.ConeGeometry(0.055 * scale, 0.24 * scale, 4),
      mats.logEndMat
    );
    splinter.position.set(
      Math.cos(ang) * 0.21 * scale,
      0.82,
      Math.sin(ang) * 0.21 * scale
    );
    root.add(splinter);
  }

  // 2. Hinged Falling Upper Trunk + Realistic Layered Bough / Frond Crown
  const pivot = new THREE.Group();
  pivot.position.y = 0.74;
  const trunkGroup = new THREE.Group();

  // Bright heartwood V-notch kerf
  const notch = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28 * scale, 0.16 * scale, 0.32, 8),
    mats.logEndMat
  );
  notch.position.y = 0.16;
  trunkGroup.add(notch);

  if (species === 'palm') {
    const upper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15 * scale, 0.29 * scale, 7.1 * scale, 8),
      mats.barkMat
    );
    upper.position.y = 3.55 * scale;
    upper.castShadow = true;

    const fronds = new THREE.Mesh(sharedCrownGeoms.palmUpperFronds, mats.palmFrondMat);
    fronds.scale.setScalar(scale);
    fronds.position.y = -0.72 * scale;
    fronds.castShadow = true;
    trunkGroup.add(upper, fronds);
  } else {
    const upper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14 * scale, 0.36 * scale, 10.2 * scale, 8),
      mats.barkMat
    );
    upper.position.y = 5.1 * scale;
    upper.castShadow = true;

    const boughMat = species === 'spruce' ? mats.spruceBoughMat : mats.pineBoughMat;
    const crown = new THREE.Mesh(sharedCrownGeoms.coniferUpperBoughs, boughMat);
    crown.scale.setScalar(scale);
    crown.position.y = -0.72 * scale;
    crown.castShadow = true;
    trunkGroup.add(upper, crown);
  }

  pivot.add(trunkGroup);
  root.add(pivot);
  return { root, pivot, trunk: trunkGroup };
}

/**
 * Builds 4,700+ instanced sword ferns, wild grass tufts, mossy nurse logs, coastal driftwood,
 * plus volumetric canopy god-rays & low-lying drifting valley mist!
 */
export function buildUndergrowthAndAtmosphere(
  world: WorldSimState,
  textures: ProceduralTextureSet,
  uWindTime: { value: number }
): FoliageSystemHandle {
  const group = new THREE.Group();
  const rng = createRng(8841);

  // --------------------------------------------------------------------------
  // 1. Instanced Pacific NW Sword Ferns (1,900 instances across forest floor)
  // --------------------------------------------------------------------------
  const fernGeom = buildSwordFernGeometry();
  const fernMat = new THREE.MeshStandardMaterial({
    map: textures.fernFrond,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.02,
  });
  applyWindSwayShader(fernMat, uWindTime, 0.09, 1.0, 0.02, 'fern_wind');

  const fernPositions: Array<{ x: number; y: number; z: number; s: number; yaw: number }> = [];
  let fTries = 0;
  while (fernPositions.length < 1900 && fTries < 9000) {
    fTries++;
    const x = (rng() * 2 - 1) * 144;
    const z = (rng() * 2 - 1) * 144;
    const h = getTerrainHeight(x, z);
    if (h < 2.6 || h > 19.5) continue;
    if (getTerrainSlope(x, z) > 0.28) continue;
    if (Math.hypot(x - CRASH_SITE.x, z - CRASH_SITE.z) < 15.5) continue;
    fernPositions.push({
      x,
      y: h - 0.04,
      z,
      s: 0.72 + rng() * 0.78,
      yaw: rng() * Math.PI * 2,
    });
  }

  const fernInst = new THREE.InstancedMesh(fernGeom, fernMat, Math.max(1, fernPositions.length));
  fernInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  fernPositions.forEach((fp, idx) => {
    dummy.position.set(fp.x, fp.y, fp.z);
    dummy.rotation.set((rng() - 0.5) * 0.14, fp.yaw, (rng() - 0.5) * 0.14);
    dummy.scale.setScalar(fp.s);
    dummy.updateMatrix();
    fernInst.setMatrixAt(idx, dummy.matrix);
    tint.setHSL(0.28 + (rng() - 0.5) * 0.05, 0.42, 0.42 + rng() * 0.18);
    fernInst.setColorAt(idx, tint);
  });
  fernInst.instanceMatrix.needsUpdate = true;
  if (fernInst.instanceColor) fernInst.instanceColor.needsUpdate = true;
  group.add(fernInst);

  // --------------------------------------------------------------------------
  // 2. Instanced Wild Coastal & Clearing Grass Tufts (2,650 instances)
  // --------------------------------------------------------------------------
  const grassGeom = buildGrassTuftGeometry();
  const grassMat = new THREE.MeshStandardMaterial({
    map: textures.grassTuft,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.88,
  });
  applyWindSwayShader(grassMat, uWindTime, 0.13, 0.65, 0.025, 'grass_wind');

  const grassPositions: Array<{ x: number; y: number; z: number; s: number; yaw: number; coastal: boolean }> = [];
  let gTries = 0;
  while (grassPositions.length < 2650 && gTries < 12000) {
    gTries++;
    const x = (rng() * 2 - 1) * 150;
    const z = (rng() * 2 - 1) * 150;
    const h = getTerrainHeight(x, z);
    if (h < 1.25 || h > 17.5) continue;
    if (getTerrainSlope(x, z) > 0.25) continue;
    if (Math.hypot(x - CRASH_SITE.x, z - CRASH_SITE.z) < 12.5) continue;
    if (Math.hypot(x - PLAYER_CRASH_SPAWN.x, z - PLAYER_CRASH_SPAWN.z) < 4.5) continue;
    const biome = getBiome(x, z);
    grassPositions.push({
      x,
      y: h - 0.03,
      z,
      s: 0.68 + rng() * 0.85,
      yaw: rng() * Math.PI * 2,
      coastal: biome === 'beach' || biome === 'coastal_scrub',
    });
  }

  const grassInst = new THREE.InstancedMesh(grassGeom, grassMat, Math.max(1, grassPositions.length));
  grassInst.receiveShadow = true;
  grassPositions.forEach((gp, idx) => {
    dummy.position.set(gp.x, gp.y, gp.z);
    dummy.rotation.set(0, gp.yaw, 0);
    dummy.scale.set(gp.s, gp.s * (gp.coastal ? 1.15 : 0.92), gp.s);
    dummy.updateMatrix();
    grassInst.setMatrixAt(idx, dummy.matrix);
    if (gp.coastal) {
      tint.setHSL(0.18 + rng() * 0.06, 0.36, 0.52 + rng() * 0.16); // Sun-bleached dune sedge
    } else {
      tint.setHSL(0.26 + rng() * 0.06, 0.42, 0.38 + rng() * 0.16);
    }
    grassInst.setColorAt(idx, tint);
  });
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  group.add(grassInst);

  // --------------------------------------------------------------------------
  // 3. Fallen Mossy Nurse Logs & Bleached Shoreline Driftwood (210 instances)
  // --------------------------------------------------------------------------
  const deadfallGeom = new THREE.CylinderGeometry(0.14, 0.22, 3.6, 7, 3);
  deadfallGeom.rotateZ(Math.PI * 0.5);
  const dPos = deadfallGeom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < dPos.count; i++) {
    const lx = dPos.getX(i);
    dPos.setZ(i, dPos.getZ(i) + Math.sin(lx * 1.1) * 0.12);
  }
  deadfallGeom.computeVertexNormals();

  const deadfallMat = new THREE.MeshStandardMaterial({
    map: textures.bark,
    normalMap: textures.barkNormal,
    roughnessMap: textures.barkRoughness,
    roughness: 0.92,
  });

  const deadfallList: Array<{ x: number; y: number; z: number; s: number; yaw: number; drift: boolean }> = [];
  let dTries = 0;
  while (deadfallList.length < 210 && dTries < 2200) {
    dTries++;
    const x = (rng() * 2 - 1) * 148;
    const z = (rng() * 2 - 1) * 148;
    const h = getTerrainHeight(x, z);
    if (h < 0.35 || h > 16.5) continue;
    if (getTerrainSlope(x, z) > 0.2) continue;
    if (Math.hypot(x - CRASH_SITE.x, z - CRASH_SITE.z) < 18) continue;
    // Keep clear of standing tree centers
    let nearTree = false;
    for (let ti = 0; ti < Math.min(world.trees.length, 80); ti++) {
      if (Math.hypot(world.trees[ti].x - x, world.trees[ti].z - z) < 2.2) {
        nearTree = true;
        break;
      }
    }
    if (nearTree) continue;
    deadfallList.push({
      x,
      y: h + 0.08,
      z,
      s: 0.65 + rng() * 0.72,
      yaw: rng() * Math.PI * 2,
      drift: h < 2.6,
    });
  }

  const deadfallInst = new THREE.InstancedMesh(deadfallGeom, deadfallMat, Math.max(1, deadfallList.length));
  deadfallInst.castShadow = true;
  deadfallInst.receiveShadow = true;
  deadfallList.forEach((df, idx) => {
    dummy.position.set(df.x, df.y, df.z);
    dummy.rotation.set((rng() - 0.5) * 0.08, df.yaw, (rng() - 0.5) * 0.1);
    dummy.scale.setScalar(df.s);
    dummy.updateMatrix();
    deadfallInst.setMatrixAt(idx, dummy.matrix);
    if (df.drift) {
      tint.setRGB(0.76, 0.73, 0.67); // Salt-bleached coastal driftwood!
    } else {
      tint.setRGB(0.36, 0.45, 0.30); // Moss-covered forest nurse log!
    }
    deadfallInst.setColorAt(idx, tint);
  });
  deadfallInst.instanceMatrix.needsUpdate = true;
  if (deadfallInst.instanceColor) deadfallInst.instanceColor.needsUpdate = true;
  group.add(deadfallInst);

  // --------------------------------------------------------------------------
  // 4. Volumetric Canopy God-Ray Shafts & Low Drifting Ground Mist Billboards
  // --------------------------------------------------------------------------
  const godRayGroup = new THREE.Group();
  const rayMat = new THREE.MeshBasicMaterial({
    map: textures.softParticle,
    color: 0xffe6ba,
    transparent: true,
    opacity: 0.08,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });

  const rayAnchors: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; baseY: number }> = [];
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2 + 0.25;
    const rad = 22 + (i % 3) * 28;
    const rx = Math.cos(ang) * rad;
    const rz = Math.sin(ang) * rad + 20;
    const rh = getTerrainHeight(rx, rz);
    if (rh < 2.2) continue;
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 26), rayMat);
    beam.position.set(rx, rh + 10.5, rz);
    godRayGroup.add(beam);
    rayAnchors.push({ mesh: beam, baseX: rx, baseZ: rz, baseY: rh + 10.5 });
  }
  group.add(godRayGroup);

  const mistGroup = new THREE.Group();
  const mistMat = new THREE.MeshBasicMaterial({
    map: textures.softParticle,
    color: 0x9bb2c4,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mistPuffs: Array<{ mesh: THREE.Mesh; ox: number; oz: number; oy: number; phase: number }> = [];
  for (let i = 0; i < 28; i++) {
    const mx = (rng() * 2 - 1) * 118;
    const mz = (rng() * 2 - 1) * 118;
    const mh = getTerrainHeight(mx, mz);
    if (mh < 0.5 || mh > 14.5) continue;
    const puff = new THREE.Mesh(new THREE.PlaneGeometry(18 + rng() * 14, 5.5 + rng() * 3.0), mistMat);
    puff.position.set(mx, mh + 1.45, mz);
    mistGroup.add(puff);
    mistPuffs.push({ mesh: puff, ox: mx, oz: mz, oy: mh + 1.45, phase: rng() * Math.PI * 2 });
  }
  group.add(mistGroup);

  const undergrowthTotalCount =
    fernPositions.length + grassPositions.length + deadfallList.length;

  return {
    group,
    undergrowthTotalCount,
    update: (elapsed, atmos, focusX, focusZ) => {
      uWindTime.value = elapsed;

      if (atmos) {
        const isNight = atmos.sunIntensity <= 0.05;
        // God-rays strongest in golden afternoon, blood dusk & dawn; subtle pale moonbeams at night
        const elev = isNight ? 0.52 : Math.max(0.12, atmos.sunElevation);
        const azim = isNight ? atmos.sunAzimuth + Math.PI : atmos.sunAzimuth;
        rayMat.color.setHex(atmos.sunColorHex);
        rayMat.opacity = isNight ? 0.032 : clamp(0.055 + (1 - Math.abs(elev - 0.35)) * 0.055, 0.03, 0.11);

        for (const r of rayAnchors) {
          r.mesh.rotation.y = Math.atan2(focusX - r.baseX, focusZ - r.baseZ);
          r.mesh.rotation.z = Math.sin(azim) * 0.35;
        }

        // Low ground mist thickens at dusk, night, and cold dawn
        mistMat.color.setHex(atmos.fogHex);
        mistMat.opacity = isNight ? 0.19 : atmos.sunElevation < 0.35 ? 0.16 : 0.075;
      }

      for (const mp of mistPuffs) {
        mp.mesh.position.x = mp.ox + Math.sin(elapsed * 0.18 + mp.phase) * 5.5;
        mp.mesh.position.z = mp.oz + Math.cos(elapsed * 0.15 + mp.phase) * 4.5;
        mp.mesh.lookAt(focusX, mp.oy + 1.2, focusZ);
      }
    },
  };
}
