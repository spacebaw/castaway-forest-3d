import { beforeAll, describe, expect, it } from 'vitest';
import html from '../index.html?raw';
import mainSrc from '../src/main.ts?raw';
import hudSrc from '../src/ui/hud.ts?raw';
import * as THREE from 'three';
import { WaterAndSkySystem } from '../src/graphics/waterSky';
import { FlightIntroRenderer } from '../src/graphics/flightScene';
import { IslandWorldRenderer } from '../src/graphics/islandScene';
import { FirstPersonViewmodels } from '../src/graphics/viewmodels';
import { createProceduralTextures, ProceduralTextureSet } from '../src/graphics/textures';
import {
  createIslandTerrainGeometry,
  createRealisticTerrainMaterial,
  PLAYER_CRASH_SPAWN,
  CRASH_SITE,
} from '../src/world/terrain';
import { createFlightIntroState, stepFlightIntro } from '../src/sim/flightIntro';
import { sampleAtmosphere } from '../src/sim/dayNight';
import {
  chopTreeInFront,
  contributeToStructure,
  createIslandWorldState,
  findHoveredInteractable,
  placeBlueprint,
  spawnStalkerNearPlayer,
  stepTrees,
} from '../src/sim/worldEntities';
import { createInitialInventory, createInitialPlayerState } from '../src/sim/inventoryCrafting';

function createDummyTextures(): ProceduralTextureSet {
  const mk = () => new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  return {
    bark: mk(),
    barkNormal: mk(),
    barkRoughness: mk(),
    woodEnd: mk(),
    woodEndNormal: mk(),
    rock: mk(),
    rockNormal: mk(),
    rockRoughness: mk(),
    sandNormal: mk(),
    pineBough: mk(),
    palmFrond: mk(),
    fernFrond: mk(),
    grassTuft: mk(),
    fuselageMetal: mk(),
    metalNormal: mk(),
    tacticalSteel: mk(),
    gloveFabric: mk(),
    gloveNormal: mk(),
    hideFur: mk(),
    zombieSkin: mk(),
    zombieSkinNormal: mk(),
    tatteredCloth: mk(),
    fishScales: mk(),
    softParticle: mk(),
    terrainDetail: mk(),
  };
}

beforeAll(() => {
  // Minimal 2D canvas mock for Node Vitest environment so FlightIntroRenderer avionics canvas runs cleanly
  if (typeof globalThis.document === 'undefined') {
    const noop = () => {};
    const fakeCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      fillRect: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      stroke: noop,
      arc: noop,
      fill: noop,
      save: noop,
      restore: noop,
      rect: noop,
      clip: noop,
      translate: noop,
      rotate: noop,
      fillText: noop,
      createRadialGradient: () => ({ addColorStop: noop }),
    };
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({
        width: 256,
        height: 256,
        getContext: () => fakeCtx,
      }),
    };
  }
});

