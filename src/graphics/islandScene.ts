import * as THREE from 'three';
import {
  BlueprintKind,
  DetachedGibEvent,
  DroppedItem,
  GroundFlareEntity,
  PlayerState,
  ProjectileEntity,
  StalkerEntity,
  StructureEntity,
  WildlifeEntity,
} from '../types';
import {
  createIslandTerrainGeometry,
  createRealisticTerrainMaterial,
  getTerrainHeight,
  getTerrainNormal,
} from '../world/terrain';
import { WorldSimState } from '../sim/worldEntities';
import { AtmosphereSample } from '../sim/dayNight';
import { ProceduralTextureSet } from './textures';
import {
  applyWindSwayShader,
  buildConiferBoughCrownGeometry,
  buildConiferTrunkGeometry,
  buildPalmFrondCrownGeometry,
  buildPalmTrunkGeometry,
  buildUndergrowthAndAtmosphere,
  createRealisticDynamicTreeMesh,
  FoliageSystemHandle,
} from './foliageBuilder';
import {
  buildCoastalBunker,
  buildRealisticBouldersAndEffigies,
  buildRealisticCrashWreckage,
  CrashWreckageHandle,
  createDetachedZombieGibMesh,
  createRealisticDropMesh,
  createRealisticFishMesh,
  createRealisticStalkerMesh,
  createRealisticStructureMesh,
  createRealisticWildlifeMesh,
  FishRigHandle,
  SharedObjectMaterials,
  StalkerRigHandle,
  WildlifeRigHandle,
} from './worldObjectsBuilder';

interface WoodChipParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

interface ZombieGibParticle {
  group: THREE.Group;
  vx: number;
  vy: number;
  vz: number;
  rotVx: number;
  rotVz: number;
  life: number;
}

export class IslandWorldRenderer {
  public readonly root = new THREE.Group();
  private readonly textures: ProceduralTextureSet;
  private readonly uWindTime = { value: 0 };
  private readonly updateTerrainTime: (elapsed: number) => void;
  private readonly foliageSystem: FoliageSystemHandle;
  private readonly wreckage: CrashWreckageHandle;
  private readonly bunkerLight: THREE.PointLight;

  // Instanced static forest (multi-tiered alpha-cutout boughs & curved frond palms)
  private pineTrunkInst!: THREE.InstancedMesh;
  private pineCrownInst!: THREE.InstancedMesh;
  private palmTrunkInst!: THREE.InstancedMesh;
  private palmCrownInst!: THREE.InstancedMesh;
  private treeToInstance = new Map<number, { isPalm: boolean; idx: number }>();
  private dynamicTreeMeshes = new Map<
    number,
    { root: THREE.Group; pivot: THREE.Group; trunk: THREE.Group }
  >();
  private readonly sharedDynamicCrowns: {
    coniferUpperBoughs: THREE.BufferGeometry;
    palmUpperFronds: THREE.BufferGeometry;
  };

  // Entity mesh maps
  private dropMeshes = new Map<number, THREE.Group>();
  private structureMeshes = new Map<
    number,
    { group: THREE.Group; light?: THREE.PointLight; lastHash: string }
  >();
  private fishMeshes = new Map<number, FishRigHandle>();
  private wildlifeMeshes = new Map<number, WildlifeRigHandle>();
  private stalkerMeshes = new Map<number, StalkerRigHandle>();
  private projectileMeshes = new Map<number, THREE.Group>();
  private groundFlareMeshes = new Map<
    number,
    { group: THREE.Group; plume: THREE.Mesh; light: THREE.PointLight }
  >();
  private readonly zombieGibs: ZombieGibParticle[] = [];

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

  // Shared PBR materials
  private readonly mats: SharedObjectMaterials;
  private readonly pineBoughMat: THREE.MeshStandardMaterial;
  private readonly spruceBoughMat: THREE.MeshStandardMaterial;
  private readonly palmFrondMat: THREE.MeshStandardMaterial;

