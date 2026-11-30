import * as THREE from 'three';
import { BiomeKind } from '../types';
import { clamp, fbm2D, lerp } from '../math/prng';
import type { ProceduralTextureSet } from '../graphics/textures';

export const WATER_LEVEL = 0.0;
export const ISLAND_RADIUS = 148.0;
export const WORLD_LIMIT = 185.0;

export const CRASH_SITE = {
  x: 0,
  z: 102,
};

export const PLAYER_CRASH_SPAWN = {
  x: -9,
  z: 112,
};

export const BUNKER_SITE = {
  x: 58,
  z: 38,
};

/**
 * Deterministic 3D island heightfield (1 unit = 1 meter).
 * Center (0, 0) is the heart of the island pine forest.
 * +Z is South (Crash Beach), -Z is North (Granite Overlook), -X is West Lagoon, +X is East Sea Stacks.
 */
export function getTerrainHeight(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  const angle = Math.atan2(z, x);

  // Organic coastline distortion (coves, peninsulas, rocky headlands)
  const coastWarp =
    fbm2D(Math.cos(angle) * 1.8 + 4.1, Math.sin(angle) * 1.8 - 2.3, 3, 2.1, 0.5, 401) * 24 +
    fbm2D(x * 0.012, z * 0.012, 3, 2.0, 0.5, 709) * 16;

  // Western fishing cove indentation around (-95, 25)
  const coveDist = Math.hypot(x + 96, z - 24);
  const coveCarve = Math.exp(-(coveDist * coveDist) / (2 * 28 * 28)) * 22;

  // Southern wide crash beach shelf around (0, 110)
  const crashBeachDist = Math.hypot(x * 0.75, z - 114);
  const crashShelf = Math.exp(-(crashBeachDist * crashBeachDist) / (2 * 34 * 34));

  const effectiveRadius = ISLAND_RADIUS + coastWarp - coveCarve + crashShelf * 14;
  const normalizedR = dist / Math.max(60, effectiveRadius);

  // Base island profile: deep ocean -> shallow surf -> beach -> forested interior
  let h: number;
  if (normalizedR >= 1.25) {
    h = -8.5 - (normalizedR - 1.25) * 10;
  } else if (normalizedR >= 1.0) {
    // Surf shallows (0m down to -8.5m)
    const t = (normalizedR - 1.0) / 0.25;
    h = lerp(0.0, -8.5, t * t * 0.75 + t * 0.25);
  } else {
    const inland = 1.0 - normalizedR;
    // Gentle beach margin rising into rugged forest hills
    const beachRamp = Math.pow(clamp(inland / 0.16, 0, 1), 1.15) * 3.1;
    const interiorDome = Math.pow(clamp((inland - 0.12) / 0.88, 0, 1), 1.35) * 15.5;
    h = beachRamp + interiorDome;
  }

  // Rolling forest terrain & gullies
  const hills = fbm2D(x * 0.019, z * 0.019, 4, 2.05, 0.52, 911) * 6.8;
  const micro = fbm2D(x * 0.075, z * 0.075, 3, 2.1, 0.48, 1511) * 1.15;
  const inlandWeight = clamp(1.08 - normalizedR, 0, 1);
  h += (hills + micro) * inlandWeight;

  // Northern granite ridge & cliff overlook around (10, -68)
  const ridgeDist = Math.hypot((x - 10) * 0.65, z + 68);
  const ridge = Math.exp(-(ridgeDist * ridgeDist) / (2 * 30 * 30)) * 13.5;
  const ridgeCrags = Math.abs(fbm2D(x * 0.055, z * 0.055, 3, 2.2, 0.55, 2203)) * 4.5;
  h += ridge + ridgeCrags * Math.exp(-(ridgeDist * ridgeDist) / (2 * 38 * 38));

  // Eastern rocky sea stacks jutting out of surf around (+132, +10) and (+144, -22)
  const stack1 = Math.exp(-((x - 134) ** 2 + (z - 12) ** 2) / (2 * 8.5 * 8.5)) * 14.0;
  const stack2 = Math.exp(-((x - 145) ** 2 + (z + 20) ** 2) / (2 * 7.0 * 7.0)) * 12.5;
  const stack3 = Math.exp(-((x + 128) ** 2 + (z + 52) ** 2) / (2 * 7.5 * 7.5)) * 11.0;
  h += stack1 + stack2 + stack3;

  // Flatten & carve realistic fuselage impact trench on Southern Crash Beach
  const crashFlatten = Math.exp(-((x * 0.8) ** 2 + (z - 104) ** 2) / (2 * 24 * 24));
  h = lerp(h, 2.15 + micro * 0.25, crashFlatten * 0.78);

  // Skid furrow behind fuselage from (6, 118) to (0, 99)
  if (z > 96 && z < 122 && Math.abs(x - (z - 100) * 0.22) < 5.5) {
    const dFurrow = Math.abs(x - (z - 100) * 0.22) / 5.5;
    h -= (1 - dFurrow * dFurrow) * 0.65;
  }

  return h;
}

