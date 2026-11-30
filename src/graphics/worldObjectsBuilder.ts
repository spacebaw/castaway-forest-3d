import * as THREE from 'three';
import {
  DroppedItem,
  StalkerEntity,
  StructureEntity,
  WildlifeEntity,
} from '../types';
import { WorldSimState } from '../sim/worldEntities';
import {
  BUNKER_SITE,
  CRASH_SITE,
  getTerrainHeight,
  WATER_LEVEL,
} from '../world/terrain';
import { createRng, fbm2D } from '../math/prng';
import { ProceduralTextureSet } from './textures';

export interface SharedObjectMaterials {
  barkMat: THREE.MeshStandardMaterial;
  logEndMat: THREE.MeshStandardMaterial;
  stoneMat: THREE.MeshStandardMaterial;
  flintMat: THREE.MeshStandardMaterial;
  resinMat: THREE.MeshStandardMaterial;
  ropeMat: THREE.MeshStandardMaterial;
  tarpMat: THREE.MeshStandardMaterial;
  pineThatchMat: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  boneMat: THREE.MeshStandardMaterial;
  ghostPartMat: THREE.MeshBasicMaterial;
}

export interface CrashWreckageHandle {
  group: THREE.Group;
  smokeSprites: Array<{ mesh: THREE.Mesh; baseX: number; baseY: number; baseZ: number; idx: number }>;
  embers: Array<{ mesh: THREE.Mesh; phase: number; speed: number; rad: number }>;
  beaconLight: THREE.PointLight;
  crashFireLight: THREE.PointLight;
}

export interface StalkerRigHandle {
  group: THREE.Group;
  headPivot: THREE.Object3D;
  jawPivot: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  fireMesh: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
}

export interface WildlifeRigHandle {
  group: THREE.Group;
  legs: THREE.Object3D[];
  bodyMat: THREE.MeshStandardMaterial;
}

export interface FishRigHandle {
  group: THREE.Group;
  tailPivot: THREE.Object3D;
}

/**
 * Builds noise-perturbed craggy rock geometry so boulders & cobbles look like fractured coastal granite.
 */
export function buildCraggyRockGeometry(radius = 1.0, detail = 2, seed = 51): THREE.BufferGeometry {
  const geom = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const n1 = fbm2D(vx * 1.4 + seed, vz * 1.4 - vy * 0.9, 3, 2.1, 0.52, seed);
    const strata = Math.sin(vy * 4.5 + vx * 1.2) * 0.06;
    const flatBase = vy < -0.35 * radius ? 0.78 : 1.0;
    const disp = 1.0 + n1 * 0.28 + strata;
    pos.setXYZ(i, vx * disp, vy * disp * 0.82 * flatBase, vz * disp);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds craggy normal-mapped coastal boulders (with forest moss caps inland) and detailed bone totem effigies.
 */
export function buildRealisticBouldersAndEffigies(
  world: WorldSimState,
  mats: SharedObjectMaterials
): THREE.Group {
  const group = new THREE.Group();
  const rockGeom = buildCraggyRockGeometry(1.0, 2, 73);
  const bInst = new THREE.InstancedMesh(rockGeom, mats.stoneMat, Math.max(1, world.boulders.length));
  bInst.castShadow = true;
  bInst.receiveShadow = true;

  const mossCapGeom = buildCraggyRockGeometry(0.84, 1, 109);
  const mossCapMat = new THREE.MeshStandardMaterial({
    color: 0x2c4722,
    normalMap: mats.stoneMat.normalMap,
    roughness: 0.94,
  });
  const inlandBoulders = world.boulders.filter((b) => b.y > WATER_LEVEL + 1.6);
  const mossInst = new THREE.InstancedMesh(mossCapGeom, mossCapMat, Math.max(1, inlandBoulders.length));
  mossInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  world.boulders.forEach((b, i) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.set(b.yaw * 0.25, b.yaw, 0.12);
    dummy.scale.set(b.scale * 1.22, b.scale * 0.82, b.scale * 1.04);
    dummy.updateMatrix();
    bInst.setMatrixAt(i, dummy.matrix);

    // Darken wet surf-washed rocks vs dry sun-warmed inland granite
    if (b.y < WATER_LEVEL + 0.65) {
      tint.setRGB(0.46, 0.50, 0.52);
    } else {
      tint.setRGB(0.88, 0.89, 0.87);
    }
    bInst.setColorAt(i, tint);
  });
  bInst.instanceMatrix.needsUpdate = true;
  if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
  group.add(bInst);

  inlandBoulders.forEach((b, idx) => {
    dummy.position.set(b.x, b.y + b.scale * 0.24, b.z);
    dummy.rotation.set(0, b.yaw + 0.4, 0);
    dummy.scale.set(b.scale * 1.02, b.scale * 0.44, b.scale * 0.88);
    dummy.updateMatrix();
    mossInst.setMatrixAt(idx, dummy.matrix);
  });
  mossInst.instanceMatrix.needsUpdate = true;
  group.add(mossInst);

  // Grisly Sons-of-the-Forest Bone/Skull Totem Effigies in the treeline
  const ragMat = new THREE.MeshStandardMaterial({
    color: 0x6b1d17,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const darkSocketMat = new THREE.MeshBasicMaterial({ color: 0x090808 });

  for (const ef of world.effigies) {
    const g = new THREE.Group();

    // Base stone cairn
    for (let c = 0; c < 5; c++) {
      const ang = (c / 5) * Math.PI * 2;
      const cairn = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 1), mats.stoneMat);
      cairn.position.set(Math.cos(ang) * 0.24, 0.1, Math.sin(ang) * 0.24);
      cairn.scale.set(1.2, 0.7, 1.0);
      g.add(cairn);
    }

    // Center tall crooked stake + 2 angled tripod support poles + crossbar
    const mainPole = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.072, 2.75, 7), mats.barkMat);
    mainPole.position.y = 1.35;
    mainPole.rotation.z = 0.04;
    mainPole.castShadow = true;
    g.add(mainPole);

    for (const sgn of [-1, 1]) {
      const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.045, 1.65, 6), mats.barkMat);
      brace.position.set(sgn * 0.28, 0.76, -0.14);
      brace.rotation.z = sgn * 0.34;
      brace.rotation.x = 0.2;
      brace.castShadow = true;
      g.add(brace);
    }

    const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 1.48, 6), mats.barkMat);
    cross.position.y = 1.92;
    cross.rotation.z = Math.PI * 0.47;
    cross.castShadow = true;
    g.add(cross);

    const lashing = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.024, 6, 10), mats.ropeMat);
    lashing.position.y = 1.92;
    g.add(lashing);

    // Sculpted Cranium + Jawbone + Eye Sockets + Ribcage Fetish
    const skullGroup = new THREE.Group();
    skullGroup.position.set(0, 2.66, 0.03);
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), mats.boneMat);
    cranium.scale.set(0.88, 1.05, 1.12);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.14), mats.boneMat);
    jaw.position.set(0, -0.13, 0.05);
    for (const ex of [-0.055, 0.055]) {
      const socket = new THREE.Mesh(new THREE.SphereGeometry(0.036, 6, 6), darkSocketMat);
      socket.position.set(ex, -0.02, 0.14);
      skullGroup.add(socket);
    }
    skullGroup.add(cranium, jaw);
    g.add(skullGroup);

    // Ribcage arcs lashed along pole
    for (let r = 0; r < 3; r++) {
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(0.16 - r * 0.015, 0.018, 5, 10, Math.PI * 1.25),
        mats.boneMat
      );
      rib.position.set(0, 1.58 - r * 0.13, 0.04);
      rib.rotation.x = Math.PI * 0.5 + 0.25;
      rib.rotation.z = -Math.PI * 0.62;
      g.add(rib);
    }

    // Hanging tattered cloth banners
    for (const side of [-1, 1]) {
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.68, 1, 3), ragMat);
      cloth.position.set(side * 0.46, 1.56, 0.02);
      cloth.rotation.y = side * 0.35;
      g.add(cloth);
    }

    g.position.set(ef.x, ef.y, ef.z);
    g.rotation.y = ef.yaw;
    group.add(g);
  }

  return group;
}

/**
 * Builds detailed hollow torn aircraft fuselage wreckage, interior ribs/seats, bent props, landing gear, & debris field.
 */
