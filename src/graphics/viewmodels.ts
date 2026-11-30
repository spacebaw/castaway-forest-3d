import * as THREE from 'three';
import { FishingState, InventoryState, PlayerState, WeaponId } from '../types';
import { ProceduralTextureSet } from './textures';
import { clamp } from '../math/prng';

export class FirstPersonViewmodels {
  public readonly vmScene = new THREE.Scene();
  public readonly vmCamera = new THREE.PerspectiveCamera(62, 16 / 9, 0.04, 10);

  // World lights attached to main player camera
  public readonly worldFlashlight: THREE.SpotLight;
  public readonly worldTorchLight: THREE.PointLight;

  private readonly rigRoot = new THREE.Group();
  private readonly rightHandPivot = new THREE.Group();
  private readonly leftShoulderLogs = new THREE.Group();
  private readonly leftHandFlashlight = new THREE.Group();

  private readonly weaponGroups: Record<WeaponId, THREE.Group>;
  private bowStringLine!: THREE.Line;
  private bowArrowMesh!: THREE.Group;
  private bowRightDrawHand!: THREE.Group;
  private rodFlexGroup!: THREE.Group;
  private torchFlameGroup!: THREE.Group;
  private flareMuzzleFlash!: THREE.Mesh;
  private flashlightBeamCone!: THREE.Mesh;

  // Animation state
  private bobTime = 0;
  private swayX = 0;
  private swayY = 0;
  private swingProgress = 0;
  private swingDuration = 0.38;
  private swingType: 'chop' | 'jab' | 'throw' | 'shove' | 'recoil' = 'chop';
  private guardBlend = 0;