export function getTerrainNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.6;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);
  out.set(hL - hR, 2 * eps, hD - hU).normalize();
  return out;
}

export function getTerrainSlope(x: number, z: number): number {
  const n = getTerrainNormal(x, z);
  return 1 - n.y; // 0 = flat, 1 = vertical cliff
}

export function getBiome(x: number, z: number): BiomeKind {
  const h = getTerrainHeight(x, z);
  if (h < -2.3) return 'deep_ocean';
  if (h <= WATER_LEVEL + 0.15) return 'surf_shallows';
  const slope = getTerrainSlope(x, z);
  if (slope > 0.26 || h > 16.5) return 'rocky_ridge';
  if (h < 2.65) return 'beach';
  if (h < 4.6) return 'coastal_scrub';
  return 'pine_forest';
}

/**
 * Checks if a world point (e.g. cast bobber or wading spot) is valid 360° shoreline fishing water.
 */
export function isFishableWater(x: number, z: number): boolean {
  const h = getTerrainHeight(x, z);
  return h < WATER_LEVEL - 0.18 && h > -9.5;
}

/**
 * Checks if player is standing near or wading along any coastline around the 360° island.
 */
export function isNearShoreline(x: number, z: number): boolean {
  const h = getTerrainHeight(x, z);
  return h >= -1.25 && h <= 4.5;
}

export function clampToPlayableWorld(x: number, z: number): { x: number; z: number } {
  const r = Math.hypot(x, z);
  if (r <= WORLD_LIMIT) return { x, z };
  const s = WORLD_LIMIT / r;
  return { x: x * s, z: z * s };
}

/**
 * Generates high-detail vertex-colored island mesh geometry with canopy & gully ambient darkening.
 */
export function createIslandTerrainGeometry(size = 420, segments = 256): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(size, size, segments, segments);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const wetSand = new THREE.Color(0x4b4236);
  const drySand = new THREE.Color(0x94866e);
  const shellDrift = new THREE.Color(0xa69980);
  const coastalGrass = new THREE.Color(0x364728);
  const darkForestMoss = new THREE.Color(0x1f2f1a);
  const pineHumus = new THREE.Color(0x2b241a);
  const granite = new THREE.Color(0x52575c);
  const seaFloor = new THREE.Color(0x1b2d31);
  const scorch = new THREE.Color(0x141211);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = getTerrainHeight(x, z);
    pos.setY(i, h);
  }

  geom.computeVertexNormals();
  const norm = geom.attributes.normal as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = pos.getY(i);
    const ny = norm.getY(i);
    const slope = 1 - ny;
    const nVal = fbm2D(x * 0.11, z * 0.11, 3, 2.05, 0.52, 3301) * 0.5 + 0.5;
    const patchVal = fbm2D(x * 0.038, z * 0.038, 2, 2.1, 0.5, 4903) * 0.5 + 0.5;

    if (h < -0.5) {
      tmp.copy(seaFloor).lerp(wetSand, clamp((h + 3.5) / 3.0, 0, 1));
    } else if (h < 0.85) {
      tmp.copy(wetSand).lerp(drySand, clamp((h + 0.25) / 1.1, 0, 1));
    } else if (h < 2.85) {
      tmp.copy(drySand).lerp(shellDrift, patchVal * 0.35);
      tmp.lerp(coastalGrass, clamp((h - 1.45) / 1.4, 0, 1));
    } else if (h < 5.4) {
      tmp.copy(coastalGrass).lerp(darkForestMoss, clamp((h - 2.85) / 2.55, 0, 1));
    } else {
      tmp.copy(darkForestMoss).lerp(pineHumus, clamp(nVal * 0.72, 0, 0.85));
      // Deep canopy interior ambient occlusion darkening
      const canopyAo = clamp(1.0 - clamp((h - 5.0) / 9.0, 0, 1) * 0.18 * patchVal, 0.76, 1.0);
      tmp.multiplyScalar(canopyAo);
    }

    // Steep slopes or high peaks expose stratified grey coastal granite
    const rockMask = clamp((slope - 0.155) * 4.6 + clamp((h - 15.0) / 6.2, 0, 1), 0, 1);
    tmp.lerp(granite, rockMask);

    // Scorched crash furrow & soot apron around fuselage
    const crashDist = Math.hypot((x - CRASH_SITE.x) * 0.88, z - CRASH_SITE.z);
    if (crashDist < 15.5) {
      tmp.lerp(scorch, Math.pow(1 - crashDist / 15.5, 1.4) * 0.82);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
}