export function buildRealisticCrashWreckage(
  textures: ProceduralTextureSet,
  mats: SharedObjectMaterials
): CrashWreckageHandle {
  const g = new THREE.Group();
  const rng = createRng(1409);
  const groundY = getTerrainHeight(CRASH_SITE.x, CRASH_SITE.z);

  const fuseOuterMat = new THREE.MeshStandardMaterial({
    map: textures.fuselageMetal,
    normalMap: textures.metalNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.46,
    metalness: 0.68,
  });
  const cabinLinerMat = new THREE.MeshStandardMaterial({
    color: 0x1e2228,
    roughness: 0.88,
    metalness: 0.25,
    side: THREE.BackSide,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    map: textures.tacticalSteel,
    normalMap: textures.metalNormal,
    color: 0x1d2126,
    roughness: 0.48,
    metalness: 0.72,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: 0x223042,
    normalMap: textures.gloveNormal,
    roughness: 0.82,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x17181a,
    roughness: 0.92,
  });

  // 1. Hollow Torn Fuselage Barrel (Outer riveted skin + Inner dark cabin liner + Structural Ring Frames)
  const hullPivot = new THREE.Group();
  hullPivot.position.set(0, 1.42, 0);
  hullPivot.rotation.set(-0.08, 0, 0.14);

  const outerHull = new THREE.Mesh(
    new THREE.CylinderGeometry(1.68, 1.6, 11.4, 24, 1, true),
    fuseOuterMat
  );
  outerHull.rotation.x = Math.PI * 0.5;
  outerHull.castShadow = true;
  outerHull.receiveShadow = true;
  hullPivot.add(outerHull);

  const innerHull = new THREE.Mesh(
    new THREE.CylinderGeometry(1.58, 1.52, 11.3, 20, 1, true),
    cabinLinerMat
  );
  innerHull.rotation.x = Math.PI * 0.5;
  hullPivot.add(innerHull);

  // Interior structural fuselage ring ribs + cabin floor + broken charter seats visible inside aft tear!
  const cabinFloor = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.1, 10.6), darkMetalMat);
  cabinFloor.position.set(0, -0.78, 0);
  hullPivot.add(cabinFloor);

  for (let r = -4.5; r <= 5.2; r += 1.6) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(1.56, 0.045, 6, 20), darkMetalMat);
    rib.position.set(0, 0, r);
    hullPivot.add(rib);
  }

  for (let row = -2.8; row <= 3.6; row += 1.6) {
    for (const side of [-0.72, 0.72]) {
      const seat = new THREE.Group();
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.12, 0.52), seatMat);
      const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.78, 0.12), seatMat);
      backrest.position.set(0, 0.42, 0.2);
      backrest.rotation.x = (rng() - 0.5) * 0.35;
      seat.add(cushion, backrest);
      seat.position.set(side, -0.62, row);
      seat.rotation.z = (rng() - 0.5) * 0.22;
      hullPivot.add(seat);
    }
  }

  // Jagged torn metal shards around sheared aft bulkhead (z = +5.7)
  for (let j = 0; j < 14; j++) {
    const ang = (j / 14) * Math.PI * 2;
    const shard = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.85 + rng() * 0.65, 3), fuseOuterMat);
    shard.position.set(Math.cos(ang) * 1.58, Math.sin(ang) * 1.58, 5.85);
    shard.rotation.x = Math.PI * 0.5 + (rng() - 0.5) * 0.35;
    shard.rotation.z = ang;
    hullPivot.add(shard);
  }

  // Sculpted Nose Cone Radome + Multi-Pane Framed Cockpit Windshield
  const nose = new THREE.Mesh(
    new THREE.SphereGeometry(1.62, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
    fuseOuterMat
  );
  nose.scale.set(0.96, 0.88, 2.05);
  nose.rotation.x = -Math.PI * 0.5;
  nose.position.set(0, -0.14, -5.65);
  nose.castShadow = true;
  hullPivot.add(nose);

  const radomeTip = new THREE.Mesh(
    new THREE.SphereGeometry(0.62, 14, 10),
    darkMetalMat
  );
  radomeTip.scale.set(1.0, 0.85, 1.35);
  radomeTip.position.set(0, -0.28, -8.35);
  hullPivot.add(radomeTip);

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x162636,
    roughness: 0.14,
    metalness: 0.88,
  });
  for (const side of [-1, 1]) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.58), glassMat);
    pane.position.set(side * 0.48, 0.68, -5.45);
    pane.rotation.x = -0.72;
    pane.rotation.y = side * 0.28;
    hullPivot.add(pane);
  }

  // Swept Vertical Tail Stabilizer + Rudder Trim
  const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.85, 2.65), fuseOuterMat);
  tailFin.position.set(0.05, 2.35, 4.35);
  tailFin.rotation.x = 0.24;
  tailFin.castShadow = true;
  hullPivot.add(tailFin);

  g.add(hullPivot);

  // 2. Starboard Wing + Burning Turboprop Nacelle + 3 Bent Propeller Blades + Landing Gear
  const rightWingGroup = new THREE.Group();
  rightWingGroup.position.set(1.45, 1.12, -0.45);
  rightWingGroup.rotation.set(0.04, -0.12, -0.21);

  const rightWing = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.22, 2.15), fuseOuterMat);
  rightWing.position.set(3.1, 0, 0);
  rightWing.castShadow = true;
  rightWing.receiveShadow = true;
  rightWingGroup.add(rightWing);

  // Drooped damaged flap
  const flap = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.08, 0.58), fuseOuterMat);
  flap.position.set(2.4, -0.16, 1.22);
  flap.rotation.x = 0.48;
  rightWingGroup.add(flap);

  // Turboprop Engine Cowling + Exhaust + Spinner + 3 Bent Blades
  const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.38, 2.65, 16), darkMetalMat);
  nacelle.rotation.x = Math.PI * 0.5;
  nacelle.position.set(2.45, -0.26, -0.55);
  nacelle.castShadow = true;
  rightWingGroup.add(nacelle);

  const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.62, 14), mats.steelMat);
  spinner.rotation.x = -Math.PI * 0.5;
  spinner.position.set(2.45, -0.26, -2.05);
  rightWingGroup.add(spinner);

  for (let b = 0; b < 3; b++) {
    const ang = (b / 3) * Math.PI * 2 + 0.4;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.25, 0.03), darkMetalMat);
    blade.position.set(
      2.45 + Math.cos(ang) * 0.62,
      -0.26 + Math.sin(ang) * 0.62,
      -1.92 + (b === 1 ? 0.24 : 0)
    );
    blade.rotation.z = ang - Math.PI * 0.5;
    blade.rotation.x = b === 1 ? 0.55 : 0.18; // Bent back from sand impact!
    rightWingGroup.add(blade);
  }

  // Collapsed Main Landing Gear Strut + Dual Rubber Tires
  const gearStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.15, 8), mats.steelMat);
  gearStrut.position.set(2.45, -0.72, 0.15);
  gearStrut.rotation.z = 0.28;
  rightWingGroup.add(gearStrut);
  for (const wx of [-0.18, 0.18]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.14, 10, 16), tireMat);
    wheel.rotation.y = Math.PI * 0.5;
    wheel.position.set(2.58 + wx, -1.12, 0.15);
    rightWingGroup.add(wheel);
  }
  g.add(rightWingGroup);

  // 3. Sheared Port Wing Stub + Exposed Aluminum Spars
  const leftWingStub = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 1.95), fuseOuterMat);
  leftWingStub.position.set(-2.65, 1.52, 0.2);
  leftWingStub.rotation.z = 0.24;
  leftWingStub.castShadow = true;
  g.add(leftWingStub);

  for (const sz of [-0.45, 0.38]) {
    const spar = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.14, 0.08), darkMetalMat);
    spar.position.set(-4.45, 1.82, 0.2 + sz);
    spar.rotation.z = 0.28;
    g.add(spar);
  }

  // 4. Scattered Torn Aluminum Panels & Cabin Debris along Beach Skid Furrow
  for (let d = 0; d < 9; d++) {
    const dx = (rng() - 0.5) * 11.5;
    const dz = 6.5 + rng() * 11.0;
    const dh = getTerrainHeight(CRASH_SITE.x + dx, CRASH_SITE.z + dz) - groundY;
    const scrap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 0.9, 0.95 + rng() * 0.8, 8, 1, true, 0, Math.PI * 0.55),
      fuseOuterMat
    );
    scrap.position.set(dx, dh + 0.12, dz);
    scrap.rotation.set(Math.PI * 0.46 + (rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
    scrap.castShadow = true;
    g.add(scrap);
  }

  // 5. Engine Fire Tongues + Soft Volumetric Smoke Column + Rising Glowing Embers
  for (let i = 0; i < 6; i++) {
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.48 - i * 0.06, 1.15 + (i % 3) * 0.35, 7),
      new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xff6214 : 0xffe054,
        transparent: true,
        opacity: 0.88,
      })
    );
    flame.position.set(3.85 + (i - 2.5) * 0.18, 1.15 + (i % 2) * 0.18, -1.05 + (i % 3 - 1) * 0.15);
    g.add(flame);
  }

  const smokeSprites: CrashWreckageHandle['smokeSprites'] = [];
  for (let i = 0; i < 18; i++) {
    const size = 1.6 + i * 0.72;
    const smokeMat = new THREE.MeshBasicMaterial({
      map: textures.softParticle,
      color: i < 3 ? 0x38281e : 0x1e2126,
      transparent: true,
      opacity: Math.max(0.09, 0.62 - i * 0.028),
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const smoke = new THREE.Mesh(new THREE.PlaneGeometry(size, size), smokeMat);
    const bx = 3.85;
    const by = 1.9 + i * 1.95;
    const bz = -1.05;
    smoke.position.set(bx, by, bz);
    g.add(smoke);
    smokeSprites.push({ mesh: smoke, baseX: bx, baseY: by, baseZ: bz, idx: i });
  }

  const embers: CrashWreckageHandle['embers'] = [];
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xffaa33 });
  for (let e = 0; e < 14; e++) {
    const em = new THREE.Mesh(new THREE.SphereGeometry(0.032, 4, 4), emberMat);
    em.position.set(3.85, 1.4, -1.05);
    g.add(em);
    embers.push({
      mesh: em,
      phase: rng() * Math.PI * 2,
      speed: 1.4 + rng() * 1.6,
      rad: 0.25 + rng() * 0.55,
    });
  }

  const crashFireLight = new THREE.PointLight(0xff7420, 4.2, 26);
  crashFireLight.position.set(4.0, 2.35, -1.05);
  g.add(crashFireLight);

  // Emergency Tail Strobe Beacon (bright HDR core for bloom!)
  const beaconBulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xff3828 })
  );
  beaconBulb.position.set(0.32, 5.38, 4.92);
  g.add(beaconBulb);

  const beaconLight = new THREE.PointLight(0xff2216, 2.8, 18);
  beaconLight.position.copy(beaconBulb.position);
  g.add(beaconLight);

  g.position.set(CRASH_SITE.x, groundY, CRASH_SITE.z);
  g.rotation.y = 0.22;

  return { group: g, smokeSprites, embers, beaconLight, crashFireLight };
}