describe('Three.js Right-Handed Coordinate & Scene Graph Verification', () => {
  it('aligns Three.js camera YXZ rotation (-yaw) with simulation forward vector (+sin(yaw), -cos(yaw))', () => {
    const cam = new THREE.PerspectiveCamera(68, 16 / 9, 0.08, 1400);
    cam.rotation.order = 'YXZ';

    const testAngles = [
      { yaw: 0, pitch: 0 },
      { yaw: Math.PI / 2, pitch: 0 },
      { yaw: -Math.PI / 3, pitch: 0.35 },
      { yaw: 2.4, pitch: -0.5 },
    ];

    for (const { yaw, pitch } of testAngles) {
      cam.rotation.set(pitch, -yaw, 0);
      cam.updateMatrixWorld();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);

      const expectedX = Math.sin(yaw) * Math.cos(pitch);
      const expectedY = Math.sin(pitch);
      const expectedZ = -Math.cos(yaw) * Math.cos(pitch);

      expect(fwd.x).toBeCloseTo(expectedX, 5);
      expect(fwd.y).toBeCloseTo(expectedY, 5);
      expect(fwd.z).toBeCloseTo(expectedZ, 5);
    }
  });

  it('orients player at crash wakeup directly toward the orange Tactical Axe case & smoking fuselage', () => {
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const lookX = Math.sin(player.yaw);
    const lookZ = -Math.cos(player.yaw);

    // Dot product toward CRASH_SITE should be strongly positive (in front of player!)
    const toCrashX = CRASH_SITE.x - PLAYER_CRASH_SPAWN.x;
    const toCrashZ = CRASH_SITE.z - PLAYER_CRASH_SPAWN.z;
    const dist = Math.hypot(toCrashX, toCrashZ);
    const dotCrash = (toCrashX * lookX + toCrashZ * lookZ) / dist;
    expect(dotCrash).toBeGreaterThan(0.92);

    // Walking 2 steps forward puts the Tactical Axe case immediately in hover range!
    player.x += lookX * 2.2;
    player.z += lookZ * 2.2;
    const hovered = findHoveredInteractable(world, player);
    expect(hovered?.type).toBe('drop');
    if (hovered?.type === 'drop') {
      expect(hovered.drop.luggageContents?.unlockAxe).toBe(true);
    }
  });

  it('builds valid vertex-colored 3D island geometry without NaN vertices or normals', () => {
    const geom = createIslandTerrainGeometry(420, 60);
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const col = geom.attributes.color as THREE.BufferAttribute;
    const norm = geom.attributes.normal as THREE.BufferAttribute;

    expect(pos.count).toBe(61 * 61);
    expect(col.count).toBe(pos.count);
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(norm.getY(i))).toBe(true);
      expect(col.getX(i)).toBeGreaterThanOrEqual(0);
    }
  });

  it('updates WaterAndSkySystem across afternoon, dusk, night, and dawn', () => {
    const scene = new THREE.Scene();
    const ws = new WaterAndSkySystem(scene);

    for (const h of [15.5, 18.8, 23.5, 6.2]) {
      const atmos = sampleAtmosphere(h);
      ws.update(h * 10, atmos, 0, 100);
      expect(Number.isFinite(ws.sunLight.intensity)).toBe(true);
    }
    // At midnight (23.5), moon light & starfield are active
    ws.update(100, sampleAtmosphere(23.5), 0, 0);
    expect(ws.sunLight.intensity).toBeGreaterThan(0.3);
  });

  it('drives FlightIntroRenderer, IslandWorldRenderer, and FirstPersonViewmodels cleanly', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(68, 16 / 9, 0.08, 1400);
    const tex = createDummyTextures();

    // 1. Flight Intro 3D Renderer
    const flightSim = createFlightIntroState(409);
    const flightVis = new FlightIntroRenderer(tex);
    scene.add(flightVis.root);
    for (let i = 0; i < 170; i++) {
      stepFlightIntro(flightSim, 0.1, { rollInput: 0, pitchInput: 0, suppressFirePressed: false });
    }
    flightVis.update(flightSim, cam, scene, 0.016, false);
    expect(flightSim.engineFire).toBe(true);

    // 2. Island 3D World Renderer + Dynamic Tree Felling + Snap-Built Structures + Stalkers
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();
    const islandVis = new IslandWorldRenderer(world, tex);
    scene.add(islandVis.root);

    // Chop a tree so it swaps from InstancedMesh to dynamic falling 3D mesh
    const tree = world.trees[0];
    player.x = tree.x;
    player.z = tree.z + 2.0;
    player.yaw = 0;
    for (let c = 0; c < 4; c++) chopTreeInFront(world, player, 35);
    stepTrees(world, 0.2);

    // Place & build a Campfire + spawn a Stalker
    const bp = placeBlueprint(world, 'campfire', 0, 108, 0).structure!;
    inv.stones = 4;
    inv.sticks = 4;
    while (!bp.complete) contributeToStructure(bp, inv, player);
    spawnStalkerNearPlayer(world, player, 'pale_brute', 'charging');

    islandVis.updateBlueprintPreview('stakes', 2, 106, 0.5, true);
    islandVis.update(world, player, new THREE.Vector3(0, 2, 108), 5.0, 0.016);

    // 3. First-Person Viewmodels (Axe, Bow Draw, Carried Shoulder Logs, Flashlight, Torch)
    const vm = new FirstPersonViewmodels(cam, tex);
    inv.logs = 2;
    inv.arrows = 4;
    player.flashlightOn = true;

    for (const w of ['hands', 'axe', 'spear', 'bow', 'rod', 'torch', 'flare_gun'] as const) {
      player.equippedWeapon = w;
      vm.triggerSwing(w === 'spear' ? 'jab' : w === 'flare_gun' ? 'recoil' : 'chop');
      vm.update(player, inv, world.fishing, 0.75, 3.2, 0.05);
    }
    expect(vm.worldTorchLight.intensity).toBeGreaterThan(2.0);
    expect(vm.worldFlashlight.intensity).toBeGreaterThan(4.0);

    islandVis.dispose();
  });

  it('aligns felled 3D timber log meshes colinearly along the fallen tree trunk and isolates flight lighting', () => {
    const scene = new THREE.Scene();
    const ws = new WaterAndSkySystem(scene);
    ws.setVisible(false);
    expect(ws.group.visible).toBe(false);
    expect(ws.sunLight.visible).toBe(false);
    expect(ws.hemiLight.visible).toBe(false);

    // Verify custom Sky & Water GLSL fragment shaders include Three.js tonemapping & colorspace chunks and expand cleanly
    const { sky, water } = ws.getMaterials();
    for (const mat of [sky, water]) {
      expect(mat.fragmentShader).toContain('#include <tonemapping_fragment>');
      expect(mat.fragmentShader).toContain('#include <colorspace_fragment>');
      const expanded = mat.fragmentShader.replace(
        /#include <(\w+)>/g,
        (_, chunk: string) => (THREE.ShaderChunk as Record<string, string>)[chunk] ?? `MISSING_${chunk}`
      );
      expect(expanded).not.toContain('MISSING_');
      const openBraces = (expanded.match(/\{/g) ?? []).length;
      const closeBraces = (expanded.match(/\}/g) ?? []).length;
      expect(openBraces).toBe(closeBraces);
    }

    // Verify felled 3D log cylinder world axis matches tree fallDir across arbitrary chop angles
    const tex = createDummyTextures();
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const islandVis = new IslandWorldRenderer(world, tex);

    const tree = world.trees[0];
    const chopYaw = 0.65;
    player.yaw = chopYaw;
    player.x = tree.x - Math.sin(chopYaw) * 2.0;
    player.z = tree.z + Math.cos(chopYaw) * 2.0;

    for (let c = 0; c < 5; c++) chopTreeInFront(world, player, 35);
    for (let s = 0; s < 40; s++) stepTrees(world, 0.05);

    islandVis.update(world, player, null, 1.0, 0.016);
    islandVis.root.updateMatrixWorld(true);

    // Find a spawned log mesh and verify its cylinder Y-axis in world space is parallel to (fallDirX, 0, fallDirZ)
    const logDrop = world.drops.find((d) => d.kind === 'log' && !d.looted)!;
    expect(logDrop).toBeDefined();

    let foundLogCyl: THREE.Mesh | undefined;
    islandVis.root.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        obj.parent &&
        Math.hypot(obj.parent.position.x - logDrop.x, obj.parent.position.z - logDrop.z) < 0.01
      ) {
        foundLogCyl = obj;
      }
    });
    expect(foundLogCyl).toBeDefined();
    const worldAxis = new THREE.Vector3(0, 1, 0)
      .transformDirection(foundLogCyl!.matrixWorld)
      .normalize();
    const alignment = Math.abs(worldAxis.x * tree.fallDirX + worldAxis.z * tree.fallDirZ);
    expect(alignment).toBeGreaterThan(0.99);

    islandVis.dispose();
  });

  it('verifies Option C PBR textures, 4500+ undergrowth instances, triplanar/wet-sand shader, and realistic 3D objects', () => {
    const tex = createProceduralTextures();
    expect(tex.barkNormal.image.width).toBe(256);
    expect(tex.rockNormal.image.width).toBe(256);
    expect(tex.pineBough.image.width).toBe(256);
    expect(tex.palmFrond.image.width).toBe(256);
    expect(tex.fernFrond.image.height).toBe(256);
    expect(tex.grassTuft.image.width).toBe(128);

    // Verify PBR wet-sand & triplanar cliff shader onBeforeCompile expands cleanly
    const terrainSetup = createRealisticTerrainMaterial(tex);
    const mockShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    terrainSetup.material.onBeforeCompile(mockShader as never, {} as never);
    terrainSetup.updateTime(4.2);
    expect(mockShader.uniforms.uTime.value).toBe(4.2);
    expect(mockShader.fragmentShader).toContain('wetSandMask');
    expect(mockShader.fragmentShader).toContain('uRockNormalMap');
    const baseExpanded = THREE.ShaderLib.standard.fragmentShader.replace(
      /#include <(\w+)>/g,
      (_, chunk: string) => (THREE.ShaderChunk as Record<string, string>)[chunk] ?? `MISSING_${chunk}`
    );
    const expandedFrag = mockShader.fragmentShader.replace(
      /#include <(\w+)>/g,
      (_, chunk: string) => (THREE.ShaderChunk as Record<string, string>)[chunk] ?? `MISSING_${chunk}`
    );
    expect(expandedFrag).not.toContain('MISSING_');
    const baseBraceDelta =
      (baseExpanded.match(/\{/g) ?? []).length - (baseExpanded.match(/\}/g) ?? []).length;
    const modBraceDelta =
      (expandedFrag.match(/\{/g) ?? []).length - (expandedFrag.match(/\}/g) ?? []).length;
    expect(modBraceDelta).toBe(baseBraceDelta);

    // Verify 4,500+ undergrowth instances and all realistic structures/creatures build cleanly
    const world = createIslandWorldState(409);
    const player = createInitialPlayerState();
    const inv = createInitialInventory();
    const islandVis = new IslandWorldRenderer(world, tex);
    expect(islandVis.getUndergrowthCount()).toBeGreaterThan(4500);

    for (const kind of ['campfire', 'shelter', 'stakes', 'torch_post'] as const) {
      const s = placeBlueprint(world, kind, 2 + world.structures.length * 3, 106, 0).structure!;
      s.complete = true;
      s.lit = kind === 'campfire' || kind === 'torch_post';
    }
    spawnStalkerNearPlayer(world, player, 'stalker', 'stalking_treeline');
    const brute = spawnStalkerNearPlayer(world, player, 'pale_brute', 'charging')!;
    brute.missingLeftArm = true;
    brute.ragdollTimer = 0.8;
    world.groundFlares.push({ id: 9999, x: 4, y: 2.2, z: 104, burnRemaining: 15 });
    islandVis.spawnZombieGibs([
      { kind: 'arm', x: 3, y: 3.2, z: 104, vx: 2, vy: 3, vz: -1, isBrute: false },
      { kind: 'head', x: 3.5, y: 3.6, z: 104, vx: -1.5, vy: 3.5, vz: 1, isBrute: true },
    ]);
    islandVis.update(world, player, null, 6.0, 0.016, sampleAtmosphere(19.0));
    expect(inv.sticks).toBeGreaterThanOrEqual(0);
    islandVis.dispose();
  });

  it('verifies every DOM ID referenced by CastawayGame and TacticalHud exists in index.html', () => {
    const htmlIds = new Set(Array.from(html.matchAll(/id="([^"]+)"/g), (m) => m[1]));
    const codeIds = [
      ...Array.from(mainSrc.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]),
      ...Array.from(hudSrc.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]),
    ];
    expect(codeIds.length).toBeGreaterThan(20);
    for (const id of codeIds) {
      expect(htmlIds.has(id), `Missing #${id} in index.html`).toBe(true);
    }
  });
});
