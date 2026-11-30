import * as THREE from 'three';
import {
  BlueprintKind,
  DroppedItem,
  FishEntity,
  PlayerState,
  ProjectileEntity,
  StalkerEntity,
  StructureEntity,
  TreeEntity,
  WildlifeEntity,
} from '../types';
import {
  CRASH_SITE,
  createIslandTerrainGeometry,
  getTerrainHeight,
} from '../world/terrain';
import { WorldSimState } from '../sim/worldEntities';
import { ProceduralTextureSet } from './textures';

interface WoodChipParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

export class IslandWorldRenderer {
  public readonly root = new THREE.Group();
  private readonly textures: ProceduralTextureSet;

  // Instanced static forest
  private pineTrunkInst!: THREE.InstancedMesh;
  private pineCrownLowInst!: THREE.InstancedMesh;
  private pineCrownTopInst!: THREE.InstancedMesh;
  private palmTrunkInst!: THREE.InstancedMesh;
  private palmCrownInst!: THREE.InstancedMesh;
  private treeToInstance = new Map<number, { isPalm: boolean; idx: number }>();
  private dynamicTreeMeshes = new Map<number, { root: THREE.Group; pivot: THREE.Group; trunk: THREE.Group }>();

  // Entity mesh maps
  private dropMeshes = new Map<number, THREE.Group>();
  private structureMeshes = new Map<number, { group: THREE.Group; light?: THREE.PointLight; lastHash: string }>();
  private fishMeshes = new Map<number, THREE.Group>();
  private wildlifeMeshes = new Map<number, THREE.Group>();
  private stalkerMeshes = new Map<number, {
    group: THREE.Group;
    leftArm: THREE.Mesh;
    rightArm: THREE.Mesh;
    leftLeg: THREE.Mesh;
    rightLeg: THREE.Mesh;
    fireMesh: THREE.Mesh;
    bodyMat: THREE.MeshStandardMaterial;
  }>();
  private projectileMeshes = new Map<number, THREE.Group>();

  // Wreckage smoke & beacon
  private smokePlume: THREE.Mesh[] = [];
  private beaconLight!: THREE.PointLight;
  private crashFireLight!: THREE.PointLight;

  // Blueprint placement preview
  private readonly previewGroup = new THREE.Group();
  private previewKind: BlueprintKind | null = null;
  private readonly previewMatValid = new THREE.MeshBasicMaterial({
    color: 0x6be6ff,
    wireframe: true,
    transparent: true,
    opacity: 0.72,
  });
  private readonly previewMatInvalid = new THREE.MeshBasicMaterial({
    color: 0xff4035,
    wireframe: true,
    transparent: true,
    opacity: 0.72,
  });

  // Fishing bobber & line
  private readonly bobberMesh: THREE.Group;
  private readonly fishingLine: THREE.Line;

  // Wood chip particles
  private readonly woodChips: WoodChipParticle[] = [];

  // Shared materials
  private readonly barkMat: THREE.MeshStandardMaterial;
  private readonly pineMat: THREE.MeshStandardMaterial;
  private readonly spruceMat: THREE.MeshStandardMaterial;
  private readonly palmLeafMat: THREE.MeshStandardMaterial;
  private readonly resinMat: THREE.MeshStandardMaterial;
  private readonly logEndMat: THREE.MeshStandardMaterial;
  private readonly stoneMat: THREE.MeshStandardMaterial;
  private readonly ghostPartMat: THREE.MeshBasicMaterial;