/**
 * Creates detailed realistic 3D meshes for world drops & Pelican supply cases.
 * NOTE: For 'log', the main cylinder is the sole direct Mesh child of `g` (with knot details parented to `log`),
 * preserving world-axis colinearity verification along the felled tree trunk!
 */
export function createRealisticDropMesh(
  d: DroppedItem,
  mats: SharedObjectMaterials
): THREE.Group {
  const g = new THREE.Group();

  if (d.kind === 'log') {
    const log = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.235, 2.38, 12),
      [mats.barkMat, mats.logEndMat, mats.logEndMat]
    );
    // Align cylinder length along local Z so -d.yaw aligns end-to-end with fallDir!
    log.rotation.x = Math.PI * 0.5;
    log.castShadow = true;
    log.receiveShadow = true;

    // Parent realistic trimmed branch knots & bark end-collars to `log` (in cylinder's local frame)
    for (const [ky, rotZ] of [[-0.55, 1.25], [0.68, -1.32]] as const) {
      const knot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.042, 0.068, 0.16, 7),
        [mats.barkMat, mats.logEndMat, mats.logEndMat]
      );
      knot.position.set(rotZ > 0 ? 0.19 : -0.19, ky, 0.04);
      knot.rotation.z = rotZ;
      log.add(knot);
    }

    g.add(log);
  } else if (d.kind === 'stick') {
    const main = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.038, 1.12, 7), mats.barkMat);
    main.rotation.x = Math.PI * 0.5;
    main.position.y = 0.045;
    main.castShadow = true;

    const fork1 = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.02, 0.42, 5), mats.barkMat);
    fork1.position.set(0.09, 0.18, 0.02);
    fork1.rotation.z = -0.52;
    const fork2 = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.018, 0.32, 5), mats.barkMat);
    fork2.position.set(-0.07, -0.22, 0.03);
    fork2.rotation.z = 0.58;
    main.add(fork1, fork2);
    g.add(main);
  } else if (d.kind === 'stone') {
    const cobble = new THREE.Mesh(buildCraggyRockGeometry(0.19, 1, (d.id * 13) % 97), mats.stoneMat);
    cobble.scale.set(1.25, 0.72, 1.05);
    cobble.position.y = 0.09;
    cobble.castShadow = true;
    const chip = new THREE.Mesh(buildCraggyRockGeometry(0.1, 1, (d.id * 7) % 89), mats.flintMat);
    chip.position.set(0.15, 0.05, 0.09);
    g.add(cobble, chip);
  } else if (d.kind === 'resin') {
    const barkChip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.18), mats.barkMat);
    barkChip.position.y = 0.02;
    g.add(barkChip);
    for (const [ox, oz, sc] of [[0, 0, 1.0], [0.07, 0.04, 0.68], [-0.06, -0.03, 0.55]] as const) {
      const drop = new THREE.Mesh(new THREE.SphereGeometry(0.095 * sc, 10, 10), mats.resinMat);
      drop.scale.set(1.15, 0.82, 1.0);
      drop.position.set(ox, 0.075 * sc + 0.02, oz);
      g.add(drop);
    }
  } else if (d.kind === 'spear_pickup' || d.kind === 'arrow_pickup') {
    const isSpear = d.kind === 'spear_pickup';
    const len = isSpear ? 1.88 : 0.86;
    const weaponPivot = new THREE.Group();
    weaponPivot.position.y = 0.24;
    weaponPivot.rotation.x = -0.35;

    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(isSpear ? 0.018 : 0.008, isSpear ? 0.022 : 0.009, len, 7),
      mats.barkMat
    );
    shaft.rotation.x = Math.PI * 0.5;
    weaponPivot.add(shaft);

    const head = new THREE.Mesh(
      new THREE.ConeGeometry(isSpear ? 0.038 : 0.02, isSpear ? 0.22 : 0.09, 4),
      mats.flintMat
    );
    head.scale.set(0.55, 1.0, 1.25);
    head.rotation.x = -Math.PI * 0.5;
    head.position.z = -len * 0.5 - 0.06;
    weaponPivot.add(head);

    const wrap = new THREE.Mesh(
      new THREE.CylinderGeometry(isSpear ? 0.024 : 0.012, isSpear ? 0.024 : 0.012, 0.08, 7),
      mats.ropeMat
    );
    wrap.rotation.x = Math.PI * 0.5;
    wrap.position.z = -len * 0.5 + 0.04;
    weaponPivot.add(wrap);

    if (!isSpear) {
      // 3-vane feather fletching on arrows
      const vaneMat = new THREE.MeshStandardMaterial({ color: 0xd8d2c5, side: THREE.DoubleSide });
      for (let v = 0; v < 3; v++) {
        const vane = new THREE.Mesh(new THREE.PlaneGeometry(0.032, 0.11), vaneMat);
        const a = (v / 3) * Math.PI * 2;
        vane.rotation.x = Math.PI * 0.5;
        vane.rotation.y = a;
        vane.position.set(Math.cos(a) * 0.014, Math.sin(a) * 0.014, len * 0.5 - 0.08);
        weaponPivot.add(vane);
      }
    }
    g.add(weaponPivot);
  } else if (d.kind === 'luggage') {
    const isAxeCase = Boolean(d.luggageContents?.unlockAxe);
    const isFlareCase = Boolean(d.luggageContents?.unlockFlareGun);
    const hasMedkit = Boolean(d.luggageContents?.medkit);
    const caseColor = isAxeCase
      ? 0xd96814
      : isFlareCase
      ? 0xc92c1d
      : hasMedkit
      ? 0x9e2820
      : 0x364037;
    const caseMat = new THREE.MeshStandardMaterial({
      color: caseColor,
      normalMap: mats.steelMat.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.48,
      metalness: 0.18,
    });
    const trimBlack = new THREE.MeshStandardMaterial({
      color: 0x171a1d,
      roughness: 0.6,
      metalness: 0.35,
    });
    const foamMat = new THREE.MeshStandardMaterial({
      color: 0x1e2124,
      normalMap: mats.tarpMat.normalMap,
      roughness: 0.95,
    });

    // Molded Pelican Case Lower Tub + Structural Ribs
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.24, 0.64), caseMat);
    base.position.y = 0.12;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    for (let r = -0.32; r <= 0.32; r += 0.16) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.25, 0.66), caseMat);
      rib.position.set(r, 0.125, 0);
      g.add(rib);
    }

    // Charcoal Foam Bed + Visible 3D Loot Inside (revealed when popped open!)
    const foam = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.04, 0.56), foamMat);
    foam.position.y = 0.23;
    g.add(foam);

    if (isAxeCase) {
      // Visible Tactical Axe nestled in foam!
      const miniHaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.54, 8), mats.steelMat);
      miniHaft.rotation.z = Math.PI * 0.5;
      miniHaft.position.set(0, 0.26, 0.04);
      const miniHead = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.028, 0.18), mats.steelMat);
      miniHead.position.set(0.21, 0.26, 0.02);
      g.add(miniHaft, miniHead);
    } else if (isFlareCase) {
      // Visible 26.5mm Orange Flare Pistol + Crimson Magnesium Shells nestled in foam!
      const orangeGunMat = new THREE.MeshStandardMaterial({
        color: 0xf05a1a,
        roughness: 0.36,
        metalness: 0.25,
      });
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.26, 10), orangeGunMat);
      barrel.rotation.z = Math.PI * 0.5;
      barrel.position.set(-0.08, 0.265, -0.02);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.03, 0.12), mats.steelMat);
      grip.position.set(-0.18, 0.26, 0.05);
      grip.rotation.y = 0.28;
      g.add(barrel, grip);
      for (let s = 0; s < 4; s++) {
        const shell = new THREE.Mesh(
          new THREE.CylinderGeometry(0.016, 0.016, 0.085, 8),
          new THREE.MeshStandardMaterial({ color: 0xd92018, roughness: 0.4 })
        );
        shell.rotation.x = Math.PI * 0.5;
        shell.position.set(0.14 + s * 0.052, 0.262, 0.02);
        g.add(shell);
      }
    } else if (hasMedkit) {
      const pouch = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.08, 0.22),
        new THREE.MeshStandardMaterial({ color: 0xf0f2f4, roughness: 0.65 })
      );
      pouch.position.set(-0.14, 0.26, 0);
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.03, 7, 14), mats.ropeMat);
      coil.rotation.x = Math.PI * 0.5;
      coil.position.set(0.2, 0.26, 0);
      g.add(pouch, coil);
    }

    // Front Carry Handle + Dual Heavy-Duty Throw Latches
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.04, 0.07), trimBlack);
    handle.position.set(0, 0.15, 0.35);
    g.add(handle);
    for (const lx of [-0.26, 0.26]) {
      const latch = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.11, 0.04), trimBlack);
      latch.position.set(lx, 0.21, 0.33);
      g.add(latch);
    }

    // Hinged Molded Lid (`case_lid` name preserved for open-case animation!)
    const lidPivot = new THREE.Group();
    lidPivot.name = 'case_lid';
    lidPivot.position.set(0, 0.24, -0.32);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.09, 0.64), caseMat);
    lid.position.set(0, 0.045, 0.32);
    lid.castShadow = true;
    lidPivot.add(lid);
    for (let r = -0.32; r <= 0.32; r += 0.16) {
      const topRib = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.025, 0.58), caseMat);
      topRib.position.set(r, 0.095, 0.32);
      lidPivot.add(topRib);
    }
    g.add(lidPivot);

    // Subtle reflective rescue tape strip (`loot_glint` name preserved!)
    const glint = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.018, 0.09),
      new THREE.MeshBasicMaterial({ color: isAxeCase ? 0xffcc44 : 0x8ae2ff })
    );
    glint.name = 'loot_glint';
    glint.position.set(0, 0.355, 0);
    g.add(glint);
  }

  return g;
}