  constructor(worldCamera: THREE.PerspectiveCamera, textures: ProceduralTextureSet) {
    // Crisp rim & top key lighting for tactical hands, brushed steel & wood grain
    const vmHemi = new THREE.HemisphereLight(0xc2dbf2, 0x26211b, 0.88);
    const vmKey = new THREE.DirectionalLight(0xfff1dc, 1.45);
    vmKey.position.set(1.3, 2.2, 1.6);
    const vmRim = new THREE.DirectionalLight(0x8bb8e8, 0.45);
    vmRim.position.set(-1.5, 0.8, -0.8);
    this.vmScene.add(vmHemi, vmKey, vmRim);
    this.vmScene.add(this.vmCamera);
    this.vmCamera.add(this.rigRoot);

    const sleeveMat = new THREE.MeshStandardMaterial({
      map: textures.gloveFabric,
      normalMap: textures.gloveNormal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      color: 0x2b3228,
      roughness: 0.86,
    });
    const gloveLeatherMat = new THREE.MeshStandardMaterial({
      map: textures.gloveFabric,
      normalMap: textures.gloveNormal,
      color: 0x1e211e,
      roughness: 0.68,
      metalness: 0.08,
    });
    const knuckleArmorMat = new THREE.MeshStandardMaterial({
      map: textures.tacticalSteel,
      normalMap: textures.metalNormal,
      color: 0x191c20,
      roughness: 0.36,
      metalness: 0.55,
    });
    const skinWristMat = new THREE.MeshStandardMaterial({
      color: 0xa97d60,
      roughness: 0.76,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      map: textures.tacticalSteel,
      normalMap: textures.metalNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      color: 0x2c3239,
      roughness: 0.32,
      metalness: 0.86,
    });
    const edgeSteelMat = new THREE.MeshStandardMaterial({
      color: 0xd0dae3,
      roughness: 0.16,
      metalness: 0.96,
    });
    const flintMat = new THREE.MeshStandardMaterial({
      map: textures.rock,
      normalMap: textures.rockNormal,
      color: 0x353a40,
      roughness: 0.34,
      metalness: 0.2,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      map: textures.bark,
      normalMap: textures.barkNormal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      color: 0x785a3e,
      roughness: 0.84,
    });
    const corkMat = new THREE.MeshStandardMaterial({
      map: textures.terrainDetail,
      color: 0xb59162,
      roughness: 0.92,
    });
    const logEndMat = new THREE.MeshStandardMaterial({
      map: textures.woodEnd,
      normalMap: textures.woodEndNormal,
      roughness: 0.82,
    });
    const cordMat = new THREE.MeshStandardMaterial({
      map: textures.gloveFabric,
      normalMap: textures.gloveNormal,
      color: 0x525a40,
      roughness: 0.88,
    });
    const resinMat = new THREE.MeshStandardMaterial({
      color: 0xe38f24,
      emissive: 0x592604,
      roughness: 0.14,
    });

    // Helper: Detailed Tactical Forearm + Cuff + Wrist Watch (left) + Knuckle Plate + Thumb + 4 Curled Fingers
    const makeArm = (side: 1 | -1, gripping = true): THREE.Group => {
      const g = new THREE.Group();

      // Ripstop jacket forearm & rolled cuff
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.058, 0.35, 12), sleeveMat);
      sleeve.rotation.x = Math.PI * 0.5;
      sleeve.position.set(0, -0.04, 0.23);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.011, 7, 14), sleeveMat);
      cuff.position.set(0, -0.025, 0.06);
      g.add(sleeve, cuff);

      const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.043, 0.055, 10), skinWristMat);
      wrist.rotation.x = Math.PI * 0.5;
      wrist.position.set(0, -0.02, 0.03);
      g.add(wrist);

      // Luminous Tactical Field Watch on Left Wrist!
      if (side === -1) {
        const strap = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.008, 6, 14), cordMat);
        strap.position.set(0, -0.02, 0.035);
        const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.012, 12), steelMat);
        bezel.position.set(0.015, 0.018, 0.035);
        const dial = new THREE.Mesh(
          new THREE.CircleGeometry(0.016, 12),
          new THREE.MeshBasicMaterial({ color: 0x58e69c })
        );
        dial.rotation.x = -Math.PI * 0.5;
        dial.position.set(0.015, 0.025, 0.035);
        g.add(strap, bezel, dial);
      }

      // Sculpted Glove Palm + Molded Carbon Knuckle Guard
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.042, 0.088), gloveLeatherMat);
      palm.position.set(side * -0.004, -0.008, -0.028);
      const knuckleGuard = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.016, 0.032), knuckleArmorMat);
      knuckleGuard.position.set(side * -0.004, 0.018, -0.052);
      g.add(palm, knuckleGuard);

      // Opposing Thumb
      const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.056, 8), gloveLeatherMat);
      thumb.position.set(side * -0.044, -0.004, -0.038);
      thumb.rotation.set(gripping ? 0.55 : 0.85, side * 0.42, side * -0.45);
      g.add(thumb);

      // 4 Articulated Fingers (curled around haft when gripping, guarded fist otherwise)
      for (let f = 0; f < 4; f++) {
        const fx = side * (-0.03 + f * 0.019);
        const fLen = f === 1 || f === 2 ? 0.048 : 0.042;
        const prox = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.011, fLen, 7), gloveLeatherMat);
        prox.position.set(fx, -0.006, -0.078);
        prox.rotation.x = gripping ? 1.15 : 1.45;
        const dist = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.0095, 0.034, 7), gloveLeatherMat);
        dist.position.set(fx, -0.028, gripping ? -0.082 : -0.068);
        dist.rotation.x = gripping ? 2.35 : 2.75;
        g.add(prox, dist);
      }

      return g;
    };

    // 1. HANDS (Tactical CQC Guard)
    const handsGroup = new THREE.Group();
    const hRight = makeArm(1, false);
    hRight.position.set(0.22, -0.24, -0.38);
    hRight.rotation.set(0.32, -0.24, 0.16);
    const hLeft = makeArm(-1, false);
    hLeft.position.set(-0.22, -0.25, -0.4);
    hLeft.rotation.set(0.28, 0.26, -0.16);
    handsGroup.add(hRight, hLeft);

    // 2. BEARDED TACTICAL SURVIVAL TOMAHAWK AXE
    const axeGroup = new THREE.Group();
    const axeArm = makeArm(1, true);
    axeArm.position.set(0.255, -0.26, -0.44);
    axeArm.rotation.set(0.18, -0.15, 0.08);

    const axeRig = new THREE.Group();
    axeRig.position.set(0.25, -0.08, -0.48);
    axeRig.rotation.x = 0.22;

    // Contoured G10/steel full-tang haft + ribbed paracord grip + pommel lanyard ring
    const haft = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.58, 0.042), steelMat);
    const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.045, 0.058), steelMat);
    pommel.position.set(0, -0.29, 0.008);
    for (let r = 0; r < 9; r++) {
      const wrapRing = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.0065, 6, 12), cordMat);
      wrapRing.rotation.x = Math.PI * 0.5;
      wrapRing.scale.set(0.75, 1.15, 1.0);
      wrapRing.position.set(0, -0.24 + r * 0.024, 0);
      axeRig.add(wrapRing);
    }

    // Bearded axe head + lower beard hook + polished convex cutting bevel + rear breaching spike + hex bolts
    const axeCheek = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.125, 0.175), steelMat);
    axeCheek.position.set(0, 0.22, -0.055);
    const axeBeard = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.065, 0.068), steelMat);
    axeBeard.position.set(0, 0.145, -0.105);
    axeBeard.rotation.x = 0.24;

    // Curved sharpened mirror-steel bit bevel
    const axeBit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.012, 14, 1, false, -0.58, 1.16),
      edgeSteelMat
    );
    axeBit.rotation.z = Math.PI * 0.5;
    axeBit.rotation.y = Math.PI * 0.5;
    axeBit.position.set(0, 0.2, -0.065);

    const backSpike = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.115, 4), steelMat);
    backSpike.rotation.x = Math.PI * 0.5;
    backSpike.position.set(0, 0.225, 0.085);

    for (const by of [0.19, 0.25]) {
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.036, 6), edgeSteelMat);
      bolt.rotation.z = Math.PI * 0.5;
      bolt.position.set(0, by, 0);
      axeRig.add(bolt);
    }

    axeRig.add(haft, pommel, axeCheek, axeBeard, axeBit, backSpike);
    axeGroup.add(axeArm, axeRig);

    // 3. CRAFTED KNAPPED-FLINT HUNTING SPEAR
    const spearGroup = new THREE.Group();
    const spearArm = makeArm(1, true);
    spearArm.position.set(0.27, -0.25, -0.42);

    const spearShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.021, 1.58, 10), woodMat);
    spearShaft.rotation.x = Math.PI * 0.5 - 0.08;
    spearShaft.position.set(0.26, -0.18, -0.63);

    const spearGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.24, 10), cordMat);
    spearGrip.rotation.x = Math.PI * 0.5 - 0.08;
    spearGrip.position.set(0.26, -0.2, -0.42);

    const spearLash = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.023, 0.11, 9), cordMat);
    spearLash.rotation.x = Math.PI * 0.5 - 0.08;
    spearLash.position.set(0.26, -0.12, -1.36);

    const spearTip = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.24, 4), flintMat);
    spearTip.scale.set(0.48, 1.0, 1.25);
    spearTip.rotation.x = -Math.PI * 0.5 - 0.08;
    spearTip.position.set(0.26, -0.1, -1.5);

    spearGroup.add(spearArm, spearShaft, spearGrip, spearLash, spearTip);

    // 4. RECURVE SAPLING HUNTING BOW + ANIMATED BOWSTRING, FEATHERED ARROW & RIGHT DRAW HAND
    const bowGroup = new THREE.Group();
    const bowLeftArm = makeArm(-1, true);
    bowLeftArm.position.set(-0.13, -0.21, -0.52);
    bowLeftArm.rotation.set(0.08, 0.22, -0.22);

    const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 10), cordMat);
    riser.position.set(-0.07, -0.15, -0.58);
    riser.rotation.z = -0.22;

    const limbUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.018, 0.44, 9), woodMat);
    limbUpper.position.set(-0.125, 0.09, -0.57);
    limbUpper.rotation.z = -0.22;
    limbUpper.rotation.x = -0.16;

    const limbLower = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.009, 0.44, 9), woodMat);
    limbLower.position.set(-0.015, -0.39, -0.57);
    limbLower.rotation.z = -0.22;
    limbLower.rotation.x = 0.16;

    const stringGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.175, 0.29, -0.53),
      new THREE.Vector3(-0.07, -0.14, -0.53),
      new THREE.Vector3(0.035, -0.57, -0.53),
    ]);
    this.bowStringLine = new THREE.Line(
      stringGeom,
      new THREE.LineBasicMaterial({ color: 0xe2ddd0 })
    );

    this.bowArrowMesh = new THREE.Group();
    const arrShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.72, 7), woodMat);
    arrShaft.rotation.x = Math.PI * 0.5;
    const arrHead = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.085, 4), flintMat);
    arrHead.scale.set(0.45, 1.0, 1.2);
    arrHead.rotation.x = -Math.PI * 0.5;
    arrHead.position.z = -0.38;
    const arrLash = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.035, 6), cordMat);
    arrLash.rotation.x = Math.PI * 0.5;
    arrLash.position.z = -0.33;
    this.bowArrowMesh.add(arrShaft, arrHead, arrLash);

    const vaneMat = new THREE.MeshStandardMaterial({ color: 0xded8ca, side: THREE.DoubleSide });
    for (let v = 0; v < 3; v++) {
      const vane = new THREE.Mesh(new THREE.PlaneGeometry(0.024, 0.095), vaneMat);
      const a = (v / 3) * Math.PI * 2;
      vane.rotation.x = Math.PI * 0.5;
      vane.rotation.y = a;
      vane.position.set(Math.cos(a) * 0.01, Math.sin(a) * 0.01, 0.29);
      this.bowArrowMesh.add(vane);
    }
    this.bowArrowMesh.position.set(-0.06, -0.14, -0.52);

    this.bowRightDrawHand = makeArm(1, true);
    this.bowRightDrawHand.position.set(0.02, -0.16, -0.18);
    this.bowRightDrawHand.rotation.set(0.05, 0.18, -0.35);

    bowGroup.add(
      bowLeftArm,
      riser,
      limbUpper,
      limbLower,
      this.bowStringLine,
      this.bowArrowMesh,
      this.bowRightDrawHand
    );

    // 5. TENSION SPINNING-REEL FISHING ROD WITH CORK GRIP & CERAMIC LINE GUIDES
    const rodGroup = new THREE.Group();
    const rodArm = makeArm(1, true);
    rodArm.position.set(0.25, -0.27, -0.42);
    this.rodFlexGroup = new THREE.Group();
    this.rodFlexGroup.position.set(0.24, -0.22, -0.45);

    const corkGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.28, 10), corkMat);
    corkGrip.rotation.x = -0.95;
    corkGrip.position.set(0, 0.05, -0.07);

    const rodBase = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.016, 0.58, 9), woodMat);
    rodBase.rotation.x = -0.95;
    rodBase.position.set(0, 0.22, -0.29);

    const rodTip = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.01, 0.68, 8), steelMat);
    rodTip.rotation.x = -1.05;
    rodTip.position.set(0, 0.53, -0.75);

    // Spinning Reel + Spool + Wire Bail + Crank Handle
    const reelStem = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.055, 0.018), steelMat);
    reelStem.position.set(0, 0.04, -0.12);
    const reelSpool = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.056, 12), edgeSteelMat);
    reelSpool.rotation.x = -0.95;
    reelSpool.position.set(0, 0.01, -0.14);
    const bailRing = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.0035, 6, 14), edgeSteelMat);
    bailRing.position.set(0, 0.02, -0.15);
    const crank = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.055, 6), steelMat);
    crank.rotation.z = Math.PI * 0.5;
    crank.position.set(-0.04, 0.01, -0.12);

    // 4 Line-guide eyelets along rod blank
    for (let gIdx = 0; gIdx < 4; gIdx++) {
      const f = (gIdx + 1) / 4;
      const guide = new THREE.Mesh(new THREE.TorusGeometry(0.014 - f * 0.006, 0.0022, 5, 10), edgeSteelMat);
      guide.position.set(0, 0.18 + f * 0.48, -0.24 - f * 0.68);
      this.rodFlexGroup.add(guide);
    }

    this.rodFlexGroup.add(corkGrip, rodBase, rodTip, reelStem, reelSpool, bailRing, crank);
    rodGroup.add(rodArm, this.rodFlexGroup);

    // 6. RESIN PITCH TORCH WITH DRIPPING AMBER SAP & GLOWING EMBER BUNDLE
    const torchGroup = new THREE.Group();
    const torchArm = makeArm(1, true);
    torchArm.position.set(0.26, -0.28, -0.44);

    const torchStick = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.026, 0.58, 9), woodMat);
    torchStick.position.set(0.25, -0.06, -0.48);
    torchStick.rotation.x = 0.2;

    const torchHead = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.034, 0.16, 10), cordMat);
    torchHead.position.set(0.25, 0.18, -0.53);
    torchHead.rotation.x = 0.2;

    const emberCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.044, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff5a14 })
    );
    emberCap.position.set(0.25, 0.25, -0.545);

    for (const [rx, ry, rz] of [[0.22, 0.12, -0.51], [0.28, 0.09, -0.50]] as const) {
      const sap = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 6), resinMat);
      sap.scale.set(0.8, 1.8, 0.8);
      sap.position.set(rx, ry, rz);
      torchGroup.add(sap);
    }

    this.torchFlameGroup = new THREE.Group();
    this.torchFlameGroup.position.set(0.25, 0.32, -0.555);
    const tOuter = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.28, 8),
      new THREE.MeshBasicMaterial({ color: 0xff6b14, transparent: true, opacity: 0.88 })
    );
    const tInner = new THREE.Mesh(
      new THREE.ConeGeometry(0.048, 0.18, 7),
      new THREE.MeshBasicMaterial({ color: 0xffe875 })
    );
    this.torchFlameGroup.add(tOuter, tInner);
    torchGroup.add(torchArm, torchStick, torchHead, emberCap, this.torchFlameGroup);

    // 7. 26.5MM SURVIVAL FLARE PISTOL (WITH TRITIUM IRON SIGHTS & MUZZLE FLASH)
    const flareGunGroup = new THREE.Group();
    const fgRightArm = makeArm(1, true);
    fgRightArm.position.set(0.21, -0.24, -0.4);
    fgRightArm.rotation.set(0.08, -0.06, 0.05);

    const gunRig = new THREE.Group();
    gunRig.position.set(0.2, -0.15, -0.46);

    const orangePolyMat = new THREE.MeshStandardMaterial({
      map: textures.tacticalSteel,
      normalMap: textures.metalNormal,
      color: 0xf05818,
      roughness: 0.36,
      metalness: 0.22,
    });

    const gripFrame = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.125, 0.048), steelMat);
    gripFrame.position.set(0, -0.065, 0.03);
    gripFrame.rotation.x = 0.28;

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.058, 0.13), steelMat);
    receiver.position.set(0, 0.005, -0.015);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.21, 14), orangePolyMat);
    barrel.rotation.x = Math.PI * 0.5;
    barrel.position.set(0, 0.018, -0.14);

    const boreHole = new THREE.Mesh(
      new THREE.CircleGeometry(0.019, 12),
      new THREE.MeshBasicMaterial({ color: 0x0c0a0a })
    );
    boreHole.rotation.y = Math.PI;
    boreHole.position.set(0, 0.018, -0.246);

    // Luminous green tritium iron sights for crisp [RMB] Aim-Down-Sights!
    const sightMat = new THREE.MeshBasicMaterial({ color: 0x62ff9c });
    for (const rx of [-0.011, 0.011]) {
      const rearDot = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.009, 0.006), sightMat);
      rearDot.position.set(rx, 0.042, -0.055);
      gunRig.add(rearDot);
    }
    const frontPost = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.012, 0.008), sightMat);
    frontPost.position.set(0, 0.046, -0.232);

    const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.026, 0.022), edgeSteelMat);
    hammer.position.set(0, 0.038, 0.045);
    hammer.rotation.x = -0.45;

    this.flareMuzzleFlash = new THREE.Mesh(
      new THREE.ConeGeometry(0.095, 0.24, 8),
      new THREE.MeshBasicMaterial({
        color: 0xff5a24,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.flareMuzzleFlash.rotation.x = -Math.PI * 0.5;
    this.flareMuzzleFlash.position.set(0, 0.018, -0.34);
    this.flareMuzzleFlash.visible = false;

    gunRig.add(gripFrame, receiver, barrel, boreHole, frontPost, hammer, this.flareMuzzleFlash);
    flareGunGroup.add(fgRightArm, gunRig);

    this.weaponGroups = {
      hands: handsGroup,
      axe: axeGroup,
      spear: spearGroup,
      bow: bowGroup,
      rod: rodGroup,
      torch: torchGroup,
      flare_gun: flareGunGroup,
    };

    for (const wg of Object.values(this.weaponGroups)) {
      this.rightHandPivot.add(wg);
    }
    this.rigRoot.add(this.rightHandPivot);

    // 7. Left-Shoulder Carried Normal-Mapped Timber Logs (1..3 visible logs!)
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.102, 0.98, 11),
        [woodMat, logEndMat, logEndMat]
      );
      log.rotation.x = Math.PI * 0.5 - 0.12;
      log.rotation.z = 0.08;
      log.position.set(-0.32 + (i % 2) * 0.09, -0.26 + i * 0.085, -0.42);
      this.leftShoulderLogs.add(log);
    }
    this.rigRoot.add(this.leftShoulderLogs);

    // 8. Left-Hand Machined Tactical Flashlight + Crenelated Bezel + Volumetric Beam Cone
    const flArm = makeArm(-1, true);
    flArm.position.set(0.02, -0.04, 0.08);
    flArm.rotation.set(0.12, 0.18, -0.15);

    const flBody = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.18, 12), steelMat);
    flBody.rotation.x = Math.PI * 0.5;
    const flHead = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.055, 12), steelMat);
    flHead.rotation.x = Math.PI * 0.5;
    flHead.position.z = -0.095;
    const flLens = new THREE.Mesh(
      new THREE.CircleGeometry(0.025, 12),
      new THREE.MeshBasicMaterial({ color: 0xf0f8ff })
    );
    flLens.rotation.y = Math.PI;
    flLens.position.z = -0.124;

    this.flashlightBeamCone = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 1.85, 14, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xdceeff,
        transparent: true,
        opacity: 0.055,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.flashlightBeamCone.rotation.x = Math.PI * 0.5;
    this.flashlightBeamCone.position.z = -1.05;

    this.leftHandFlashlight.add(flArm, flBody, flHead, flLens, this.flashlightBeamCone);
    this.leftHandFlashlight.position.set(-0.31, -0.22, -0.44);
    this.rigRoot.add(this.leftHandFlashlight);

    // 9. World-Space Flashlight & Held Torch Dynamic Lights
    this.worldFlashlight = new THREE.SpotLight(0xdceeff, 0, 52, Math.PI * 0.2, 0.45, 1.25);
    this.worldFlashlight.position.set(-0.22, -0.12, -0.2);
    this.worldFlashlight.target.position.set(0, -0.05, -12);
    worldCamera.add(this.worldFlashlight);
    worldCamera.add(this.worldFlashlight.target);

    this.worldTorchLight = new THREE.PointLight(0xff8426, 0, 18, 1.35);
    this.worldTorchLight.position.set(0.28, 0.12, -0.55);
    worldCamera.add(this.worldTorchLight);
  }

  public triggerSwing(type: 'chop' | 'jab' | 'throw' | 'shove' | 'recoil' = 'chop'): void {
    this.swingType = type;
    this.swingDuration =
      type === 'jab' || type === 'shove' ? 0.26 : type === 'recoil' ? 0.32 : 0.33;
    this.swingProgress = 0.001;
  }

  public addLookSway(deltaYaw: number, deltaPitch: number): void {
    this.swayX = clamp(this.swayX - deltaYaw * 0.45, -0.06, 0.06);
    this.swayY = clamp(this.swayY + deltaPitch * 0.45, -0.06, 0.06);
  }

  public resize(aspect: number): void {
    this.vmCamera.aspect = aspect;
    this.vmCamera.updateProjectionMatrix();
  }

  public getWorldRodTip(worldCamera: THREE.PerspectiveCamera): THREE.Vector3 {
    const tip = new THREE.Vector3(0.28, 0.18, -1.12);
    return worldCamera.localToWorld(tip);
  }

  public update(
    player: PlayerState,
    inv: InventoryState,
    fishing: FishingState,
    aimHoldAmount: number,
    elapsed: number,
    dt: number
  ): void {
    for (const [id, group] of Object.entries(this.weaponGroups)) {
      group.visible = id === player.equippedWeapon;
    }

    this.leftShoulderLogs.children.forEach((child, idx) => {
      child.visible = idx < inv.logs && player.equippedWeapon !== 'bow';
    });

    const showFlashlightMesh =
      player.flashlightOn && inv.logs === 0 && player.equippedWeapon !== 'bow';
    this.leftHandFlashlight.visible = showFlashlightMesh;
    this.flashlightBeamCone.visible = showFlashlightMesh;
    this.worldFlashlight.intensity = player.flashlightOn ? 5.2 : 0;

    const holdingTorch = player.equippedWeapon === 'torch';
    const flareFlashActive =
      player.equippedWeapon === 'flare_gun' &&
      this.swingType === 'recoil' &&
      this.swingProgress > 0 &&
      this.swingProgress < 0.28;
    if (this.flareMuzzleFlash) {
      this.flareMuzzleFlash.visible = flareFlashActive;
    }
    this.worldTorchLight.intensity = flareFlashActive
      ? 6.5
      : holdingTorch
      ? 3.3 + Math.sin(elapsed * 23) * 0.55
      : 0;
    if (holdingTorch) {
      this.torchFlameGroup.scale.set(
        1 + Math.sin(elapsed * 29) * 0.12,
        1 + Math.cos(elapsed * 24) * 0.18,
        1
      );
    }

    // Walk / Sprint weapon bob & look sway recovery
    const speedHoriz = Math.hypot(player.vx, player.vz);
    if (player.onGround && speedHoriz > 0.25) {
      this.bobTime += dt * (player.sprinting ? 13.5 : 8.8);
    } else {
      this.bobTime += dt * 1.6;
    }
    const bobAmp =
      player.onGround && speedHoriz > 0.25 ? (player.sprinting ? 0.022 : 0.011) : 0.0025;
    const bobX = Math.cos(this.bobTime * 0.5) * bobAmp;
    const bobY = Math.abs(Math.sin(this.bobTime)) * bobAmp * 1.25;

    this.swayX += (0 - this.swayX) * Math.min(1, dt * 8);
    this.swayY += (0 - this.swayY) * Math.min(1, dt * 8);

    this.rigRoot.position.set(bobX + this.swayX, -bobY + this.swayY, 0);

    this.rightHandPivot.position.set(0, 0, 0);
    this.rightHandPivot.rotation.set(0, 0, 0);

    // Defensive CQC Block / Guard Stance when holding [RMB] with Axe, Torch, or Hands!
    const targetGuard =
      player.blocking &&
      (player.equippedWeapon === 'axe' ||
        player.equippedWeapon === 'torch' ||
        player.equippedWeapon === 'hands')
        ? 1
        : 0;
    this.guardBlend += (targetGuard - this.guardBlend) * Math.min(1, dt * 14);
    if (this.guardBlend > 0.01 && this.swingProgress === 0) {
      const g = this.guardBlend;
      this.rightHandPivot.position.set(-0.18 * g, 0.11 * g, 0.08 * g);
      this.rightHandPivot.rotation.set(0.18 * g, 0.35 * g, 0.72 * g);
    }

    // Spear throw ready pose when holding RMB
    if (player.equippedWeapon === 'spear' && aimHoldAmount > 0.02 && this.swingProgress === 0) {
      this.rightHandPivot.position.set(
        0.06 * aimHoldAmount,
        0.19 * aimHoldAmount,
        0.16 * aimHoldAmount
      );
      this.rightHandPivot.rotation.set(0.28 * aimHoldAmount, 0, -0.15 * aimHoldAmount);
    }

    // Call-of-Duty style Aim-Down-Sights (ADS) centering for 26.5mm Flare Pistol when holding [RMB]!
    if (player.equippedWeapon === 'flare_gun' && aimHoldAmount > 0.01) {
      this.rightHandPivot.position.set(
        -0.2 * aimHoldAmount,
        0.105 * aimHoldAmount,
        0.09 * aimHoldAmount
      );
    }

    // Bowstring, Feathered Arrow & Right Draw-Hand animation
    if (player.equippedWeapon === 'bow') {
      const hasArrow = inv.arrows > 0;
      this.bowArrowMesh.visible = hasArrow;
      const pullZ = -0.53 + aimHoldAmount * 0.25;
      const sPos = this.bowStringLine.geometry.attributes.position as THREE.BufferAttribute;
      sPos.setXYZ(1, -0.07, -0.14, pullZ);
      sPos.needsUpdate = true;
      this.bowArrowMesh.position.z = -0.52 + aimHoldAmount * 0.25;
      this.bowRightDrawHand.visible = hasArrow || aimHoldAmount > 0.02;
      this.bowRightDrawHand.position.set(-0.04, -0.14, pullZ + 0.07);
      this.rightHandPivot.position.x = aimHoldAmount * 0.07;
    }

    // Fishing rod tension bend
    if (player.equippedWeapon === 'rod') {
      const bend = fishing.phase === 'reeling' ? (fishing.tension / 100) * 0.38 : 0;
      this.rodFlexGroup.rotation.x = -bend + Math.sin(elapsed * 18) * (bend * 0.18);
    }

    // Melee / Chop / Throw Swing Curve
    if (this.swingProgress > 0) {
      this.swingProgress += dt / this.swingDuration;
      if (this.swingProgress >= 1) {
        this.swingProgress = 0;
      } else {
        const p = this.swingProgress;
        if (this.swingType === 'chop') {
          if (p < 0.28) {
            const k = p / 0.28;
            this.rightHandPivot.rotation.set(0.45 * k, -0.2 * k, -0.35 * k);
            this.rightHandPivot.position.set(0.05 * k, 0.12 * k, 0.06 * k);
          } else if (p < 0.65) {
            const k = (p - 0.28) / 0.37;
            this.rightHandPivot.rotation.set(
              0.45 - 1.35 * k,
              -0.2 + 0.55 * k,
              -0.35 + 0.75 * k
            );
            this.rightHandPivot.position.set(
              0.05 - 0.16 * k,
              0.12 - 0.24 * k,
              0.06 - 0.22 * k
            );
          } else {
            const k = 1 - (p - 0.65) / 0.35;
            this.rightHandPivot.rotation.set(-0.9 * k, 0.35 * k, 0.4 * k);
            this.rightHandPivot.position.set(-0.11 * k, -0.12 * k, -0.16 * k);
          }
        } else if (this.swingType === 'shove') {
          const bash = Math.sin(p * Math.PI);
          this.rightHandPivot.position.set(-0.16 * bash, 0.09 * bash, -0.36 * bash);
          this.rightHandPivot.rotation.set(0.12 * bash, 0.25 * bash, 0.65 * bash);
        } else if (this.swingType === 'recoil') {
          // Punchy 26.5mm flare pistol upward muzzle flip & recovery!
          const kick = p < 0.22 ? p / 0.22 : 1 - (p - 0.22) / 0.78;
          this.rightHandPivot.position.z += 0.11 * kick;
          this.rightHandPivot.position.y += 0.045 * kick;
          this.rightHandPivot.rotation.x += 0.48 * kick;
        } else {
          const thrust = Math.sin(p * Math.PI);
          this.rightHandPivot.position.set(-0.04 * thrust, 0.04 * thrust, -0.44 * thrust);
          this.rightHandPivot.rotation.x = -0.18 * thrust;
        }
      }
    }
  }

  public renderOverlay(renderer: THREE.WebGLRenderer): void {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.vmScene, this.vmCamera);
    renderer.autoClear = prevAutoClear;
  }
}