  constructor(world: WorldSimState, textures: ProceduralTextureSet) {
    this.textures = textures;

    this.barkMat = new THREE.MeshStandardMaterial({
      map: textures.bark,
      roughness: 0.92,
    });
    this.logEndMat = new THREE.MeshStandardMaterial({
      map: textures.woodEnd,
      roughness: 0.85,
    });
    this.pineMat = new THREE.MeshStandardMaterial({
      color: 0x1e331e,
      roughness: 0.88,
    });
    this.spruceMat = new THREE.MeshStandardMaterial({
      color: 0x172b21,
      roughness: 0.9,
    });
    this.palmLeafMat = new THREE.MeshStandardMaterial({
      color: 0x2f4b23,
      roughness: 0.85,
    });
    this.resinMat = new THREE.MeshStandardMaterial({
      color: 0xd98a2b,
      emissive: 0x452205,
      roughness: 0.28,
      metalness: 0.05,
    });
    this.stoneMat = new THREE.MeshStandardMaterial({
      color: 0x5c6166,
      roughness: 0.88,
      metalness: 0.08,
    });
    this.ghostPartMat = new THREE.MeshBasicMaterial({
      color: 0x8beeff,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
    });

    // 1. Terrain Mesh
    const terrainGeom = createIslandTerrainGeometry(420, 220);
    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.terrainDetail,
      roughness: 0.92,
      metalness: 0.04,
    });
    const terrainMesh = new THREE.Mesh(terrainGeom, terrainMat);
    terrainMesh.receiveShadow = true;
    this.root.add(terrainMesh);

    // 2. Instanced Coastal Boulders & Deep-Woods Bone Effigies
    this.buildBouldersAndEffigies(world);

    // 3. Smoking 3D Aircraft Fuselage Wreckage
    this.buildCrashWreckage();

    // 4. Instanced Forest Trees
    this.buildInstancedForest(world);

    // 5. Fishing Bobber + Monofilament Line
    this.bobberMesh = new THREE.Group();
    const bobTop = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xff2e24 })
    );
    const bobBot = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xf4f7fa })
    );
    bobBot.position.y = -0.07;
    const ripple = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.34, 16),
      new THREE.MeshBasicMaterial({
        color: 0xd9f4ff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.65,
      })
    );
    ripple.rotation.x = -Math.PI / 2;
    this.bobberMesh.add(bobTop, bobBot, ripple);
    this.bobberMesh.visible = false;
    this.root.add(this.bobberMesh);

    const lineGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    this.fishingLine = new THREE.Line(
      lineGeom,
      new THREE.LineBasicMaterial({ color: 0xdcebf7, transparent: true, opacity: 0.72 })
    );
    this.fishingLine.frustumCulled = false;
    this.fishingLine.visible = false;
    this.root.add(this.fishingLine);

    this.previewGroup.visible = false;
    this.root.add(this.previewGroup);
  }

  private buildBouldersAndEffigies(world: WorldSimState): void {
    const bGeom = new THREE.DodecahedronGeometry(1.0, 1);
    const bInst = new THREE.InstancedMesh(bGeom, this.stoneMat, world.boulders.length);
    bInst.castShadow = true;
    bInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    world.boulders.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(b.yaw * 0.3, b.yaw, 0.15);
      dummy.scale.set(b.scale * 1.2, b.scale * 0.78, b.scale);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
    });
    bInst.instanceMatrix.needsUpdate = true;
    this.root.add(bInst);

    // Eerie Sons-of-the-Forest Bone/Skull Stick Effigies in the treeline
    const boneMat = new THREE.MeshStandardMaterial({ color: 0xd4cbb8, roughness: 0.75 });
    const ragMat = new THREE.MeshStandardMaterial({ color: 0x6e1f19, roughness: 0.9, side: THREE.DoubleSide });
    for (const ef of world.effigies) {
      const g = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 2.5, 6), this.barkMat);
      post.position.y = 1.2;
      post.castShadow = true;
      const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1.3, 6), this.barkMat);
      cross.position.y = 1.85;
      cross.rotation.z = Math.PI * 0.46;
      const skull = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 1), boneMat);
      skull.position.y = 2.48;
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.65), ragMat);
      cloth.position.set(0.28, 1.55, 0);
      g.add(post, cross, skull, cloth);
      g.position.set(ef.x, ef.y, ef.z);
      g.rotation.y = ef.yaw;
      this.root.add(g);
    }
  }

  private buildCrashWreckage(): void {
    const g = new THREE.Group();
    const groundY = getTerrainHeight(CRASH_SITE.x, CRASH_SITE.z);

    const fuseMat = new THREE.MeshStandardMaterial({
      map: this.textures.fuselageMetal,
      roughness: 0.52,
      metalness: 0.58,
    });
    const darkInteriorMat = new THREE.MeshStandardMaterial({
      color: 0x15171a,
      roughness: 0.9,
    });

    // Main torn fuselage barrel
    const cabin = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.58, 11.5, 18), fuseMat);
    cabin.rotation.x = Math.PI / 2 - 0.08;
    cabin.rotation.z = 0.14;
    cabin.position.set(0, 1.38, 0);
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    g.add(cabin);

    // Nose cone half-buried in sand
    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.62, 3.2, 18), fuseMat);
    nose.rotation.x = -Math.PI / 2 - 0.08;
    nose.position.set(-0.2, 1.05, -6.9);
    nose.castShadow = true;
    g.add(nose);

    // Dark cockpit windshield glass on wreckage
    const noseGlass = new THREE.Mesh(
      new THREE.BoxGeometry(1.85, 0.55, 1.2),
      new THREE.MeshStandardMaterial({ color: 0x111a24, roughness: 0.2, metalness: 0.8 })
    );
    noseGlass.position.set(-0.1, 1.85, -5.2);
    g.add(noseGlass);

    // Torn aft bulkhead opening + vertical tail stabilizer nearby
    const aftHole = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.48, 0.3, 16), darkInteriorMat);
    aftHole.rotation.x = Math.PI / 2;
    aftHole.position.set(0.15, 1.5, 5.7);
    g.add(aftHole);

    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.6, 2.4), fuseMat);
    tailFin.position.set(0.35, 3.1, 4.7);
    tailFin.rotation.z = 0.18;
    tailFin.castShadow = true;
    g.add(tailFin);

    // Broken Starboard Wing + Burning Turboprop Engine
    const rightWing = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.2, 2.0), fuseMat);
    rightWing.position.set(4.3, 0.92, -0.5);
    rightWing.rotation.z = -0.19;
    rightWing.rotation.y = -0.12;
    rightWing.castShadow = true;
    g.add(rightWing);

    const leftWingStub = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 1.9), fuseMat);
    leftWingStub.position.set(-2.6, 1.48, 0.2);
    leftWingStub.rotation.z = 0.22;
    leftWingStub.castShadow = true;
    g.add(leftWingStub);

    const enginePod = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.42, 2.4, 12), darkInteriorMat);
    enginePod.rotation.x = Math.PI / 2;
    enginePod.position.set(3.8, 0.72, -1.1);
    g.add(enginePod);

    // Glowing Wreckage Fire & Towering Smoke Column (Island Landmark!)
    for (let i = 0; i < 4; i++) {
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.45 - i * 0.07, 1.1 + i * 0.25, 7),
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? 0xff5e14 : 0xffbe2e,
          transparent: true,
          opacity: 0.85,
        })
      );
      flame.position.set(3.8 + (i - 1.5) * 0.22, 1.2 + i * 0.15, -1.1);
      g.add(flame);
    }

    for (let i = 0; i < 14; i++) {
      const smoke = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.65 + i * 0.28, 1),
        new THREE.MeshBasicMaterial({
          color: i < 3 ? 0x2a2420 : 0x1c1e21,
          transparent: true,
          opacity: Math.max(0.08, 0.55 - i * 0.034),
        })
      );
      smoke.position.set(3.8, 2.0 + i * 2.1, -1.1);
      g.add(smoke);
      this.smokePlume.push(smoke);
    }

    this.crashFireLight = new THREE.PointLight(0xff6b1a, 3.8, 22);
    this.crashFireLight.position.set(4.0, 2.2, -1.1);
    g.add(this.crashFireLight);

    // Emergency Tail Strobe Beacon
    const beaconBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2218 })
    );
    beaconBulb.position.set(0.05, 4.85, 4.9);
    g.add(beaconBulb);

    this.beaconLight = new THREE.PointLight(0xff1e14, 2.5, 16);
    this.beaconLight.position.copy(beaconBulb.position);
    g.add(this.beaconLight);

    g.position.set(CRASH_SITE.x, groundY, CRASH_SITE.z);
    g.rotation.y = 0.22;
    this.root.add(g);
  }

  private buildInstancedForest(world: WorldSimState): void {
    const pines = world.trees.filter((t) => t.species !== 'palm');
    const palms = world.trees.filter((t) => t.species === 'palm');

    const pineTrunkGeom = new THREE.CylinderGeometry(0.24, 0.42, 10.5, 7);
    pineTrunkGeom.translate(0, 5.25, 0);
    const pineCrownLowGeom = new THREE.ConeGeometry(2.65, 6.2, 8);
    pineCrownLowGeom.translate(0, 6.4, 0);
    const pineCrownTopGeom = new THREE.ConeGeometry(1.9, 5.4, 8);
    pineCrownTopGeom.translate(0, 9.8, 0);

    this.pineTrunkInst = new THREE.InstancedMesh(pineTrunkGeom, this.barkMat, Math.max(1, pines.length));
    this.pineCrownLowInst = new THREE.InstancedMesh(pineCrownLowGeom, this.pineMat, Math.max(1, pines.length));
    this.pineCrownTopInst = new THREE.InstancedMesh(pineCrownTopGeom, this.spruceMat, Math.max(1, pines.length));

    this.pineTrunkInst.castShadow = true;
    this.pineTrunkInst.receiveShadow = true;
    this.pineCrownLowInst.castShadow = true;
    this.pineCrownTopInst.castShadow = true;

    const dummy = new THREE.Object3D();
    pines.forEach((t, idx) => {
      this.treeToInstance.set(t.id, { isPalm: false, idx });
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0, (t.id * 1.7) % (Math.PI * 2), 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      this.pineTrunkInst.setMatrixAt(idx, dummy.matrix);
      this.pineCrownLowInst.setMatrixAt(idx, dummy.matrix);
      this.pineCrownTopInst.setMatrixAt(idx, dummy.matrix);
    });

    const palmTrunkGeom = new THREE.CylinderGeometry(0.18, 0.31, 7.8, 7);
    palmTrunkGeom.translate(0, 3.9, 0);
    const palmCrownGeom = new THREE.ConeGeometry(2.4, 1.8, 7);
    palmCrownGeom.translate(0, 7.9, 0);
    this.palmTrunkInst = new THREE.InstancedMesh(palmTrunkGeom, this.barkMat, Math.max(1, palms.length));
    this.palmCrownInst = new THREE.InstancedMesh(palmCrownGeom, this.palmLeafMat, Math.max(1, palms.length));
    this.palmTrunkInst.castShadow = true;
    this.palmCrownInst.castShadow = true;

    palms.forEach((t, idx) => {
      this.treeToInstance.set(t.id, { isPalm: true, idx });
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0.08, (t.id * 2.3) % (Math.PI * 2), 0.05);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      this.palmTrunkInst.setMatrixAt(idx, dummy.matrix);
      this.palmCrownInst.setMatrixAt(idx, dummy.matrix);
    });

    this.root.add(
      this.pineTrunkInst,
      this.pineCrownLowInst,
      this.pineCrownTopInst,
      this.palmTrunkInst,
      this.palmCrownInst
    );
  }

  public spawnWoodChipBurst(x: number, y: number, z: number): void {
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.04, 0.12),
        this.logEndMat
      );
      m.position.set(x, y, z);
      this.root.add(m);
      this.woodChips.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 4.2,
        vy: 1.5 + Math.random() * 2.8,
        vz: (Math.random() - 0.5) * 4.2,
        life: 0.65,
      });
    }
  }

  public updateBlueprintPreview(
    kind: BlueprintKind | null,
    x: number,
    z: number,
    yaw: number,
    valid: boolean
  ): void {
    if (!kind) {
      this.previewGroup.visible = false;
      return;
    }

    if (this.previewKind !== kind) {
      this.previewKind = kind;
      while (this.previewGroup.children.length > 0) {
        this.previewGroup.remove(this.previewGroup.children[0]);
      }
      const mesh = this.createBlueprintPreviewMesh(kind);
      this.previewGroup.add(mesh);
    }

    const mat = valid ? this.previewMatValid : this.previewMatInvalid;
    this.previewGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.material = mat;
      }
    });

    this.previewGroup.visible = true;
    this.previewGroup.position.set(x, getTerrainHeight(x, z), z);
    this.previewGroup.rotation.y = -yaw;
  }

  private createBlueprintPreviewMesh(kind: BlueprintKind): THREE.Group {
    const g = new THREE.Group();
    if (kind === 'campfire') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.14, 8, 12), this.previewMatValid);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.12;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.85, 6), this.previewMatValid);
      cone.position.y = 0.45;
      g.add(ring, cone);
    } else if (kind === 'shelter') {
      const roofL = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.12, 2.6), this.previewMatValid);
      roofL.position.set(-0.62, 1.05, 0);
      roofL.rotation.z = 0.78;
      const roofR = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.12, 2.6), this.previewMatValid);
      roofR.position.set(0.62, 1.05, 0);
      roofR.rotation.z = -0.78;
      g.add(roofL, roofR);
    } else if (kind === 'stakes') {
      for (let i = -1.5; i <= 1.5; i += 1) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.85, 6), this.previewMatValid);
        spike.position.set(i * 0.55, 0.72, 0);
        spike.rotation.x = -0.58; // Angled outward!
        g.add(spike);
      }
    } else {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.8, 6), this.previewMatValid);
      post.position.y = 0.9;
      g.add(post);
    }
    return g;
  }

  public update(
    world: WorldSimState,
    player: PlayerState,
    rodTipWorld: THREE.Vector3 | null,
    elapsed: number,
    dt: number
  ): void {
    // 1. Animate Wreckage Smoke & Strobe Beacon
    this.smokePlume.forEach((s, i) => {
      const drift = Math.sin(elapsed * 0.8 + i * 0.65) * (0.25 + i * 0.18);
      s.position.x = 3.8 + drift + i * 0.25;
      s.position.z = -1.1 - i * 0.18;
      s.rotation.y += dt * 0.25;
    });
    this.beaconLight.intensity = Math.sin(elapsed * 5.5) > 0.5 ? 4.2 : 0.1;
    this.crashFireLight.intensity = 3.4 + Math.sin(elapsed * 19.0) * 0.85;

    // 2. Wood Chip Particles
    for (let i = this.woodChips.length - 1; i >= 0; i--) {
      const p = this.woodChips[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.root.remove(p.mesh);
        this.woodChips.splice(i, 1);
        continue;
      }
      p.vy -= 12 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += dt * 9;
    }

    // 3. Sync Chopped / Falling / Stump Trees
    this.syncDamagedAndFallingTrees(world);

    // 4. Sync World Drops & Crash Luggage
    this.syncDrops(world.drops);

    // 5. Sync Snap-Built Structures & Campfires
    this.syncStructures(world.structures, elapsed);

    // 6. Sync Swimming Fish & Fishing Bobber/Line
    this.syncFishAndBobber(world, player, rodTipWorld, elapsed);

    // 7. Sync Forest Wildlife
    this.syncWildlife(world.wildlife, elapsed);

    // 8. Sync Projectiles (Arrows & Thrown Spears)
    this.syncProjectiles(world.projectiles);

    // 9. Sync Nocturnal Forest Stalkers & Pale Brutes
    this.syncStalkers(world.stalkers, elapsed);
  }

  private syncDamagedAndFallingTrees(world: WorldSimState): void {
    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    let pineDirty = false;
    let palmDirty = false;

    for (const t of world.trees) {
      if (t.hp >= t.maxHp && t.status === 'standing') continue;

      let dyn = this.dynamicTreeMeshes.get(t.id);
      if (!dyn) {
        // Hide static instance once and spawn dynamic hinged tree + stump!
        const mapEntry = this.treeToInstance.get(t.id);
        if (mapEntry) {
          if (mapEntry.isPalm) {
            this.palmTrunkInst.setMatrixAt(mapEntry.idx, zeroMat);
            this.palmCrownInst.setMatrixAt(mapEntry.idx, zeroMat);
            palmDirty = true;
          } else {
            this.pineTrunkInst.setMatrixAt(mapEntry.idx, zeroMat);
            this.pineCrownLowInst.setMatrixAt(mapEntry.idx, zeroMat);
            this.pineCrownTopInst.setMatrixAt(mapEntry.idx, zeroMat);
            pineDirty = true;
          }
        }

        const root = new THREE.Group();
        root.position.set(t.x, t.y - 0.15, t.z);

        // Permanent Stump with cut wood-ring top!
        const stump = new THREE.Mesh(
          new THREE.CylinderGeometry(0.32 * t.scale, 0.42 * t.scale, 0.75, 8),
          [this.barkMat, this.logEndMat, this.logEndMat]
        );
        stump.position.y = 0.37;
        stump.castShadow = true;
        root.add(stump);

        // Hinged Upper Trunk + Crown
        const pivot = new THREE.Group();
        pivot.position.y = 0.72;
        const trunkGroup = new THREE.Group();

        // Carved bright wood notch wedge
        const notch = new THREE.Mesh(
          new THREE.BoxGeometry(0.5 * t.scale, 0.28, 0.5 * t.scale),
          this.logEndMat
        );
        notch.position.y = 0.16;
        trunkGroup.add(notch);

        if (t.species === 'palm') {
          const upper = new THREE.Mesh(
            new THREE.CylinderGeometry(0.18 * t.scale, 0.3 * t.scale, 7.1 * t.scale, 7),
            this.barkMat
          );
          upper.position.y = 3.55 * t.scale;
          const crown = new THREE.Mesh(
            new THREE.ConeGeometry(2.4 * t.scale, 1.8 * t.scale, 7),
            this.palmLeafMat
          );
          crown.position.y = 7.2 * t.scale;
          trunkGroup.add(upper, crown);
        } else {
          const upper = new THREE.Mesh(
            new THREE.CylinderGeometry(0.22 * t.scale, 0.36 * t.scale, 9.8 * t.scale, 7),
            this.barkMat
          );
          upper.position.y = 4.9 * t.scale;
          upper.castShadow = true;
          const c1 = new THREE.Mesh(
            new THREE.ConeGeometry(2.6 * t.scale, 6.0 * t.scale, 8),
            this.pineMat
          );
          c1.position.y = 5.7 * t.scale;
          c1.castShadow = true;
          const c2 = new THREE.Mesh(
            new THREE.ConeGeometry(1.85 * t.scale, 5.2 * t.scale, 8),
            this.spruceMat
          );
          c2.position.y = 9.1 * t.scale;
          trunkGroup.add(upper, c1, c2);
        }

        pivot.add(trunkGroup);
        root.add(pivot);
        this.root.add(root);

        dyn = { root, pivot, trunk: trunkGroup };
        this.dynamicTreeMeshes.set(t.id, dyn);
      }

      if (t.status === 'standing') {
        const shudder = Math.sin(t.hitFlash * 25) * t.hitFlash * 0.06;
        dyn.pivot.rotation.set(shudder, 0, shudder * 0.7);
      } else if (t.status === 'falling') {
        // Rotate around horizontal axis perpendicular to fallDir
        const fallAxis = new THREE.Vector3(t.fallDirZ, 0, -t.fallDirX).normalize();
        dyn.pivot.setRotationFromAxisAngle(fallAxis, t.fallAngle);
      } else if (t.status === 'stump') {
        dyn.pivot.visible = false; // Upper trunk split into physical DroppedItem logs!
      }
    }

    if (pineDirty) {
      this.pineTrunkInst.instanceMatrix.needsUpdate = true;
      this.pineCrownLowInst.instanceMatrix.needsUpdate = true;
      this.pineCrownTopInst.instanceMatrix.needsUpdate = true;
    }
    if (palmDirty) {
      this.palmTrunkInst.instanceMatrix.needsUpdate = true;
      this.palmCrownInst.instanceMatrix.needsUpdate = true;
    }
  }

  private syncDrops(drops: DroppedItem[]): void {
    const activeDropIds = new Set(drops.map((d) => d.id));
    for (const [id, mesh] of this.dropMeshes.entries()) {
      if (!activeDropIds.has(id)) {
        this.root.remove(mesh);
        this.dropMeshes.delete(id);
      }
    }

    for (const d of drops) {
      let mesh = this.dropMeshes.get(d.id);
      if (!mesh && !d.looted) {
        mesh = this.createDropMesh(d);
        this.dropMeshes.set(d.id, mesh);
        this.root.add(mesh);
      }

      if (mesh) {
        if (d.looted) {
          if (d.kind === 'luggage') {
            // Keep luggage suitcase in world with its lid popped open!
            const lid = mesh.getObjectByName('case_lid');
            if (lid) lid.rotation.x = -1.95;
            const beacon = mesh.getObjectByName('loot_glint');
            if (beacon) beacon.visible = false;
          } else {
            this.root.remove(mesh);
            this.dropMeshes.delete(d.id);
          }
        } else {
          mesh.visible = true;
          mesh.position.set(d.x, d.y, d.z);
          mesh.rotation.y = -d.yaw;
        }
      }
    }
  }

  private createDropMesh(d: DroppedItem): THREE.Group {
    const g = new THREE.Group();
    if (d.kind === 'log') {
      const log = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.23, 2.35, 10),
        [this.barkMat, this.logEndMat, this.logEndMat]
      );
      // Align cylinder length along local Z so -d.yaw aligns end-to-end with fallDir!
      log.rotation.x = Math.PI / 2;
      log.castShadow = true;
      log.receiveShadow = true;
      g.add(log);
    } else if (d.kind === 'stick') {
      const s1 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.05, 6), this.barkMat);
      s1.rotation.x = Math.PI / 2;
      s1.position.y = 0.05;
      g.add(s1);
    } else if (d.kind === 'stone') {
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), this.stoneMat);
      st.scale.set(1.2, 0.72, 1.0);
      st.position.y = 0.1;
      g.add(st);
    } else if (d.kind === 'resin') {
      const sap = new THREE.Mesh(new THREE.DodecahedronGeometry(0.14, 1), this.resinMat);
      sap.scale.set(1.15, 0.85, 1.0);
      sap.position.y = 0.08;
      g.add(sap);
    } else if (d.kind === 'spear_pickup' || d.kind === 'arrow_pickup') {
      const len = d.kind === 'spear_pickup' ? 1.85 : 0.85;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, len, 6), this.barkMat);
      shaft.rotation.x = Math.PI / 2 - 0.35;
      shaft.position.y = 0.25;
      g.add(shaft);
    } else if (d.kind === 'luggage') {
      const isAxeCase = Boolean(d.luggageContents?.unlockAxe);
      const caseColor = isAxeCase ? 0xd96b18 : 0x3b453b;
      const caseMat = new THREE.MeshStandardMaterial({
        color: caseColor,
        roughness: 0.55,
        metalness: 0.25,
      });
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.26, 0.62), caseMat);
      base.position.y = 0.13;
      base.castShadow = true;
      g.add(base);

      const lidPivot = new THREE.Group();
      lidPivot.name = 'case_lid';
      lidPivot.position.set(0, 0.26, -0.31);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.62), caseMat);
      lid.position.set(0, 0.05, 0.31);
      lidPivot.add(lid);
      g.add(lidPivot);

      // Subtle reflective tape strip so cases are readable in coastal mist
      const glint = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.03, 0.08),
        new THREE.MeshBasicMaterial({ color: isAxeCase ? 0xffbb33 : 0x8ad8ff })
      );
      glint.name = 'loot_glint';
      glint.position.set(0, 0.38, 0);
      g.add(glint);
    }
    return g;
  }

  private syncStructures(structures: StructureEntity[], elapsed: number): void {
    for (const s of structures) {
      const hash = `${s.complete}_${s.added.logs}_${s.added.sticks}_${s.added.stones}_${s.added.cloth}_${s.lit}_${s.cooking ? (s.cooking.cooked ? 'cooked' : 'raw') : 'none'}`;
      let rec = this.structureMeshes.get(s.id);

      if (!rec || rec.lastHash !== hash) {
        if (rec) {
          this.root.remove(rec.group);
        }
        const built = this.createStructureMesh(s);
        built.group.position.set(s.x, s.y, s.z);
        built.group.rotation.y = -s.yaw;
        this.root.add(built.group);
        rec = { ...built, lastHash: hash };
        this.structureMeshes.set(s.id, rec);
      }

      if (rec.light) {
        rec.light.intensity = s.lit ? 2.6 + Math.sin(elapsed * 17 + s.id) * 0.45 : 0;
      }

      // Fade/collapse broken stakes
      rec.group.visible = s.hp > 0;
    }
  }

  private createStructureMesh(s: StructureEntity): { group: THREE.Group; light?: THREE.PointLight } {
    const g = new THREE.Group();
    let light: THREE.PointLight | undefined;

    if (s.kind === 'campfire') {
      // 8 stones around fire ring (solid up to added.stones * 2, ghost otherwise)
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const isSolid = s.complete || i < s.added.stones * 2;
        const rock = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.16, 0),
          isSolid ? this.stoneMat : this.ghostPartMat
        );
        rock.position.set(Math.cos(ang) * 0.56, 0.1, Math.sin(ang) * 0.56);
        g.add(rock);
      }

      // 4 teepee kindling sticks
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2 + 0.4;
        const isSolid = s.complete || i < s.added.sticks;
        const stick = new THREE.Mesh(
          new THREE.CylinderGeometry(0.03, 0.045, 0.72, 6),
          isSolid ? this.barkMat : this.ghostPartMat
        );
        stick.position.set(Math.cos(ang) * 0.18, 0.28, Math.sin(ang) * 0.18);
        stick.rotation.z = Math.cos(ang) * 0.45;
        stick.rotation.x = -Math.sin(ang) * 0.45;
        g.add(stick);
      }

      if (s.complete) {
        // Wooden cooking spit frame
        const spitCross = new THREE.Mesh(
          new THREE.CylinderGeometry(0.02, 0.02, 1.25, 6),
          this.barkMat
        );
        spitCross.rotation.z = Math.PI / 2;
        spitCross.position.y = 0.68;
        g.add(spitCross);

        if (s.cooking) {
          const foodColor = s.cooking.cooked ? 0xb86828 : 0xc94a44;
          const foodMesh = new THREE.Mesh(
            new THREE.SphereGeometry(0.16, 10, 8),
            new THREE.MeshStandardMaterial({ color: foodColor, roughness: 0.6 })
          );
          foodMesh.scale.set(1.6, 0.75, 0.85);
          foodMesh.position.y = 0.68;
          g.add(foodMesh);
        }

        if (s.lit) {
          const flameOuter = new THREE.Mesh(
            new THREE.ConeGeometry(0.34, 0.78, 7),
            new THREE.MeshBasicMaterial({ color: 0xff6a14, transparent: true, opacity: 0.85 })
          );
          flameOuter.position.y = 0.42;
          const flameCore = new THREE.Mesh(
            new THREE.ConeGeometry(0.18, 0.52, 6),
            new THREE.MeshBasicMaterial({ color: 0xffe066 })
          );
          flameCore.position.y = 0.34;
          g.add(flameOuter, flameCore);

          light = new THREE.PointLight(0xff7b29, 2.8, 16);
          light.position.set(0, 1.05, 0);
          g.add(light);
        }
      }
    } else if (s.kind === 'shelter') {
      // 6 Physical Logs snapping into A-Frame ridge + rafters!
      const logPlacements: Array<{ pos: [number, number, number]; rot: [number, number, number]; len: number }> = [
        { pos: [-0.85, 0.92, -1.05], rot: [0, 0, -0.68], len: 2.2 },
        { pos: [0.85, 0.92, -1.05], rot: [0, 0, 0.68], len: 2.2 },
        { pos: [-0.85, 0.92, 1.05], rot: [0, 0, -0.68], len: 2.2 },
        { pos: [0.85, 0.92, 1.05], rot: [0, 0, 0.68], len: 2.2 },
        { pos: [0, 1.72, 0], rot: [Math.PI / 2, 0, 0], len: 2.55 },
        { pos: [-1.18, 0.42, 0], rot: [Math.PI / 2, 0, 0], len: 2.4 },
      ];

      logPlacements.forEach((lp, idx) => {
        const isSolid = s.complete || idx < s.added.logs;
        const beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.12, lp.len, 8),
          isSolid ? [this.barkMat, this.logEndMat, this.logEndMat] : this.ghostPartMat
        );
        beam.position.set(...lp.pos);
        beam.rotation.set(...lp.rot);
        beam.castShadow = isSolid;
        g.add(beam);
      });

      // Tarp / Frond roof panels once sticks/complete
      const roofSolid = s.complete || s.added.sticks >= s.required.sticks;
      const tarpMat = roofSolid
        ? new THREE.MeshStandardMaterial({
            color: 0x35422e,
            roughness: 0.88,
            side: THREE.DoubleSide,
          })
        : this.ghostPartMat;

      for (const side of [-1, 1]) {
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.45), tarpMat);
        panel.position.set(side * 0.68, 0.98, 0);
        panel.rotation.y = Math.PI / 2;
        panel.rotation.x = side * 0.72;
        panel.castShadow = roofSolid;
        g.add(panel);
      }
    } else if (s.kind === 'stakes') {
      // 4 Thick Angled Sharpened Log Spikes + Horizontal Braces
      for (let i = 0; i < 4; i++) {
        const isSolid = s.complete || i < s.added.logs * 2;
        const spikeGroup = new THREE.Group();
        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.13, 1.45, 7),
          isSolid ? this.barkMat : this.ghostPartMat
        );
        const tip = new THREE.Mesh(
          new THREE.ConeGeometry(0.11, 0.52, 7),
          isSolid ? this.logEndMat : this.ghostPartMat
        );
        tip.position.y = 0.98;
        spikeGroup.add(shaft, tip);
        spikeGroup.position.set((i - 1.5) * 0.55, 0.65, 0);
        spikeGroup.rotation.x = -0.62; // Pointing outward at charging stalkers!
        g.add(spikeGroup);
      }

      const braceSolid = s.complete || s.added.sticks >= 2;
      const brace = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 2.1, 6),
        braceSolid ? this.barkMat : this.ghostPartMat
      );
      brace.rotation.z = Math.PI / 2;
      brace.position.set(0, 0.52, 0.12);
      g.add(brace);
    } else if (s.kind === 'torch_post') {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.07, 1.75, 6),
        s.complete || s.added.sticks > 0 ? this.barkMat : this.ghostPartMat
      );
      post.position.y = 0.87;
      g.add(post);

      if (s.complete && s.lit) {
        const flame = new THREE.Mesh(
          new THREE.ConeGeometry(0.18, 0.45, 6),
          new THREE.MeshBasicMaterial({ color: 0xff8c24 })
        );
        flame.position.y = 1.9;
        g.add(flame);

        light = new THREE.PointLight(0xff8528, 2.2, 14);
        light.position.set(0, 2.0, 0);
        g.add(light);
      }
    }

    return { group: g, light };
  }

  private syncFishAndBobber(
    world: WorldSimState,
    player: PlayerState,
    rodTipWorld: THREE.Vector3 | null,
    elapsed: number
  ): void {
    for (const f of world.fish) {
      let m = this.fishMeshes.get(f.id);
      if (!m) {
        m = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.ConeGeometry(0.14, 0.65, 7),
          new THREE.MeshStandardMaterial({ color: 0x3b636e, roughness: 0.35, metalness: 0.3 })
        );
        body.rotation.x = -Math.PI / 2;
        body.scale.set(0.75, 1, 1.3);
        const tail = new THREE.Mesh(
          new THREE.ConeGeometry(0.12, 0.24, 4),
          new THREE.MeshStandardMaterial({ color: 0x26434b })
        );
        tail.rotation.x = Math.PI / 2;
        tail.position.z = 0.36;
        m.add(body, tail);
        this.fishMeshes.set(f.id, m);
        this.root.add(m);
      }

      m.visible = f.alive;
      if (f.alive) {
        m.position.set(f.x, f.y, f.z);
        m.rotation.y = -f.yaw + Math.sin(elapsed * 9 + f.id) * 0.16;
        m.scale.setScalar(f.size);
      }
    }

    const fs = world.fishing;
    const activeCast =
      fs.phase === 'bobber_waiting' || fs.phase === 'bite_window' || fs.phase === 'reeling';
    this.bobberMesh.visible = activeCast;
    this.fishingLine.visible = activeCast && player.equippedWeapon === 'rod';

    if (activeCast) {
      const dip = fs.phase === 'bite_window' ? -0.15 + Math.sin(elapsed * 26) * 0.08 : Math.sin(elapsed * 4) * 0.04;
      this.bobberMesh.position.set(fs.bobberX, fs.bobberY + dip, fs.bobberZ);

      if (this.fishingLine.visible) {
        const start =
          rodTipWorld ??
          new THREE.Vector3(
            player.x + Math.sin(player.yaw) * 0.9,
            player.y + 0.1,
            player.z - Math.cos(player.yaw) * 0.9
          );
        const posAttr = this.fishingLine.geometry.attributes.position as THREE.BufferAttribute;
        posAttr.setXYZ(0, start.x, start.y, start.z);
        posAttr.setXYZ(1, fs.bobberX, fs.bobberY + dip + 0.06, fs.bobberZ);
        posAttr.needsUpdate = true;
      }
    }
  }

  private syncWildlife(wildlife: WildlifeEntity[], elapsed: number): void {
    for (const w of wildlife) {
      let g = this.wildlifeMeshes.get(w.id);
      if (!g) {
        g = this.createWildlifeMesh(w.kind);
        this.wildlifeMeshes.set(w.id, g);
        this.root.add(g);
      }
      g.visible = w.alive;
      if (!w.alive) continue;

      const hop = w.state !== 'graze' ? Math.abs(Math.sin(elapsed * 12 + w.id)) * 0.14 : 0;
      g.position.set(w.x, w.y + hop, w.z);
      g.rotation.y = -w.yaw;
    }
  }

  private createWildlifeMesh(kind: WildlifeEntity['kind']): THREE.Group {
    const g = new THREE.Group();
    const furColor = kind === 'boar' ? 0x3b2f28 : kind === 'deer' ? 0x7d5b3c : 0x7a7062;
    const mat = new THREE.MeshStandardMaterial({ color: furColor, roughness: 0.9 });

    if (kind === 'hare') {
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), mat);
      body.scale.set(0.85, 0.8, 1.3);
      body.position.y = 0.2;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), mat);
      head.position.set(0, 0.32, -0.22);
      const earL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.05), mat);
      earL.position.set(-0.05, 0.48, -0.2);
      const earR = earL.clone();
      earR.position.x = 0.05;
      g.add(body, head, earL, earR);
    } else {
      const hScale = kind === 'deer' ? 1.15 : 0.78;
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.48, 1.12), mat);
      torso.position.y = 0.65 * hScale;
      torso.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.45), mat);
      head.position.set(0, (kind === 'deer' ? 1.18 : 0.72) * hScale, -0.62);
      g.add(torso, head);

      for (const lx of [-0.18, 0.18]) {
        for (const lz of [-0.38, 0.38]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.58 * hScale, 0.1), mat);
          leg.position.set(lx, 0.29 * hScale, lz);
          g.add(leg);
        }
      }
    }
    return g;
  }

  private syncProjectiles(projectiles: ProjectileEntity[]): void {
    const activeIds = new Set(projectiles.filter((p) => p.active).map((p) => p.id));
    for (const [id, mesh] of this.projectileMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.root.remove(mesh);
        this.projectileMeshes.delete(id);
      }
    }

    for (const p of projectiles) {
      if (!p.active) continue;
      let g = this.projectileMeshes.get(p.id);
      if (!g) {
        g = new THREE.Group();
        const len = p.kind === 'spear' ? 1.9 : 0.85;
        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.02, 0.022, len, 6),
          this.barkMat
        );
        shaft.rotation.x = Math.PI / 2;
        const tip = new THREE.Mesh(
          new THREE.ConeGeometry(0.038, 0.16, 6),
          this.stoneMat
        );
        tip.rotation.x = -Math.PI / 2;
        tip.position.z = -len * 0.5 - 0.06;
        g.add(shaft, tip);
        this.projectileMeshes.set(p.id, g);
        this.root.add(g);
      }

      g.visible = true;
      g.position.set(p.x, p.y, p.z);
      const target = new THREE.Vector3(p.x - p.vx, p.y - p.vy, p.z - p.vz);
      g.lookAt(target);
    }
  }

  private syncStalkers(stalkers: StalkerEntity[], elapsed: number): void {
    const activeIds = new Set(stalkers.map((s) => s.id));
    for (const [id, rec] of this.stalkerMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.root.remove(rec.group);
        this.stalkerMeshes.delete(id);
      }
    }

    for (const st of stalkers) {
      let rec = this.stalkerMeshes.get(st.id);
      if (!rec) {
        rec = this.createStalkerMesh(st.kind);
        this.stalkerMeshes.set(st.id, rec);
        this.root.add(rec.group);
      }

      const g = rec.group;
      g.position.set(st.x, st.y, st.z);
      g.rotation.y = -st.yaw;

      if (st.behavior === 'dead') {
        g.rotation.x = -Math.PI * 0.46;
        g.position.y = st.y + 0.22;
        rec.fireMesh.visible = false;
        continue;
      }

      g.rotation.x = st.behavior === 'charging' ? 0.24 : 0.12;
      const swing = Math.sin(st.animPhase) * (st.behavior === 'stalking_treeline' ? 0.25 : 0.85);
      rec.leftArm.rotation.x = -0.65 + swing;
      rec.rightArm.rotation.x = -0.65 - swing;
      rec.leftLeg.rotation.x = -swing * 0.7;
      rec.rightLeg.rotation.x = swing * 0.7;

      // Hit flash red/white feedback
      rec.bodyMat.emissive.setHex(st.hitFlash > 0.15 ? 0x6e1812 : 0x000000);

      // Fire cling when ignited by Torch!
      rec.fireMesh.visible = st.burnTimer > 0;
      if (rec.fireMesh.visible) {
        rec.fireMesh.scale.setScalar(0.85 + Math.sin(elapsed * 28) * 0.2);
      }
    }
  }

  private createStalkerMesh(kind: StalkerEntity['kind']) {
    const g = new THREE.Group();
    const isBrute = kind === 'pale_brute';
    const scale = isBrute ? 1.32 : 1.0;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: isBrute ? 0x757b78 : 0x595e58, // Pale ash/mud feral skin
      roughness: 0.82,
    });
    const armorMat = new THREE.MeshStandardMaterial({
      color: 0xbdb39d, // Bone / skull shoulderplates
      roughness: 0.7,
    });
    const eyeMat = new THREE.MeshBasicMaterial({
      color: isBrute ? 0xffb36b : 0xd8f3ff, // Eerie nocturnal eye-shine!
    });

    // Hunched sinewy torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.74, 0.32), bodyMat);
    torso.position.set(0, 1.12, 0);
    torso.rotation.x = 0.2;
    torso.castShadow = true;
    g.add(torso);

    // Head + Glowing Reflective Eyes
    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.21, 1), bodyMat);
    head.position.set(0, 1.62, -0.12);
    g.add(head);

    for (const ex of [-0.07, 0.07]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), eyeMat);
      eye.position.set(ex, 1.64, -0.3);
      g.add(eye);
    }

    // Bone / Bark feral shoulder spikes
    for (const sx of [-0.32, 0.32]) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.36, 5), armorMat);
      spike.position.set(sx, 1.48, -0.02);
      spike.rotation.z = sx > 0 ? -0.55 : 0.55;
      g.add(spike);
    }

    const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.14), bodyMat);
    leftArm.position.set(-0.36, 1.15, -0.14);
    const rightArm = leftArm.clone();
    rightArm.position.x = 0.36;

    const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.78, 0.16), bodyMat);
    leftLeg.position.set(-0.16, 0.42, 0);
    const rightLeg = leftLeg.clone();
    rightLeg.position.x = 0.16;

    const fireMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.45, 1.35, 7),
      new THREE.MeshBasicMaterial({ color: 0xff6e14, transparent: true, opacity: 0.78 })
    );
    fireMesh.position.y = 1.15;
    fireMesh.visible = false;

    g.add(leftArm, rightArm, leftLeg, rightLeg, fireMesh);
    g.scale.setScalar(scale);

    return { group: g, leftArm, rightArm, leftLeg, rightLeg, fireMesh, bodyMat };
  }

  public dispose(): void {
    const disposedGeoms = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.InstancedMesh) {
        if (obj.geometry && !disposedGeoms.has(obj.geometry)) {
          disposedGeoms.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
  }
}