/**
 * Builds realistic 3D snap-built structures: Stone Campfire & Spit, Lashed A-Frame Shelter, Palisade Stakes, & Tripod Torch.
 */
export function createRealisticStructureMesh(
  s: StructureEntity,
  mats: SharedObjectMaterials
): { group: THREE.Group; light?: THREE.PointLight } {
  const g = new THREE.Group();
  let light: THREE.PointLight | undefined;

  if (s.kind === 'campfire') {
    // Scorched charcoal ash bed
    if (s.complete || s.added.stones > 0) {
      const ash = new THREE.Mesh(
        new THREE.CircleGeometry(0.62, 16),
        new THREE.MeshStandardMaterial({ color: 0x181615, roughness: 0.98 })
      );
      ash.rotation.x = -Math.PI * 0.5;
      ash.position.y = 0.02;
      g.add(ash);
    }

    // 10 Irregular Normal-Mapped River Stones around ring
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const isSolid = s.complete || i < Math.ceil(s.added.stones * 2.5);
      const rock = new THREE.Mesh(
        buildCraggyRockGeometry(0.17, 1, 20 + i * 7),
        isSolid ? mats.stoneMat : mats.ghostPartMat
      );
      rock.scale.set(1.25, 0.78, 1.05);
      rock.position.set(Math.cos(ang) * 0.58, 0.09, Math.sin(ang) * 0.58);
      rock.rotation.y = ang;
      rock.castShadow = isSolid;
      g.add(rock);
    }

    // 5 Split-Bark Teepee Fuel Logs
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + 0.35;
      const isSolid = s.complete || i < Math.ceil(s.added.sticks * 1.25);
      const stick = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.052, 0.78, 7),
        isSolid ? [mats.barkMat, mats.logEndMat, mats.logEndMat] : mats.ghostPartMat
      );
      stick.position.set(Math.cos(ang) * 0.2, 0.28, Math.sin(ang) * 0.2);
      stick.rotation.z = Math.cos(ang) * 0.52;
      stick.rotation.x = -Math.sin(ang) * 0.52;
      stick.castShadow = isSolid;
      g.add(stick);
    }

    if (s.complete) {
      // Two Y-Forked Spit Uprights + Horizontal Roasting Spit Rod + Cord Lashings
      for (const sx of [-0.66, 0.66]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.036, 0.78, 6), mats.barkMat);
        post.position.set(sx, 0.39, 0);
        post.castShadow = true;
        g.add(post);
        for (const fz of [-1, 1]) {
          const prong = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.22, 5), mats.barkMat);
          prong.position.set(sx, 0.79, fz * 0.055);
          prong.rotation.x = fz * 0.42;
          g.add(prong);
        }
      }

      const spitRod = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 1.52, 6), mats.barkMat);
      spitRod.rotation.z = Math.PI * 0.5;
      spitRod.position.y = 0.78;
      g.add(spitRod);

      if (s.cooking) {
        const isFish = s.cooking.item === 'raw_fish';
        const foodColor = s.cooking.cooked
          ? isFish
            ? 0xc47335
            : 0x8f461e
          : isFish
          ? 0xd96e62
          : 0xa82e2a;
        const foodMat = new THREE.MeshStandardMaterial({
          color: foodColor,
          roughness: s.cooking.cooked ? 0.42 : 0.32,
        });
        const fillet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), foodMat);
        fillet.scale.set(1.85, 0.68, 0.88);
        fillet.position.y = 0.78;
        g.add(fillet);
      }

      if (s.lit) {
        // Glowing ember coal bed + multi-tongue HDR flames
        for (let c = 0; c < 6; c++) {
          const a = (c / 6) * Math.PI * 2;
          const coal = new THREE.Mesh(
            new THREE.DodecahedronGeometry(0.09, 0),
            new THREE.MeshBasicMaterial({ color: c % 2 === 0 ? 0xff4810 : 0xff9a22 })
          );
          coal.position.set(Math.cos(a) * 0.18, 0.07, Math.sin(a) * 0.18);
          g.add(coal);
        }

        const flameOuter = new THREE.Mesh(
          new THREE.ConeGeometry(0.35, 0.86, 8),
          new THREE.MeshBasicMaterial({ color: 0xff6a14, transparent: true, opacity: 0.86 })
        );
        flameOuter.position.y = 0.44;
        const flameCore = new THREE.Mesh(
          new THREE.ConeGeometry(0.19, 0.56, 7),
          new THREE.MeshBasicMaterial({ color: 0xffe875 })
        );
        flameCore.position.y = 0.35;
        g.add(flameOuter, flameCore);

        light = new THREE.PointLight(0xff7d29, 3.1, 18);
        light.position.set(0, 1.1, 0);
        g.add(light);
      }
    }
  } else if (s.kind === 'shelter') {
    // 6 Notched Timber Beams + Braided Rope Joint Lashings
    const logPlacements: Array<{ pos: [number, number, number]; rot: [number, number, number]; len: number }> = [
      { pos: [-0.88, 0.94, -1.08], rot: [0, 0, -0.68], len: 2.32 },
      { pos: [0.88, 0.94, -1.08], rot: [0, 0, 0.68], len: 2.32 },
      { pos: [-0.88, 0.94, 1.08], rot: [0, 0, -0.68], len: 2.32 },
      { pos: [0.88, 0.94, 1.08], rot: [0, 0, 0.68], len: 2.32 },
      { pos: [0, 1.76, 0], rot: [Math.PI * 0.5, 0, 0], len: 2.75 },
      { pos: [-1.24, 0.38, 0], rot: [Math.PI * 0.5, 0, 0], len: 2.55 },
    ];

    logPlacements.forEach((lp, idx) => {
      const isSolid = s.complete || idx < s.added.logs;
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.115, 0.13, lp.len, 10),
        isSolid ? [mats.barkMat, mats.logEndMat, mats.logEndMat] : mats.ghostPartMat
      );
      beam.position.set(...lp.pos);
      beam.rotation.set(...lp.rot);
      beam.castShadow = isSolid;
      beam.receiveShadow = isSolid;
      g.add(beam);
    });

    if (s.complete || s.added.logs >= 5) {
      for (const lz of [-1.08, 1.08]) {
        const lash = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 6, 10), mats.ropeMat);
        lash.position.set(0, 1.74, lz);
        g.add(lash);
      }
    }

    const roofSolid = s.complete || s.added.sticks >= s.required.sticks;
    for (const side of [-1, 1]) {
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 2.02, 2.52),
        roofSolid ? mats.tarpMat : mats.ghostPartMat
      );
      panel.position.set(side * 0.72, 0.98, 0);
      panel.rotation.z = side * -0.68;
      panel.castShadow = roofSolid;
      panel.receiveShadow = roofSolid;
      g.add(panel);

      if (roofSolid) {
        // Layered evergreen pine-bough camouflage/insulation thatch over tarp!
        for (let b = -0.85; b <= 0.85; b += 0.56) {
          const bough = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 1.85), mats.pineThatchMat);
          bough.position.set(side * 0.78, 1.02, b);
          bough.rotation.y = side * Math.PI * 0.5;
          bough.rotation.x = side * 0.68;
          g.add(bough);
        }
      }
    }

    if (s.complete) {
      // Dry pine-bough & canvas sleeping bedroll inside shelter + rainwater catch trough
      const bedPad = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 1.95), mats.tarpMat);
      bedPad.position.set(0, 0.06, 0);
      bedPad.receiveShadow = true;
      const pillow = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.72, 8), mats.ropeMat);
      pillow.rotation.z = Math.PI * 0.5;
      pillow.position.set(0, 0.14, -0.78);
      const rainBucket = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.15, 0.28, 10),
        mats.steelMat
      );
      rainBucket.position.set(1.42, 0.14, 1.05);
      g.add(bedPad, pillow, rainBucket);
    }
  } else if (s.kind === 'stakes') {
    // 5 Heavy Sharpened Palisade Spikes + Rear A-Braces + Rope X-Lashings
    for (let i = 0; i < 5; i++) {
      const isSolid = s.complete || i < Math.ceil(s.added.logs * 2.5);
      const spikeGroup = new THREE.Group();
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.105, 0.125, 1.48, 9),
        isSolid ? [mats.barkMat, mats.logEndMat, mats.logEndMat] : mats.ghostPartMat
      );
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.108, 0.56, 6),
        isSolid ? mats.logEndMat : mats.ghostPartMat
      );
      tip.position.y = 1.02;
      spikeGroup.add(shaft, tip);
      spikeGroup.position.set((i - 2) * 0.46, 0.64, 0);
      spikeGroup.rotation.x = -0.62;
      spikeGroup.castShadow = isSolid;
      g.add(spikeGroup);

      if (isSolid) {
        const lash = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.025, 5, 9), mats.ropeMat);
        lash.position.set((i - 2) * 0.46, 0.52, 0.08);
        g.add(lash);
      }
    }

    const braceSolid = s.complete || s.added.sticks >= 2;
    const crossBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.065, 2.35, 7),
      braceSolid ? mats.barkMat : mats.ghostPartMat
    );
    crossBar.rotation.z = Math.PI * 0.5;
    crossBar.position.set(0, 0.52, 0.12);
    g.add(crossBar);

    for (const bx of [-0.72, 0, 0.72]) {
      const kick = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.055, 1.05, 6),
        braceSolid ? mats.barkMat : mats.ghostPartMat
      );
      kick.position.set(bx, 0.34, 0.42);
      kick.rotation.x = 0.68;
      g.add(kick);
    }
  } else if (s.kind === 'torch_post') {
    const postSolid = s.complete || s.added.sticks > 0;
    // 3-Pole Lashed Tripod Perimeter Cresset Torch
    for (let p = 0; p < 3; p++) {
      const a = (p / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.048, 1.88, 6),
        postSolid ? mats.barkMat : mats.ghostPartMat
      );
      leg.position.set(Math.cos(a) * 0.14, 0.9, Math.sin(a) * 0.14);
      leg.rotation.z = Math.cos(a) * 0.14;
      leg.rotation.x = -Math.sin(a) * 0.14;
      leg.castShadow = postSolid;
      g.add(leg);
    }

    if (postSolid) {
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.028, 6, 10), mats.ropeMat);
      collar.rotation.x = Math.PI * 0.5;
      collar.position.y = 1.55;
      const pitchBundle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.08, 0.28, 8),
        mats.ropeMat
      );
      pitchBundle.position.y = 1.74;
      g.add(collar, pitchBundle);
    }

    if (s.complete && s.lit) {
      const outer = new THREE.Mesh(
        new THREE.ConeGeometry(0.2, 0.52, 7),
        new THREE.MeshBasicMaterial({ color: 0xff7818, transparent: true, opacity: 0.88 })
      );
      outer.position.y = 2.04;
      const inner = new THREE.Mesh(
        new THREE.ConeGeometry(0.1, 0.32, 6),
        new THREE.MeshBasicMaterial({ color: 0xffe878 })
      );
      inner.position.y = 1.98;
      g.add(outer, inner);

      light = new THREE.PointLight(0xff8528, 2.5, 15);
      light.position.set(0, 2.1, 0);
      g.add(light);
    }
  }

  return { group: g, light };
}