/**
 * Creates a PBR terrain material with animated mirror-wet tidal sand and triplanar rock-strata cliffs.
 */
export function createRealisticTerrainMaterial(textures: ProceduralTextureSet): {
  material: THREE.MeshStandardMaterial;
  updateTime: (elapsed: number) => void;
} {
  const sandNormRepeat = textures.sandNormal.clone();
  sandNormRepeat.wrapS = sandNormRepeat.wrapT = THREE.RepeatWrapping;
  sandNormRepeat.repeat.set(68, 68);
  sandNormRepeat.needsUpdate = true;

  const uTime = { value: 0 };

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: textures.terrainDetail,
    normalMap: sandNormRepeat,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.9,
    metalness: 0.04,
  });

  material.customProgramCacheKey = () => 'castaway_pbr_terrain_v2';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uRockMap = { value: textures.rock };
    shader.uniforms.uRockNormalMap = { value: textures.rockNormal };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vec4 terrainWP = modelMatrix * vec4(transformed, 1.0);
        vTerrainWorldPos = terrainWP.xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform sampler2D uRockMap;
        uniform sampler2D uRockNormalMap;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        `
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        #include <map_fragment>

        float tSlope = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
        float cliffMask = clamp((tSlope - 0.145) * 5.2 + clamp((vTerrainWorldPos.y - 14.8) / 5.5, 0.0, 1.0), 0.0, 1.0);

        // Animated shoreline wave swash zone (-0.5m .. +1.08m)
        float swashRunup = 0.72 + sin(vTerrainWorldPos.x * 0.09 + uTime * 1.45 + vTerrainWorldPos.z * 0.04) * 0.24
                                + cos(vTerrainWorldPos.z * 0.15 - uTime * 1.9) * 0.12;
        float wetSandMask = (1.0 - smoothstep(-0.18, swashRunup, vTerrainWorldPos.y))
                          * smoothstep(-1.8, -0.35, vTerrainWorldPos.y)
                          * (1.0 - cliffMask);

        // Triplanar world-space rock cliff strata (eliminates stretched UVs on steep ridges)
        if (cliffMask > 0.01) {
          vec3 triW = pow(abs(vTerrainWorldNormal), vec3(4.0));
          triW /= max(triW.x + triW.y + triW.z, 0.0001);
          vec2 uvX = vTerrainWorldPos.zy * 0.14;
          vec2 uvY = vTerrainWorldPos.xz * 0.14;
          vec2 uvZ = vTerrainWorldPos.xy * 0.14;
          vec4 rx = sRGBTransferEOTF(texture2D(uRockMap, uvX));
          vec4 ry = sRGBTransferEOTF(texture2D(uRockMap, uvY));
          vec4 rz = sRGBTransferEOTF(texture2D(uRockMap, uvZ));
          vec3 triRock = rx.rgb * triW.x + ry.rgb * triW.y + rz.rgb * triW.z;
          float strataBand = 0.86 + 0.14 * sin(vTerrainWorldPos.y * 2.6 + vTerrainWorldPos.x * 0.15);
          diffuseColor.rgb = mix(diffuseColor.rgb, triRock * strataBand, cliffMask * 0.85);
        }

        // Darken saturated wet tidal sand where surf washes ashore
        diffuseColor.rgb *= mix(1.0, 0.52, wetSandMask);
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        // Mirror-wet tidal sand sheen (reflects sky, moonlight & burning fuselage!)
        roughnessFactor = mix(roughnessFactor, 0.11, wetSandMask);
        roughnessFactor = mix(roughnessFactor, 0.74, cliffMask * 0.7);
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0;
          // Glaze sand ripples smooth when water-saturated; blend craggy triplanar rock normals on cliffs
          mapN.xy *= mix(1.0, 0.28, wetSandMask);
          if (cliffMask > 0.02) {
            vec3 triWN = pow(abs(vTerrainWorldNormal), vec3(4.0));
            triWN /= max(triWN.x + triWN.y + triWN.z, 0.0001);
            vec3 rnx = texture2D(uRockNormalMap, vTerrainWorldPos.zy * 0.15).xyz * 2.0 - 1.0;
            vec3 rny = texture2D(uRockNormalMap, vTerrainWorldPos.xz * 0.15).xyz * 2.0 - 1.0;
            vec3 rnz = texture2D(uRockNormalMap, vTerrainWorldPos.xy * 0.15).xyz * 2.0 - 1.0;
            vec3 rockN = normalize(rnx * triWN.x + rny * triWN.y + rnz * triWN.z);
            mapN = normalize(mix(mapN, rockN, cliffMask * 0.88));
          }
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);
        #else
          #include <normal_fragment_maps>
        #endif
        `
      );
  };

  return {
    material,
    updateTime: (elapsed: number) => {
      uTime.value = elapsed;
    },
  };
}