  constructor(world: WorldSimState, textures: ProceduralTextureSet) {
    this.textures = textures;

    // 1. Initialize PBR Normal/Roughness Mapped Materials
    const barkMat = new THREE.MeshStandardMaterial({
      map: textures.bark,
      normalMap: textures.barkNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: textures.barkRoughness,
      roughness: 0.92,
    });
    const logEndMat = new THREE.MeshStandardMaterial({
      map: textures.woodEnd,
      normalMap: textures.woodEndNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.82,
    });
    const stoneMat = new THREE.MeshStandardMaterial({
      map: textures.rock,
      normalMap: textures.rockNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: textures.rockRoughness,
      roughness: 0.88,
      metalness: 0.06,
    });
    const flintMat = new THREE.MeshStandardMaterial({
      map: textures.rock,
      normalMap: textures.rockNormal,
      color: 0x3b4046,
      roughness: 0.36,
      metalness: 0.18,
    });
    const resinMat = new THREE.MeshStandardMaterial({
      color: 0xe38f24,
      emissive: 0x522604,
      roughness: 0.14,
      metalness: 0.05,
    });
    const ropeMat = new THREE.MeshStandardMaterial({
      map: textures.gloveFabric,
      normalMap: textures.gloveNormal,
      color: 0x8f7954,
      roughness: 0.92,
    });
    const tarpMat = new THREE.MeshStandardMaterial({
      map: textures.gloveFabric,
      normalMap: textures.gloveNormal,
      color: 0x384630,
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    const pineThatchMat = new THREE.MeshStandardMaterial({
      map: textures.pineBough,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.86,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      map: textures.tacticalSteel,
      normalMap: textures.metalNormal,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 0.34,
      metalness: 0.82,
    });
    const boneMat = new THREE.MeshStandardMaterial({
      color: 0xd8cfc0,
      normalMap: textures.rockNormal,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughness: 0.68,
    });
    const ghostPartMat = new THREE.MeshBasicMaterial({
      color: 0x8beeff,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
    });

    this.mats = {
      barkMat,
      logEndMat,
      stoneMat,
      flintMat,
      resinMat,
      ropeMat,
      tarpMat,
      pineThatchMat,
      steelMat,
      boneMat,
      ghostPartMat,
    };

    this.pineBoughMat = new THREE.MeshStandardMaterial({
      map: textures.pineBough,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.02,
    });
    applyWindSwayShader(this.pineBoughMat, this.uWindTime, 0.26, 12.5, 0.045, 'conifer_bough');

    this.spruceBoughMat = this.pineBoughMat.clone();
    this.spruceBoughMat.color.setHex(0xd6ebe2);
    applyWindSwayShader(this.spruceBoughMat, this.uWindTime, 0.24, 12.5, 0.04, 'spruce_bough');

    this.palmFrondMat = new THREE.MeshStandardMaterial({
      map: textures.palmFrond,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.78,
    });
    applyWindSwayShader(this.palmFrondMat, this.uWindTime, 0.34, 8.2, 0.06, 'palm_frond');

    this.sharedDynamicCrowns = {
      coniferUpperBoughs: buildConiferBoughCrownGeometry(3.2, 9.4),
      palmUpperFronds: buildPalmFrondCrownGeometry(0, 7.82, 0),
    };

    // 2. High-Detail PBR Terrain Mesh (Mirror-Wet Tidal Sand + Triplanar Rock Cliffs)
    const terrainGeom = createIslandTerrainGeometry(420, 256);
    const terrainSetup = createRealisticTerrainMaterial(textures);
    this.updateTerrainTime = terrainSetup.updateTime;
    const terrainMesh = new THREE.Mesh(terrainGeom, terrainSetup.material);
    terrainMesh.receiveShadow = true;
    this.root.add(terrainMesh);

    // 3. Craggy Displaced Boulders (with Moss Caps) & Grisly Bone Totem Effigies
    this.root.add(buildRealisticBouldersAndEffigies(world, this.mats));

    // 4. Hollow Torn 3D Aircraft Fuselage Wreckage & Coastal Concrete Bunker
    this.wreckage = buildRealisticCrashWreckage(textures, this.mats);
    this.root.add(this.wreckage.group);

    const bunker = buildCoastalBunker(this.mats);
    this.bunkerLight = bunker.bunkerLight;
    this.root.add(bunker.group);

    // 5. Multi-Tiered Wind-Swaying Instanced Forest
    this.buildInstancedForest(world);

    // 6. 4,700+ Instanced Sword Ferns, Grass Tufts, Nurse Logs, Driftwood, God-Rays & Ground Mist
    this.foliageSystem = buildUndergrowthAndAtmosphere(world, textures, this.uWindTime);
    this.root.add(this.foliageSystem.group);

    // 7. Realistic Fishing Float (Quill + Red/White Bobber + Concentric Ripples) & Line
    this.bobberMesh = new THREE.Group();
    const bobTop = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshStandardMaterial({ color: 0xff2e24, roughness: 0.25 })
    );
    const bobBot = new THREE.Mesh(
      new THREE.ConeGeometry(0.105, 0.22, 12),
      new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.3 })
    );
    bobBot.rotation.x = Math.PI;
    bobBot.position.y = -0.1;
    const quill = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.012, 0.2, 6),
      new THREE.MeshBasicMaterial({ color: 0xffaa22 })
    );
    quill.position.y = 0.14;
    const ripple = new THREE.Mesh(
      new THREE.RingGeometry(0.16, 0.34, 20),
      new THREE.MeshBasicMaterial({
        color: 0xd9f4ff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.62,
      })
    );
    ripple.rotation.x = -Math.PI * 0.5;
    this.bobberMesh.add(bobTop, bobBot, quill, ripple);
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

  public getUndergrowthCount(): number {
    return this.foliageSystem.undergrowthTotalCount;
  }

  private buildInstancedForest(world: WorldSimState): void {
    const pines = world.trees.filter((t) => t.species !== 'palm');
    const palms = world.trees.filter((t) => t.species === 'palm');

    const trunkWindMat = this.mats.barkMat.clone();
    applyWindSwayShader(trunkWindMat, this.uWindTime, 0.18, 12.5, 0.0, 'trunk_wind');

    const pineTrunkGeom = buildConiferTrunkGeometry();
    const pineCrownGeom = buildConiferBoughCrownGeometry(3.2, 9.4);

    this.pineTrunkInst = new THREE.InstancedMesh(
      pineTrunkGeom,
      trunkWindMat,
      Math.max(1, pines.length)
    );
    this.pineCrownInst = new THREE.InstancedMesh(
      pineCrownGeom,
      this.pineBoughMat,
      Math.max(1, pines.length)
    );

    this.pineTrunkInst.castShadow = true;
    this.pineTrunkInst.receiveShadow = true;
    this.pineCrownInst.castShadow = true;
    this.pineCrownInst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    pines.forEach((t, idx) => {
      this.treeToInstance.set(t.id, { isPalm: false, idx });
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0, (t.id * 1.7) % (Math.PI * 2), 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      this.pineTrunkInst.setMatrixAt(idx, dummy.matrix);
      this.pineCrownInst.setMatrixAt(idx, dummy.matrix);

      // Distinguish Douglas Pine (warm deep forest green) vs Sitka Spruce (cool blue-spruce)
      if (t.species === 'spruce') {
        tint.setRGB(0.76, 0.90, 0.86);
      } else {
        tint.setRGB(0.95, 0.98, 0.88);
      }
      this.pineCrownInst.setColorAt(idx, tint);
    });
    this.pineTrunkInst.instanceMatrix.needsUpdate = true;
    this.pineCrownInst.instanceMatrix.needsUpdate = true;
    if (this.pineCrownInst.instanceColor) this.pineCrownInst.instanceColor.needsUpdate = true;

    const palmTrunkGeom = buildPalmTrunkGeometry();
    const palmCrownGeom = buildPalmFrondCrownGeometry();

    const palmTrunkMat = this.mats.barkMat.clone();
    palmTrunkMat.color.setHex(0xb39f86);
    applyWindSwayShader(palmTrunkMat, this.uWindTime, 0.22, 8.2, 0.0, 'palm_trunk_wind');

    this.palmTrunkInst = new THREE.InstancedMesh(
      palmTrunkGeom,
      palmTrunkMat,
      Math.max(1, palms.length)
    );
    this.palmCrownInst = new THREE.InstancedMesh(
      palmCrownGeom,
      this.palmFrondMat,
      Math.max(1, palms.length)
    );
    this.palmTrunkInst.castShadow = true;
    this.palmTrunkInst.receiveShadow = true;
    this.palmCrownInst.castShadow = true;

    palms.forEach((t, idx) => {
      this.treeToInstance.set(t.id, { isPalm: true, idx });
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0.05, (t.id * 2.3) % (Math.PI * 2), 0.03);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      this.palmTrunkInst.setMatrixAt(idx, dummy.matrix);
      this.palmCrownInst.setMatrixAt(idx, dummy.matrix);
    });
    this.palmTrunkInst.instanceMatrix.needsUpdate = true;
    this.palmCrownInst.instanceMatrix.needsUpdate = true;

    this.root.add(
      this.pineTrunkInst,
      this.pineCrownInst,
      this.palmTrunkInst,
      this.palmCrownInst
    );
  }

  public spawnZombieGibs(events: DetachedGibEvent[]): void {
    const dropMat = new THREE.MeshStandardMaterial({ color: 0x581113, roughness: 0.35 });
    for (const ev of events) {
      const gibMesh = createDetachedZombieGibMesh(ev.kind, ev.isBrute, this.textures);
      gibMesh.position.set(ev.x, ev.y, ev.z);
      this.root.add(gibMesh);
      this.zombieGibs.push({
        group: gibMesh,
        vx: ev.vx,
        vy: ev.vy,
        vz: ev.vz,
        rotVx: (Math.random() - 0.5) * 11,
        rotVz: (Math.random() - 0.5) * 11,
        life: 6.0,
      });

      // Tasteful dark-crimson impact burst
      for (let i = 0; i < 6; i++) {
        const sp = new THREE.Mesh(new THREE.DodecahedronGeometry(0.042, 0), dropMat);
        sp.position.set(ev.x, ev.y, ev.z);
        this.root.add(sp);
        this.woodChips.push({
          mesh: sp,
          vx: ev.vx * 0.4 + (Math.random() - 0.5) * 3.8,
          vy: 1.5 + Math.random() * 2.6,
          vz: ev.vz * 0.4 + (Math.random() - 0.5) * 3.8,
          life: 0.55,
        });
      }
    }
  }

  public spawnWoodChipBurst(x: number, y: number, z: number): void {
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.032, 0.13),
        i % 3 === 0 ? this.mats.barkMat : this.mats.logEndMat
      );
      m.position.set(x, y, z);
      this.root.add(m);
      this.woodChips.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 4.5,
        vy: 1.6 + Math.random() * 2.9,
        vz: (Math.random() - 0.5) * 4.5,
        life: 0.68,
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
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.13, 8, 14), this.previewMatValid);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.12;
      const spit = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.4, 6), this.previewMatValid);
      spit.rotation.z = Math.PI / 2;
      spit.position.y = 0.78;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.75, 6), this.previewMatValid);
      cone.position.y = 0.4;
      g.add(ring, spit, cone);
    } else if (kind === 'shelter') {
      const roofL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.0, 2.5), this.previewMatValid);
      roofL.position.set(-0.72, 0.98, 0);
      roofL.rotation.z = -0.68;
      const roofR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.0, 2.5), this.previewMatValid);
      roofR.position.set(0.72, 0.98, 0);
      roofR.rotation.z = 0.68;
      const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.75, 8), this.previewMatValid);
      ridge.rotation.x = Math.PI * 0.5;
      ridge.position.y = 1.76;
      g.add(roofL, roofR, ridge);
    } else if (kind === 'stakes') {
      for (let i = -2; i <= 2; i += 1) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.12, 1.9, 6), this.previewMatValid);
        spike.position.set(i * 0.46, 0.72, 0);
        spike.rotation.x = -0.62;
        g.add(spike);
      }
    } else {
      for (let p = 0; p < 3; p++) {
        const a = (p / 3) * Math.PI * 2;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.88, 6), this.previewMatValid);
        leg.position.set(Math.cos(a) * 0.14, 0.9, Math.sin(a) * 0.14);
        leg.rotation.z = Math.cos(a) * 0.14;
        leg.rotation.x = -Math.sin(a) * 0.14;
        g.add(leg);
      }
    }
    return g;
  }

  public update(
    world: WorldSimState,
    player: PlayerState,
    rodTipWorld: THREE.Vector3 | null,
    elapsed: number,
    dt: number,
    atmos: AtmosphereSample | null = null
  ): void {
    // 1. Update PBR Wet-Sand Swash, GPU Foliage Wind, God-Rays & Ground Mist
    this.updateTerrainTime(elapsed);
    this.foliageSystem.update(elapsed, atmos, player.x, player.z);

    // 2. Animate Wreckage Billowing Smoke Sprites, Embers & Strobe Beacon
    for (const s of this.wreckage.smokeSprites) {
      const drift = Math.sin(elapsed * 0.75 + s.idx * 0.62) * (0.28 + s.idx * 0.22);
      s.mesh.position.x = s.baseX + drift + s.idx * 0.28;
      s.mesh.position.z = s.baseZ - s.idx * 0.2;
      s.mesh.lookAt(player.x, s.mesh.position.y + 1.5, player.z);
    }
    for (const em of this.wreckage.embers) {
      const cycle = (elapsed * em.speed + em.phase) % 3.2;
      em.mesh.position.set(
        3.85 + Math.sin(elapsed * 3.5 + em.phase) * em.rad,
        1.25 + cycle * 1.45,
        -1.05 + Math.cos(elapsed * 2.9 + em.phase) * em.rad
      );
    }
    this.wreckage.beaconLight.intensity = Math.sin(elapsed * 5.5) > 0.5 ? 4.6 : 0.1;
    this.wreckage.crashFireLight.intensity = 3.8 + Math.sin(elapsed * 19.0) * 0.95;
    this.bunkerLight.intensity = Math.sin(elapsed * 9.5) > -0.65 ? 3.2 : 0.45;

    // Step tumbling detached 3D Zombie Limb/Head Gibs with terrain bounce & slope roll!
    for (let i = this.zombieGibs.length - 1; i >= 0; i--) {
      const gb = this.zombieGibs[i];
      gb.life -= dt;
      if (gb.life <= 0) {
        this.root.remove(gb.group);
        this.zombieGibs.splice(i, 1);
        continue;
      }
      gb.vy -= 15.5 * dt;
      gb.group.position.x += gb.vx * dt;
      gb.group.position.y += gb.vy * dt;
      gb.group.position.z += gb.vz * dt;

      const gh = getTerrainHeight(gb.group.position.x, gb.group.position.z) + 0.11;
      if (gb.group.position.y <= gh) {
        gb.group.position.y = gh;
        gb.vy = Math.abs(gb.vy) > 1.6 ? -gb.vy * 0.36 : 0;
        const sn = getTerrainNormal(gb.group.position.x, gb.group.position.z);
        gb.vx = (gb.vx + sn.x * 8 * dt) * Math.max(0, 1 - 3.2 * dt);
        gb.vz = (gb.vz + sn.z * 8 * dt) * Math.max(0, 1 - 3.2 * dt);
        gb.rotVx *= Math.max(0, 1 - 3.0 * dt);
        gb.rotVz *= Math.max(0, 1 - 3.0 * dt);
      }
      gb.group.rotation.x += gb.rotVx * dt;
      gb.group.rotation.z += gb.rotVz * dt;
    }

    // 3. Wood Chip Particles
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

    // 4. Sync Chopped / Falling / Stump Trees
    this.syncDamagedAndFallingTrees(world);

    // 5. Sync World Drops & Pelican Luggage Cases
    this.syncDrops(world.drops);

    // 6. Sync Snap-Built Structures & Campfires
    this.syncStructures(world.structures, elapsed);

    // 7. Sync Swimming Coastal Salmon & Fishing Bobber/Line
    this.syncFishAndBobber(world, player, rodTipWorld, elapsed);

    // 8. Sync Articulated Forest Wildlife
    this.syncWildlife(world.wildlife, elapsed);

    // 9. Sync Projectiles (Arrows, Thrown Spears & Blazing Magnesium Flares) + Sizzling Ground Flares
    this.syncProjectiles(world.projectiles);
    this.syncGroundFlares(world.groundFlares, elapsed);

    // 10. Sync Nocturnal Forest Stalkers & Pale Brutes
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
        const mapEntry = this.treeToInstance.get(t.id);
        if (mapEntry) {
          if (mapEntry.isPalm) {
            this.palmTrunkInst.setMatrixAt(mapEntry.idx, zeroMat);
            this.palmCrownInst.setMatrixAt(mapEntry.idx, zeroMat);
            palmDirty = true;
          } else {
            this.pineTrunkInst.setMatrixAt(mapEntry.idx, zeroMat);
            this.pineCrownInst.setMatrixAt(mapEntry.idx, zeroMat);
            pineDirty = true;
          }
        }

        dyn = createRealisticDynamicTreeMesh(
          t.species,
          t.scale,
          {
            barkMat: this.mats.barkMat,
            logEndMat: this.mats.logEndMat,
            pineBoughMat: this.pineBoughMat,
            spruceBoughMat: this.spruceBoughMat,
            palmFrondMat: this.palmFrondMat,
          },
          this.sharedDynamicCrowns
        );
        dyn.root.position.set(t.x, t.y - 0.15, t.z);
        this.root.add(dyn.root);
        this.dynamicTreeMeshes.set(t.id, dyn);
      }

      if (t.status === 'standing') {
        const shudder = Math.sin(t.hitFlash * 25) * t.hitFlash * 0.06;
        dyn.pivot.rotation.set(shudder, 0, shudder * 0.7);
      } else if (t.status === 'falling') {
        const fallAxis = new THREE.Vector3(t.fallDirZ, 0, -t.fallDirX).normalize();
        dyn.pivot.setRotationFromAxisAngle(fallAxis, t.fallAngle);
      } else if (t.status === 'stump') {
        dyn.pivot.visible = false;
      }
    }

    if (pineDirty) {
      this.pineTrunkInst.instanceMatrix.needsUpdate = true;
      this.pineCrownInst.instanceMatrix.needsUpdate = true;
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
        mesh = createRealisticDropMesh(d, this.mats);
        this.dropMeshes.set(d.id, mesh);
        this.root.add(mesh);
      }

      if (mesh) {
        if (d.looted) {
          if (d.kind === 'luggage') {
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

  private syncStructures(structures: StructureEntity[], elapsed: number): void {
    for (const s of structures) {
      const hash = `${s.complete}_${s.added.logs}_${s.added.sticks}_${s.added.stones}_${s.added.cloth}_${s.lit}_${s.cooking ? (s.cooking.cooked ? 'cooked' : 'raw') : 'none'}`;
      let rec = this.structureMeshes.get(s.id);

      if (!rec || rec.lastHash !== hash) {
        if (rec) {
          this.root.remove(rec.group);
        }
        const built = createRealisticStructureMesh(s, this.mats);
        built.group.position.set(s.x, s.y, s.z);
        built.group.rotation.y = -s.yaw;
        this.root.add(built.group);
        rec = { ...built, lastHash: hash };
        this.structureMeshes.set(s.id, rec);
      }

      if (rec.light) {
        rec.light.intensity = s.lit ? 2.9 + Math.sin(elapsed * 17 + s.id) * 0.5 : 0;
      }
      rec.group.visible = s.hp > 0;
    }
  }

  private syncFishAndBobber(
    world: WorldSimState,
    player: PlayerState,
    rodTipWorld: THREE.Vector3 | null,
    elapsed: number
  ): void {
    for (const f of world.fish) {
      let rig = this.fishMeshes.get(f.id);
      if (!rig) {
        rig = createRealisticFishMesh(this.textures);
        this.fishMeshes.set(f.id, rig);
        this.root.add(rig.group);
      }

      rig.group.visible = f.alive;
      if (f.alive) {
        rig.group.position.set(f.x, f.y, f.z);
        rig.group.rotation.y = -f.yaw + Math.sin(elapsed * 8.5 + f.id) * 0.11;
        rig.tailPivot.rotation.y = Math.sin(elapsed * 14 + f.id * 1.9) * 0.38;
        rig.group.scale.setScalar(f.size);
      }
    }

    const fs = world.fishing;
    const activeCast =
      fs.phase === 'bobber_waiting' || fs.phase === 'bite_window' || fs.phase === 'reeling';
    this.bobberMesh.visible = activeCast;
    this.fishingLine.visible = activeCast && player.equippedWeapon === 'rod';

    if (activeCast) {
      const dip =
        fs.phase === 'bite_window'
          ? -0.15 + Math.sin(elapsed * 26) * 0.08
          : Math.sin(elapsed * 4) * 0.04;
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
        posAttr.setXYZ(1, fs.bobberX, fs.bobberY + dip + 0.12, fs.bobberZ);
        posAttr.needsUpdate = true;
      }
    }
  }

  private syncWildlife(wildlife: WildlifeEntity[], elapsed: number): void {
    for (const w of wildlife) {
      let rig = this.wildlifeMeshes.get(w.id);
      if (!rig) {
        rig = createRealisticWildlifeMesh(w.kind, this.textures, this.mats.boneMat);
        this.wildlifeMeshes.set(w.id, rig);
        this.root.add(rig.group);
      }
      rig.group.visible = w.alive;
      if (!w.alive) continue;

      const moving = w.state !== 'graze';
      const hop = moving && w.kind === 'hare' ? Math.abs(Math.sin(elapsed * 13 + w.id)) * 0.16 : 0;
      rig.group.position.set(w.x, w.y + hop, w.z);
      rig.group.rotation.y = -w.yaw;

      // Animate quadruped leg stride for Boar & Stag!
      const strideAmp = w.state === 'flee' ? 0.65 : w.state === 'wander' ? 0.28 : 0;
      rig.legs.forEach((leg, idx) => {
        const diag = idx === 0 || idx === 3 ? 1 : -1;
        leg.rotation.x = strideAmp > 0 ? Math.sin(elapsed * 14 + w.id) * strideAmp * diag : 0;
      });
      rig.bodyMat.emissive.setHex(w.hitFlash > 0.15 ? 0x5c1410 : 0x000000);
    }
  }

  private syncProjectiles(projectiles: ProjectileEntity[]): void {
    const activeIds = new Set(projectiles.filter((p) => p.active).map((p) => p.id));
    for (const [id, mesh] of this.projectileMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.root.remove(mesh);
        this.projectileMeshes.delete(id);
      }
    }

    const vaneMat = new THREE.MeshBasicMaterial({ color: 0xd8d2c5, side: THREE.DoubleSide });

    for (const p of projectiles) {
      if (!p.active) continue;
      let g = this.projectileMeshes.get(p.id);
      if (!g) {
        g = new THREE.Group();
        if (p.kind === 'flare') {
          const core = new THREE.Mesh(
            new THREE.SphereGeometry(0.11, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xfff0d8 })
          );
          const halo = new THREE.Mesh(
            new THREE.ConeGeometry(0.22, 0.95, 8),
            new THREE.MeshBasicMaterial({ color: 0xff2e1a, transparent: true, opacity: 0.85 })
          );
          halo.rotation.x = Math.PI * 0.5;
          halo.position.z = 0.42;
          const pLight = new THREE.PointLight(0xff331f, 4.8, 24);
          g.add(core, halo, pLight);
        } else {
          const isSpear = p.kind === 'spear';
          const len = isSpear ? 1.9 : 0.85;
          const shaft = new THREE.Mesh(
            new THREE.CylinderGeometry(isSpear ? 0.018 : 0.008, isSpear ? 0.022 : 0.009, len, 7),
            this.mats.barkMat
          );
          shaft.rotation.x = Math.PI * 0.5;
          const tip = new THREE.Mesh(
            new THREE.ConeGeometry(isSpear ? 0.038 : 0.022, isSpear ? 0.2 : 0.09, 4),
            this.mats.flintMat
          );
          tip.scale.set(0.55, 1.0, 1.25);
          tip.rotation.x = -Math.PI * 0.5;
          tip.position.z = -len * 0.5 - 0.06;
          const wrap = new THREE.Mesh(
            new THREE.CylinderGeometry(isSpear ? 0.024 : 0.012, isSpear ? 0.024 : 0.012, 0.07, 6),
            this.mats.ropeMat
          );
          wrap.rotation.x = Math.PI * 0.5;
          wrap.position.z = -len * 0.5 + 0.03;
          g.add(shaft, tip, wrap);

          if (!isSpear) {
            for (let v = 0; v < 3; v++) {
              const vane = new THREE.Mesh(new THREE.PlaneGeometry(0.032, 0.11), vaneMat);
              const a = (v / 3) * Math.PI * 2;
              vane.rotation.x = Math.PI * 0.5;
              vane.rotation.y = a;
              vane.position.set(Math.cos(a) * 0.013, Math.sin(a) * 0.013, len * 0.5 - 0.08);
              g.add(vane);
            }
          }
        }

        this.projectileMeshes.set(p.id, g);
        this.root.add(g);
      }

      g.visible = true;
      g.position.set(p.x, p.y, p.z);
      const target = new THREE.Vector3(p.x - p.vx, p.y - p.vy, p.z - p.vz);
      g.lookAt(target);
    }
  }

  private syncGroundFlares(groundFlares: GroundFlareEntity[], elapsed: number): void {
    const activeIds = new Set(groundFlares.map((gf) => gf.id));
    for (const [id, rec] of this.groundFlareMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.root.remove(rec.group);
        this.groundFlareMeshes.delete(id);
      }
    }

    for (const gf of groundFlares) {
      let rec = this.groundFlareMeshes.get(gf.id);
      if (!rec) {
        const group = new THREE.Group();
        const tube = new THREE.Mesh(
          new THREE.CylinderGeometry(0.026, 0.026, 0.24, 8),
          new THREE.MeshStandardMaterial({ color: 0xc92218, roughness: 0.45 })
        );
        tube.rotation.z = Math.PI * 0.44;
        tube.position.y = 0.04;
        const plume = new THREE.Mesh(
          new THREE.ConeGeometry(0.14, 0.48, 8),
          new THREE.MeshBasicMaterial({ color: 0xff3b24, transparent: true, opacity: 0.9 })
        );
        plume.position.set(0.11, 0.22, 0);
        const light = new THREE.PointLight(0xff2a1a, 3.6, 20);
        light.position.set(0.11, 0.45, 0);
        group.add(tube, plume, light);
        group.position.set(gf.x, gf.y, gf.z);
        this.root.add(group);
        rec = { group, plume, light };
        this.groundFlareMeshes.set(gf.id, rec);
      }

      const fade = Math.min(1, gf.burnRemaining / 2.5);
      const sizzle = 0.82 + Math.sin(elapsed * 34 + gf.id) * 0.22;
      rec.plume.scale.set(sizzle, sizzle * fade, sizzle);
      rec.light.intensity = 3.8 * sizzle * fade;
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
        rec = createRealisticStalkerMesh(st.kind, this.textures, this.mats, st.id);
        this.stalkerMeshes.set(st.id, rec);
        this.root.add(rec.group);
      }

      const g = rec.group;
      g.position.set(st.x, st.y, st.z);
      g.rotation.y = -st.yaw;

      // Sync severed limbs / decapitation state!
      rec.leftArm.visible = !st.missingLeftArm;
      rec.rightArm.visible = !st.missingRightArm;
      rec.headPivot.visible = !st.missingHead;

      // Active 3D slope-tumbling ragdoll knockdown!
      if ((st.ragdollTimer ?? 0) > 0) {
        g.position.set(st.x, st.y + 0.55, st.z);
        g.rotation.set(-(st.tumblePitch ?? 0.6), -st.yaw, st.tumbleRoll ?? 0.3);
        rec.leftArm.rotation.set(-1.6, 0, -0.8);
        rec.rightArm.rotation.set(-1.6, 0, 0.8);
        rec.leftLeg.rotation.x = 0.55;
        rec.rightLeg.rotation.x = -0.45;
        rec.fireMesh.visible = st.burnTimer > 0;
        continue;
      }

      if (st.behavior === 'dead') {
        g.rotation.x = -Math.PI * 0.46;
        g.rotation.z = (st.tumbleRoll ?? 0) * 0.25;
        g.position.y = st.y + 0.22;
        rec.fireMesh.visible = false;
        continue;
      }

      const tiltSign = st.id % 2 === 0 ? 1 : -1;
      rec.headPivot.rotation.z = tiltSign * 0.24 + Math.sin(st.animPhase * 1.4) * 0.09;
      rec.jawPivot.rotation.x =
        st.behavior === 'windup'
          ? 0.68
          : 0.28 + Math.abs(Math.sin(st.animPhase * 0.85)) * 0.24;

      if (st.behavior === 'windup') {
        // Unmistakable overhead double-handed zombie lunge/bite windup!
        g.rotation.x = -0.12;
        g.rotation.z = 0;
        rec.leftArm.rotation.set(-2.25, 0, -0.28);
        rec.rightArm.rotation.set(-2.25, 0, 0.28);
        rec.leftLeg.rotation.x = 0.25;
        rec.rightLeg.rotation.x = -0.25;
        rec.bodyMat.emissive.setHex(0x6e260c);
      } else if (st.behavior === 'flinching') {
        // Staggered / parried reel-back pose!
        g.rotation.x = -0.28;
        g.rotation.z = tiltSign * -0.14;
        rec.leftArm.rotation.set(-0.35, 0, -0.65);
        rec.rightArm.rotation.set(-0.35, 0, 0.65);
        rec.leftLeg.rotation.x = -0.2;
        rec.rightLeg.rotation.x = 0.2;
        rec.bodyMat.emissive.setHex(st.hitFlash > 0.15 ? 0x6e1812 : 0x1f2822);
      } else {
        // Classic creepy zombie outstretched reaching arms + asymmetric dragging shamble!
        const isCharging = st.behavior === 'charging';
        g.rotation.x = isCharging ? 0.26 : 0.15;
        g.rotation.z = Math.sin(st.animPhase * 0.5) * (isCharging ? 0.09 : 0.13);
        const reachSway = Math.sin(st.animPhase) * (isCharging ? 0.55 : 0.22);
        rec.leftArm.rotation.set(-1.18 + reachSway, 0, -0.08);
        rec.rightArm.rotation.set(-1.05 - reachSway * 0.85, 0, 0.08);
        const limp = Math.sin(st.animPhase) * (st.behavior === 'stalking_treeline' ? 0.32 : 0.78);
        rec.leftLeg.rotation.x = -limp * 0.65; // Dragging torn leg
        rec.rightLeg.rotation.x = limp * 0.85;
        rec.bodyMat.emissive.setHex(st.hitFlash > 0.15 ? 0x6e1812 : 0x000000);
      }

      rec.fireMesh.visible = st.burnTimer > 0;
      if (rec.fireMesh.visible) {
        rec.fireMesh.scale.setScalar(0.85 + Math.sin(elapsed * 28) * 0.2);
      }
    }
  }

  public dispose(): void {
    const disposedGeoms = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    this.sharedDynamicCrowns.coniferUpperBoughs.dispose();
    this.sharedDynamicCrowns.palmUpperFronds.dispose();

    this.root.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.InstancedMesh
      ) {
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