/**
 * Builds anatomical fusiform 3D Coastal Salmon with scale texture, dorsal/pectoral fins & swishing forked tail.
 */
export function createRealisticFishMesh(textures: ProceduralTextureSet): FishRigHandle {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    map: textures.fishScales,
    roughness: 0.24,
    metalness: 0.38,
  });
  const finMat = new THREE.MeshStandardMaterial({
    color: 0x2a454d,
    roughness: 0.5,
    side: THREE.DoubleSide,
  });

  // Fusiform sculpted fish body along Z (-Z nose, +Z tail)
  const bodyGeom = new THREE.SphereGeometry(0.15, 14, 10);
  bodyGeom.scale(0.62, 0.92, 2.45);
  const body = new THREE.Mesh(bodyGeom, bodyMat);
  g.add(body);

  // Dorsal & pectoral fins
  const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.18, 3), finMat);
  dorsal.scale.set(0.25, 1.0, 1.4);
  dorsal.position.set(0, 0.16, 0.02);
  dorsal.rotation.x = -0.35;
  g.add(dorsal);

  for (const sx of [-1, 1]) {
    const pec = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.08), finMat);
    pec.position.set(sx * 0.09, -0.06, -0.1);
    pec.rotation.y = sx * 0.5;
    pec.rotation.z = sx * -0.45;
    g.add(pec);
  }

  // Eyes
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0d1114 });
  for (const sx of [-0.068, 0.068]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), eyeMat);
    eye.position.set(sx, 0.03, -0.26);
    g.add(eye);
  }

  // Articulated Forked Caudal Tail Fin
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0, 0.34);
  for (const lobe of [-1, 1]) {
    const finLobe = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.2, 4), finMat);
    finLobe.scale.set(0.25, 1.0, 1.0);
    finLobe.rotation.x = Math.PI * 0.5 + lobe * 0.38;
    finLobe.position.set(0, lobe * 0.055, 0.08);
    tailPivot.add(finLobe);
  }
  g.add(tailPivot);

  return { group: g, tailPivot };
}

/**
 * Builds articulated anatomical 3D Boars (tusks + bristled mane), Sitka Stags (6-point antlers), and Forest Hares.
 */
export function createRealisticWildlifeMesh(
  kind: WildlifeEntity['kind'],
  textures: ProceduralTextureSet,
  boneMat: THREE.Material
): WildlifeRigHandle {
  const g = new THREE.Group();
  const legs: THREE.Object3D[] = [];

  const tintHex = kind === 'boar' ? 0x45372e : kind === 'deer' ? 0x8c6644 : 0x857a6b;
  const bodyMat = new THREE.MeshStandardMaterial({
    map: textures.hideFur,
    normalMap: textures.gloveNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: tintHex,
    roughness: 0.88,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b1715, roughness: 0.7 });

  if (kind === 'hare') {
    const haunch = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 10), bodyMat);
    haunch.scale.set(0.88, 0.92, 1.38);
    haunch.position.set(0, 0.21, 0.06);
    haunch.castShadow = true;

    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), bodyMat);
    chest.position.set(0, 0.24, -0.14);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), bodyMat);
    head.scale.set(0.85, 0.9, 1.25);
    head.position.set(0, 0.35, -0.25);

    const tail = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 6, 6),
      new THREE.MeshStandardMaterial({ color: 0xe6e1d6, roughness: 0.95 })
    );
    tail.position.set(0, 0.22, 0.3);

    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.24, 6), bodyMat);
      ear.scale.set(0.55, 1, 1);
      ear.position.set(sx * 0.048, 0.51, -0.22);
      ear.rotation.x = -0.18;
      ear.rotation.z = sx * -0.14;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), darkMat);
      eye.position.set(sx * 0.075, 0.37, -0.31);
      g.add(ear, eye);
    }
    g.add(haunch, chest, head, tail);
  } else if (kind === 'boar') {
    // Muscular humped wild boar barrel + dorsal mane + snout + ivory tusks
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.38, 12, 10), bodyMat);
    torso.scale.set(0.82, 0.88, 1.48);
    torso.position.set(0, 0.52, 0.04);
    torso.castShadow = true;

    const shoulderHump = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), bodyMat);
    shoulderHump.scale.set(0.8, 0.95, 0.95);
    shoulderHump.position.set(0, 0.62, -0.24);

    const mane = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.78), darkMat);
    mane.position.set(0, 0.82, -0.08);

    const head = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.52, 8), bodyMat);
    head.rotation.x = -Math.PI * 0.5 + 0.22;
    head.position.set(0, 0.52, -0.62);
    head.castShadow = true;

    const snoutDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.06, 8), darkMat);
    snoutDisc.rotation.x = Math.PI * 0.5 - 0.22;
    snoutDisc.position.set(0, 0.45, -0.86);

    for (const sx of [-1, 1]) {
      const tusk = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.16, 6), boneMat);
      tusk.position.set(sx * 0.1, 0.48, -0.76);
      tusk.rotation.z = sx * -0.42;
      tusk.rotation.x = 0.35;
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.14, 5), bodyMat);
      ear.position.set(sx * 0.15, 0.7, -0.48);
      ear.rotation.z = sx * -0.45;
      g.add(tusk, ear);
    }

    for (const lx of [-0.17, 0.17]) {
      for (const lz of [-0.32, 0.34]) {
        const legPivot = new THREE.Group();
        legPivot.position.set(lx, 0.38, lz);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.045, 0.4, 7), bodyMat);
        leg.position.y = -0.19;
        leg.castShadow = true;
        legPivot.add(leg);
        g.add(legPivot);
        legs.push(legPivot);
      }
    }

    g.add(torso, shoulderHump, mane, head, snoutDisc);
  } else {
    // Graceful Sitka Stag / Deer with neck, tapered muzzle & 6-point branched antlers
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 10), bodyMat);
    torso.scale.set(0.75, 0.85, 1.65);
    torso.position.set(0, 0.86, 0.05);
    torso.castShadow = true;

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 0.56, 8), bodyMat);
    neck.position.set(0, 1.18, -0.48);
    neck.rotation.x = 0.42;
    neck.castShadow = true;

    const head = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.44, 8), bodyMat);
    head.rotation.x = -Math.PI * 0.5 + 0.15;
    head.position.set(0, 1.42, -0.68);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.038, 6, 6), darkMat);
    nose.position.set(0, 1.38, -0.89);

    const whiteTail = new THREE.Mesh(
      new THREE.ConeGeometry(0.065, 0.18, 6),
      new THREE.MeshStandardMaterial({ color: 0xeae5da, roughness: 0.9 })
    );
    whiteTail.position.set(0, 0.94, 0.64);
    whiteTail.rotation.x = 2.4;

    // Branched Antler Rack + Ears
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.18, 5), bodyMat);
      ear.position.set(sx * 0.13, 1.48, -0.56);
      ear.rotation.z = sx * -0.68;

      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.024, 0.46, 6), boneMat);
      beam.position.set(sx * 0.12, 1.66, -0.56);
      beam.rotation.z = sx * -0.42;
      beam.rotation.x = -0.18;

      const tine1 = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.22, 5), boneMat);
      tine1.position.set(sx * 0.16, 1.68, -0.66);
      tine1.rotation.x = -0.65;
      const tine2 = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.2, 5), boneMat);
      tine2.position.set(sx * 0.22, 1.82, -0.54);
      tine2.rotation.z = sx * -0.2;
      g.add(ear, beam, tine1, tine2);
    }

    for (const lx of [-0.17, 0.17]) {
      for (const lz of [-0.38, 0.42]) {
        const legPivot = new THREE.Group();
        legPivot.position.set(lx, 0.72, lz);
        const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.042, 0.42, 7), bodyMat);
        upper.position.y = -0.19;
        const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.028, 0.38, 6), bodyMat);
        lower.position.y = -0.54;
        legPivot.add(upper, lower);
        g.add(legPivot);
        legs.push(legPivot);
      }
    }

    g.add(torso, neck, head, nose, whiteTail);
  }

  return { group: g, legs, bodyMat };
}

/**
 * Builds decaying, gruesome dead-human Zombies & Bloated Corpse Brutes while keeping bright HDR glowing eyes.
 */
export function createRealisticStalkerMesh(
  kind: StalkerEntity['kind'],
  textures: ProceduralTextureSet,
  mats: SharedObjectMaterials,
  variantSeed = 1
): StalkerRigHandle {
  const g = new THREE.Group();
  const isBrute = kind === 'pale_brute';
  const scale = isBrute ? 1.28 : 1.0;
  const tiltSign = variantSeed % 2 === 0 ? 1 : -1;

  // Clammy, necrotic veined corpse flesh
  const bodyMat = new THREE.MeshStandardMaterial({
    map: textures.zombieSkin,
    normalMap: textures.zombieSkinNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    color: isBrute ? 0x9aa392 : 0x8d9689,
    roughness: 0.56,
    metalness: 0.04,
  });

  // Glistening dark-crimson exposed muscle / necrotic wound cavity
  const necroticWoundMat = new THREE.MeshStandardMaterial({
    map: textures.zombieSkin,
    normalMap: textures.zombieSkinNormal,
    color: 0x4f1314,
    roughness: 0.28,
    metalness: 0.08,
  });

  // Varied grime-soaked shredded human passenger shirts / jackets & torn trousers
  const shirtPalette = [0x4c5863, 0x595347, 0x3b453b, 0x5c4747];
  const shirtColor = isBrute ? 0x2b302c : shirtPalette[Math.abs(variantSeed) % shirtPalette.length];
  const shirtMat = new THREE.MeshStandardMaterial({
    map: textures.tatteredCloth,
    normalMap: textures.gloveNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    color: shirtColor,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    map: textures.tatteredCloth,
    normalMap: textures.gloveNormal,
    color: isBrute ? 0x22262b : 0x28323d,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x161412,
    roughness: 0.96,
  });
  const darkCavityMat = new THREE.MeshBasicMaterial({ color: 0x0b0708 });

  // Signature bright HDR glowing zombie eyes (preserved & enhanced with outer iris halo!)
  const eyeCoreMat = new THREE.MeshBasicMaterial({
    color: isBrute ? 0xffbb48 : 0xe4f9ff,
  });
  const eyeHaloMat = new THREE.MeshBasicMaterial({
    color: isBrute ? 0xff6a14 : 0x6ad4ff,
    transparent: true,
    opacity: 0.48,
  });

  // --------------------------------------------------------------------------
  // 1. Rotting Human Torso, Shredded Shirt/Jacket & Exposed Ribcage Cavity
  // --------------------------------------------------------------------------
  const chestCore = new THREE.Mesh(
    new THREE.CylinderGeometry(isBrute ? 0.25 : 0.2, isBrute ? 0.21 : 0.16, 0.52, 12),
    bodyMat
  );
  chestCore.scale.set(1.18, 1.0, 0.76);
  chestCore.position.set(0, 1.24, -0.02);
  chestCore.rotation.x = 0.18;
  chestCore.castShadow = true;
  g.add(chestCore);

  // Torn open shirt/jacket shell wrapping shoulders & back (ripped open in front!)
  const tornShirt = new THREE.Mesh(
    new THREE.CylinderGeometry(
      isBrute ? 0.265 : 0.212,
      isBrute ? 0.23 : 0.18,
      0.48,
      12,
      1,
      true,
      0.55,
      Math.PI * 1.65
    ),
    shirtMat
  );
  tornShirt.scale.set(1.18, 1.0, 0.78);
  tornShirt.position.set(0, 1.25, -0.02);
  tornShirt.rotation.x = 0.18;
  tornShirt.castShadow = true;
  g.add(tornShirt);

  // Hanging shredded shirt tatters around waist & chest
  for (let t = 0; t < 5; t++) {
    const ang = 0.7 + (t / 4) * Math.PI * 1.5;
    const tatter = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.24), shirtMat);
    tatter.position.set(Math.sin(ang) * 0.21, 0.97, Math.cos(ang) * 0.15);
    tatter.rotation.y = ang;
    tatter.rotation.x = 0.12;
    g.add(tatter);
  }

  // Glistening sunken necrotic chest/stomach wound + exposed white human ribs & clavicles!
  const woundPatch = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 8), necroticWoundMat);
  woundPatch.scale.set(0.95, 1.25, 0.45);
  woundPatch.position.set(0.02, 1.18, -0.13);
  g.add(woundPatch);

  for (let r = 0; r < 4; r++) {
    for (const sx of [-1, 1]) {
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(0.095 - r * 0.008, 0.011, 5, 8, Math.PI * 0.65),
        mats.boneMat
      );
      rib.position.set(sx * 0.045, 1.31 - r * 0.065, -0.11);
      rib.rotation.x = Math.PI * 0.5 + 0.2;
      rib.rotation.z = sx > 0 ? -0.4 : Math.PI - 0.65;
      g.add(rib);
    }
  }

  // Exposed human collarbones (clavicles) & gaunt neck tendons
  for (const sx of [-1, 1]) {
    const clavicle = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.16, 6), mats.boneMat);
    clavicle.rotation.z = Math.PI * 0.5 - sx * 0.18;
    clavicle.position.set(sx * 0.09, 1.47, -0.11);
    g.add(clavicle);
  }

  // Emaciated sunken abdomen + protruding dorsal spine vertebrae
  const gut = new THREE.Mesh(
    new THREE.CylinderGeometry(isBrute ? 0.2 : 0.145, isBrute ? 0.21 : 0.165, 0.28, 10),
    isBrute ? necroticWoundMat : bodyMat
  );
  gut.scale.set(1.12, 1.0, 0.78);
  gut.position.set(0, 0.94, 0.02);
  g.add(gut);

  for (let v = 0; v < 6; v++) {
    const vert = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.032, 0.035), mats.boneMat);
    vert.position.set(0, 1.0 + v * 0.085, 0.13 - v * 0.022);
    g.add(vert);
  }

  // Pelvis in mud-caked trousers + leather belt
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.17, 0.2, 10), pantsMat);
  pelvis.scale.set(1.12, 1.0, 0.82);
  pelvis.position.set(0, 0.78, 0.04);
  const belt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.04, 10),
    new THREE.MeshStandardMaterial({ color: 0x1a1512, roughness: 0.7 })
  );
  belt.scale.set(1.13, 1.0, 0.83);
  belt.position.set(0, 0.86, 0.04);
  g.add(pelvis, belt);

  // Bloated Brute Zombie extra gross details: blister pustules & embedded fuselage shrapnel!
  if (isBrute) {
    const pustuleMat = new THREE.MeshStandardMaterial({
      color: 0xc98a2c,
      emissive: 0x4a2204,
      roughness: 0.25,
    });
    for (const [px, py, pz, pr] of [
      [-0.18, 1.44, 0.06, 0.055],
      [-0.24, 1.36, 0.02, 0.042],
      [0.19, 1.38, 0.08, 0.048],
    ] as const) {
      const boil = new THREE.Mesh(new THREE.SphereGeometry(pr, 8, 8), pustuleMat);
      boil.position.set(px, py, pz);
      g.add(boil);
    }
    // Jagged aircraft metal shard impaled in shoulder
    const shrapnel = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.34, 0.12), mats.steelMat);
    shrapnel.position.set(0.24, 1.54, -0.02);
    shrapnel.rotation.set(0.25, 0.4, -0.48);
    g.add(shrapnel);
  }

  // --------------------------------------------------------------------------
  // 2. Decayed Human Corpse Head, Sunken Sockets, Glowing Eyes & Hinged Slack Jaw
  // --------------------------------------------------------------------------
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.075, 0.14, 8), bodyMat);
  neck.position.set(0, 1.53, -0.08);
  neck.rotation.x = 0.22;
  neck.rotation.z = tiltSign * 0.14;
  g.add(neck);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.62, -0.11);
  headPivot.rotation.z = tiltSign * 0.22; // Creepy broken-neck tilt!

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 12), bodyMat);
  cranium.scale.set(0.9, 1.06, 1.05);
  cranium.position.set(0, 0.04, 0);
  cranium.castShadow = true;
  headPivot.add(cranium);

  // Gaunt human cheekbones, sunken brow & rotted nasal cavity
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.034, 0.07), bodyMat);
  brow.position.set(0, 0.055, -0.115);
  const cheekbones = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.042, 0.08), bodyMat);
  cheekbones.position.set(0, -0.015, -0.105);
  const noseHole = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.04, 3), darkCavityMat);
  noseHole.position.set(0, -0.008, -0.145);
  const upperTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.022, 0.03), mats.boneMat);
  upperTeeth.position.set(0, -0.052, -0.128);
  headPivot.add(brow, cheekbones, noseHole, upperTeeth);

  // Patchy stringy corpse hair strands on scalp
  for (let h = 0; h < 6; h++) {
    const ha = -2.2 + h * 0.85;
    const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.018, 0.16, 5), hairMat);
    strand.position.set(Math.sin(ha) * 0.12, 0.11, Math.cos(ha) * 0.11 + 0.03);
    strand.rotation.z = -Math.sin(ha) * 0.55;
    strand.rotation.x = Math.cos(ha) * 0.45;
    headPivot.add(strand);
  }

  // Deep dark eye sockets + BRIGHT GLOWING ZOMBIE EYES!
  for (const ex of [-0.048, 0.048]) {
    const socket = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 8), darkCavityMat);
    socket.position.set(ex, 0.024, -0.122);
    const eyeCore = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), eyeCoreMat);
    eyeCore.position.set(ex, 0.024, -0.138);
    const eyeHalo = new THREE.Mesh(new THREE.SphereGeometry(0.031, 8, 8), eyeHaloMat);
    eyeHalo.position.set(ex, 0.024, -0.136);
    headPivot.add(socket, eyeHalo, eyeCore);
  }

  // Hinged Slack Lower Jaw with Dark Throat Cavity & Crooked Lower Teeth
  const jawPivot = new THREE.Group();
  jawPivot.position.set(0, -0.045, -0.05);
  const jawBone = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.065, 0.12), bodyMat);
  jawBone.position.set(0, -0.038, -0.045);
  const mouthCavity = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.045, 0.08), necroticWoundMat);
  mouthCavity.position.set(0, -0.015, -0.045);
  const lowerTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.02, 0.025), mats.boneMat);
  lowerTeeth.position.set(0, 0.002, -0.088);
  jawPivot.add(jawBone, mouthCavity, lowerTeeth);
  jawPivot.rotation.x = 0.34; // Hanging slack open!
  headPivot.add(jawPivot);

  g.add(headPivot);

  // --------------------------------------------------------------------------
  // 3. Dead-Human Reaching Arms (Tattered Sleeves + Gnarled Human Zombie Hands)
  // --------------------------------------------------------------------------
  const buildZombieArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.27, 1.41, -0.04);

    // Torn shirt shoulder sleeve
    const sleeve = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.062, 0.22, 8, 1, true),
      shirtMat
    );
    sleeve.position.set(side * 0.02, -0.09, -0.01);
    sleeve.rotation.z = side * -0.1;

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.045, 0.36, 8), bodyMat);
    upper.position.set(side * 0.02, -0.16, -0.02);
    upper.rotation.z = side * -0.1;
    upper.castShadow = true;

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.034, 0.38, 8), bodyMat);
    forearm.position.set(side * 0.035, -0.47, -0.11);
    forearm.rotation.x = 0.36;
    forearm.castShadow = true;

    // Gnarled reaching human corpse hand (palm + thumb + 4 crooked necrotic fingers)
    const handGroup = new THREE.Group();
    handGroup.position.set(side * 0.04, -0.66, -0.18);
    handGroup.rotation.x = 0.35;
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.072, 0.024), bodyMat);
    handGroup.add(palm);

    const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.055, 5), bodyMat);
    thumb.position.set(side * -0.038, -0.015, -0.015);
    thumb.rotation.z = side * 0.55;
    handGroup.add(thumb);

    for (let f = 0; f < 4; f++) {
      const fx = -0.024 + f * 0.016;
      const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0085, 0.072, 5), bodyMat);
      finger.position.set(fx, -0.062, -0.018);
      finger.rotation.x = 0.48 + (f % 2) * 0.14;
      handGroup.add(finger);
    }

    pivot.add(sleeve, upper, forearm, handGroup);
    return pivot;
  };

  const leftArm = buildZombieArm(-1);
  const rightArm = buildZombieArm(1);

  // --------------------------------------------------------------------------
  // 4. Asymmetric Torn-Trouser Zombie Legs (One Torn Knee + Exposed Shin Bone + Single Shoe)
  // --------------------------------------------------------------------------
  const buildZombieLeg = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.135, 0.74, 0.04);

    // Upper trouser thigh
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.066, 0.4, 9), pantsMat);
    thigh.position.set(0, -0.18, -0.02);
    thigh.rotation.x = 0.14;
    thigh.castShadow = true;
    pivot.add(thigh);

    if (side === -1) {
      // Left leg: pant ripped at knee -> decayed bare zombie shin + exposed white tibia bone!
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.038, 0.4, 8), bodyMat);
      shin.position.set(0, -0.52, 0.02);
      shin.rotation.x = -0.12;
      shin.castShadow = true;
      const tibia = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.18, 6), mats.boneMat);
      tibia.position.set(0, -0.5, -0.032);
      const bareFoot = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.045, 0.17), bodyMat);
      bareFoot.position.set(0, -0.72, -0.03);
      pivot.add(shin, tibia, bareFoot);
    } else {
      // Right leg: muddy torn pant cuff + dark scuffed passenger shoe
      const pantShin = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.056, 0.38, 8), pantsMat);
      pantShin.position.set(0, -0.51, 0.01);
      pantShin.rotation.x = -0.1;
      pantShin.castShadow = true;
      const shoe = new THREE.Mesh(
        new THREE.BoxGeometry(0.092, 0.06, 0.19),
        new THREE.MeshStandardMaterial({ color: 0x191817, roughness: 0.85 })
      );
      shoe.position.set(0, -0.71, -0.035);
      pivot.add(pantShin, shoe);
    }

    return pivot;
  };

  const leftLeg = buildZombieLeg(-1);
  const rightLeg = buildZombieLeg(1);

  const fireMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.46, 1.42, 8),
    new THREE.MeshBasicMaterial({ color: 0xff6e14, transparent: true, opacity: 0.82 })
  );
  fireMesh.position.y = 1.15;
  fireMesh.visible = false;

  g.add(leftArm, rightArm, leftLeg, rightLeg, fireMesh);
  g.scale.setScalar(scale);

  return {
    group: g,
    headPivot,
    jawPivot,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    fireMesh,
    bodyMat,
  };
}

/**
 * Builds the weathered reinforced-concrete Coastal WWII / Research Bunker at BUNKER_SITE (marked on GPS!).
 */
export function buildCoastalBunker(
  mats: SharedObjectMaterials
): { group: THREE.Group; bunkerLight: THREE.PointLight } {
  const g = new THREE.Group();
  const groundY = getTerrainHeight(BUNKER_SITE.x, BUNKER_SITE.z);

  const concreteMat = new THREE.MeshStandardMaterial({
    map: mats.stoneMat.map,
    normalMap: mats.stoneMat.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    color: 0x626764,
    roughness: 0.92,
  });
  const rustSteelMat = new THREE.MeshStandardMaterial({
    map: mats.steelMat.map,
    normalMap: mats.steelMat.normalMap,
    color: 0x4b3328,
    roughness: 0.62,
    metalness: 0.72,
  });

  // Floor pad + Left/Right/Back bunker walls + Sloped overhang blast roof
  const floor = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.35, 5.4), concreteMat);
  floor.position.set(0, 0.05, 0.4);
  floor.receiveShadow = true;

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(5.4, 2.7, 0.65), concreteMat);
  backWall.position.set(0, 1.35, -2.0);
  backWall.castShadow = true;

  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.7, 4.8), concreteMat);
  leftWall.position.set(-2.36, 1.35, 0.1);
  leftWall.castShadow = true;

  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.7, 4.8), concreteMat);
  rightWall.position.set(2.36, 1.35, 0.1);
  rightWall.castShadow = true;

  // Front doorway lintel + side piers (leaving 2.1m wide open entrance at z = +2.4)
  for (const sx of [-1.58, 1.58]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.5, 0.55), concreteMat);
    pier.position.set(sx, 1.25, 2.4);
    pier.castShadow = true;
    g.add(pier);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.55, 0.72), concreteMat);
  lintel.position.set(0, 2.45, 2.45);
  lintel.castShadow = true;

  const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.48, 5.6), concreteMat);
  roofSlab.position.set(0, 2.82, 0.25);
  roofSlab.castShadow = true;
  roofSlab.receiveShadow = true;

  // Mossy turf cap on bunker roof blending into forest hillside
  const mossRoof = new THREE.Mesh(
    new THREE.BoxGeometry(5.6, 0.22, 4.8),
    new THREE.MeshStandardMaterial({ color: 0x2b4222, roughness: 0.96 })
  );
  mossRoof.position.set(0, 3.12, 0.05);
  g.add(floor, backWall, leftWall, rightWall, lintel, roofSlab, mossRoof);

  // Heavy Rusted Armored Blast Door swung ajar + Locking Wheel
  const blastDoor = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.08, 0.12), rustSteelMat);
  blastDoor.position.set(-1.35, 1.12, 2.95);
  blastDoor.rotation.y = -0.82;
  blastDoor.castShadow = true;
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 6, 12), rustSteelMat);
  wheel.position.set(0.25, 0, 0.09);
  blastDoor.add(wheel);
  g.add(blastDoor);

  // Stacked Sandbag Parapet flanking bunker approach
  for (const sx of [-2.4, 2.4]) {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 2; col++) {
        const bag = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), mats.ropeMat);
        bag.scale.set(1.45, 0.58, 0.85);
        bag.position.set(sx + (col - 0.5) * 0.58, 0.22 + row * 0.24, 3.35);
        bag.castShadow = true;
        g.add(bag);
      }
    }
  }

  // Flickering Red Emergency Bunker Cage-Light overhead
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b24 })
  );
  bulb.position.set(0, 2.42, 0.9);
  g.add(bulb);

  const bunkerLight = new THREE.PointLight(0xff2e1c, 3.2, 16);
  bunkerLight.position.set(0, 2.25, 1.1);
  g.add(bunkerLight);

  g.position.set(BUNKER_SITE.x, groundY - 0.15, BUNKER_SITE.z);
  return { group: g, bunkerLight };
}

/**
 * Builds a detached tumbling 3D zombie arm or head gib (tasteful dark necrotic cap, teen-rated).
 */
export function createDetachedZombieGibMesh(
  kind: 'arm' | 'head',
  isBrute: boolean,
  textures: ProceduralTextureSet
): THREE.Group {
  const g = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({
    map: textures.zombieSkin,
    normalMap: textures.zombieSkinNormal,
    color: 0x8a9386,
    roughness: 0.58,
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: 0x4a1112,
    roughness: 0.35,
  });

  if (kind === 'head') {
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 10), skinMat);
    skull.scale.set(0.9, 1.05, 1.05);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.065, 0.12), skinMat);
    jaw.position.set(0, -0.09, -0.04);
    const neckCap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 8), capMat);
    neckCap.position.y = -0.13;
    g.add(skull, jaw, neckCap);
  } else {
    const sleeve = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.056, 0.18, 7),
      new THREE.MeshStandardMaterial({ map: textures.tatteredCloth, color: 0x454e54, roughness: 0.9 })
    );
    sleeve.position.y = 0.18;
    const stump = new THREE.Mesh(new THREE.SphereGeometry(0.055, 7, 7), capMat);
    stump.position.y = 0.27;
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.034, 0.36, 7), skinMat);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.085, 0.025), skinMat);
    hand.position.y = -0.22;
    g.add(sleeve, stump, forearm, hand);
  }

  if (isBrute) g.scale.setScalar(1.28);
  return g;
}
