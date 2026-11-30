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
  private rodFlexGroup!: THREE.Group;
  private torchFlameGroup!: THREE.Group;

  // Animation state
  private bobTime = 0;
  private swayX = 0;
  private swayY = 0;
  private swingProgress = 0; // 0 = idle, >0 = active swing
  private swingDuration = 0.38;
  private swingType: 'chop' | 'jab' | 'throw' = 'chop';

  constructor(worldCamera: THREE.PerspectiveCamera, textures: ProceduralTextureSet) {
    // Viewmodel lighting so hands/steel have crisp rim & top highlights even at night
    const vmHemi = new THREE.HemisphereLight(0xbfd8f0, 0x26221c, 0.85);
    const vmKey = new THREE.DirectionalLight(0xfff1dc, 1.35);
    vmKey.position.set(1.2, 2.0, 1.5);
    this.vmScene.add(vmHemi, vmKey);
    this.vmScene.add(this.vmCamera);
    this.vmCamera.add(this.rigRoot);

    const gloveMat = new THREE.MeshStandardMaterial({
      map: textures.gloveFabric,
      color: 0x2b3028,
      roughness: 0.84,
    });
    const skinWristMat = new THREE.MeshStandardMaterial({
      color: 0xa97d60,
      roughness: 0.78,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      map: textures.tacticalSteel,
      color: 0x2c3137,
      roughness: 0.34,
      metalness: 0.82,
    });
    const edgeSteelMat = new THREE.MeshStandardMaterial({
      color: 0xbac4ce,
      roughness: 0.22,
      metalness: 0.92,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      map: textures.bark,
      color: 0x6f5339,
      roughness: 0.86,
    });
    const logEndMat = new THREE.MeshStandardMaterial({
      map: textures.woodEnd,
      roughness: 0.82,
    });
    const cordMat = new THREE.MeshStandardMaterial({
      color: 0x4b533b,
      roughness: 0.9,
    });

    // Helper to build a tactical gloved forearm + hand
    const makeArm = (side: 1 | -1): THREE.Group => {
      const g = new THREE.Group();
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.058, 0.36, 10), gloveMat);
      sleeve.rotation.x = Math.PI / 2;
      sleeve.position.set(0, -0.04, 0.22);
      const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.045, 0.06, 10), skinWristMat);
      wrist.rotation.x = Math.PI / 2;
      wrist.position.set(0, -0.02, 0.03);
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.088, 0.095), gloveMat);
      palm.position.set(side * -0.005, 0, -0.03);
      g.add(sleeve, wrist, palm);
      return g;
    };

    // 1. HANDS (Bare tactical guard)
    const handsGroup = new THREE.Group();
    const hRight = makeArm(1);
    hRight.position.set(0.22, -0.24, -0.38);
    hRight.rotation.set(0.28, -0.22, 0.15);
    const hLeft = makeArm(-1);
    hLeft.position.set(-0.22, -0.26, -0.4);
    hLeft.rotation.set(0.25, 0.24, -0.15);
    handsGroup.add(hRight, hLeft);

    // 2. TACTICAL SURVIVAL AXE
    const axeGroup = new THREE.Group();
    const axeArm = makeArm(1);
    axeArm.position.set(0.26, -0.26, -0.44);
    axeArm.rotation.set(0.18, -0.15, 0.08);

    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.023, 0.56, 10), steelMat);
    haft.position.set(0.25, -0.08, -0.48);
    haft.rotation.x = 0.22;

    const gripWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.025, 0.22, 10), cordMat);
    gripWrap.position.set(0.25, -0.2, -0.45);
    gripWrap.rotation.x = 0.22;

    const axeHead = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.13, 0.19), steelMat);
    axeHead.position.set(0.25, 0.15, -0.55);
    axeHead.rotation.x = 0.22;

    const axeBevel = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.15, 0.045), edgeSteelMat);
    axeBevel.position.set(0.25, 0.14, -0.65);
    axeBevel.rotation.x = 0.22;

    const backSpike = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.09, 6), steelMat);
    backSpike.rotation.x = Math.PI / 2 + 0.22;
    backSpike.position.set(0.25, 0.16, -0.43);

    axeGroup.add(axeArm, haft, gripWrap, axeHead, axeBevel, backSpike);

    // 3. CRAFTED HUNTING SPEAR
    const spearGroup = new THREE.Group();
    const spearArm = makeArm(1);
    spearArm.position.set(0.27, -0.25, -0.42);
    const spearShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.021, 1.55, 8), woodMat);
    spearShaft.rotation.x = Math.PI / 2 - 0.08;
    spearShaft.position.set(0.26, -0.18, -0.62);
    const spearLash = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.09, 8), cordMat);
    spearLash.rotation.x = Math.PI / 2 - 0.08;
    spearLash.position.set(0.26, -0.12, -1.34);
    const spearTip = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.2, 5), edgeSteelMat);
    spearTip.rotation.x = -Math.PI / 2 - 0.08;
    spearTip.position.set(0.26, -0.1, -1.47);
    spearGroup.add(spearArm, spearShaft, spearLash, spearTip);

    // 4. SAPLING HUNTING BOW + ANIMATED BOWSTRING & ARROW
    const bowGroup = new THREE.Group();
    const bowLeftArm = makeArm(-1);
    bowLeftArm.position.set(-0.14, -0.22, -0.52);
    bowLeftArm.rotation.set(0.08, 0.22, -0.2);

    const limbUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.46, 8), woodMat);
    limbUpper.position.set(-0.12, 0.06, -0.58);
    limbUpper.rotation.z = -0.22;
    limbUpper.rotation.x = -0.14;

    const limbLower = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.46, 8), woodMat);
    limbLower.position.set(-0.02, -0.36, -0.58);
    limbLower.rotation.z = -0.22;
    limbLower.rotation.x = 0.14;

    const stringGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.17, 0.27, -0.54),
      new THREE.Vector3(-0.07, -0.15, -0.54),
      new THREE.Vector3(0.03, -0.56, -0.54),
    ]);
    this.bowStringLine = new THREE.Line(
      stringGeom,
      new THREE.LineBasicMaterial({ color: 0xdad5c8 })
    );

    this.bowArrowMesh = new THREE.Group();
    const arrShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.68, 6), woodMat);
    arrShaft.rotation.x = Math.PI / 2;
    const arrHead = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.07, 5), edgeSteelMat);
    arrHead.rotation.x = -Math.PI / 2;
    arrHead.position.z = -0.36;
    this.bowArrowMesh.add(arrShaft, arrHead);
    this.bowArrowMesh.position.set(-0.06, -0.14, -0.52);

    bowGroup.add(bowLeftArm, limbUpper, limbLower, this.bowStringLine, this.bowArrowMesh);

    // 5. TENSION FISHING ROD
    const rodGroup = new THREE.Group();
    const rodArm = makeArm(1);
    rodArm.position.set(0.25, -0.27, -0.42);
    this.rodFlexGroup = new THREE.Group();
    this.rodFlexGroup.position.set(0.24, -0.22, -0.45);
    const rodBase = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.02, 0.65, 8), woodMat);
    rodBase.rotation.x = -0.95;
    rodBase.position.set(0, 0.18, -0.24);
    const rodTip = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.012, 0.65, 8), steelMat);
    rodTip.rotation.x = -1.05;
    rodTip.position.set(0, 0.52, -0.74);
    const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.05, 10), steelMat);
    reel.rotation.z = Math.PI / 2;
    reel.position.set(-0.03, 0.04, -0.1);
    this.rodFlexGroup.add(rodBase, rodTip, reel);
    rodGroup.add(rodArm, this.rodFlexGroup);

    // 6. RESIN PITCH TORCH
    const torchGroup = new THREE.Group();
    const torchArm = makeArm(1);
    torchArm.position.set(0.26, -0.28, -0.44);
    const torchStick = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.56, 8), woodMat);
    torchStick.position.set(0.25, -0.06, -0.48);
    torchStick.rotation.x = 0.2;
    const torchHead = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.034, 0.14, 8), cordMat);
    torchHead.position.set(0.25, 0.18, -0.53);
    torchHead.rotation.x = 0.2;

    this.torchFlameGroup = new THREE.Group();
    this.torchFlameGroup.position.set(0.25, 0.3, -0.55);
    const tOuter = new THREE.Mesh(
      new THREE.ConeGeometry(0.085, 0.26, 7),
      new THREE.MeshBasicMaterial({ color: 0xff6b14, transparent: true, opacity: 0.88 })
    );
    const tInner = new THREE.Mesh(
      new THREE.ConeGeometry(0.045, 0.17, 6),
      new THREE.MeshBasicMaterial({ color: 0xffe46b })
    );
    this.torchFlameGroup.add(tOuter, tInner);
    torchGroup.add(torchArm, torchStick, torchHead, this.torchFlameGroup);

    this.weaponGroups = {
      hands: handsGroup,
      axe: axeGroup,
      spear: spearGroup,
      bow: bowGroup,
      rod: rodGroup,
      torch: torchGroup,
    };

    for (const wg of Object.values(this.weaponGroups)) {
      this.rightHandPivot.add(wg);
    }
    this.rigRoot.add(this.rightHandPivot);

    // 7. Left-Shoulder Carried Timber Logs (1..3 visible logs!)
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.1, 0.95, 9),
        [woodMat, logEndMat, logEndMat]
      );
      log.rotation.x = Math.PI / 2 - 0.12;
      log.rotation.z = 0.08;
      log.position.set(-0.32 + (i % 2) * 0.09, -0.26 + i * 0.085, -0.42);
      this.leftShoulderLogs.add(log);
    }
    this.rigRoot.add(this.leftShoulderLogs);

    // 8. Left-Hand Tactical Flashlight Body
    const flBody = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.18, 10), steelMat);
    flBody.rotation.x = Math.PI / 2;
    const flLens = new THREE.Mesh(
      new THREE.CircleGeometry(0.021, 10),
      new THREE.MeshBasicMaterial({ color: 0xeaf6ff })
    );
    flLens.rotation.y = Math.PI;
    flLens.position.z = -0.091;
    this.leftHandFlashlight.add(flBody, flLens);
    this.leftHandFlashlight.position.set(-0.31, -0.22, -0.44);
    this.rigRoot.add(this.leftHandFlashlight);

    // 9. World-Space Flashlight & Held Torch Dynamic Lights
    this.worldFlashlight = new THREE.SpotLight(0xdceeff, 0, 48, Math.PI * 0.19, 0.45, 1.3);
    this.worldFlashlight.position.set(-0.22, -0.12, -0.2);
    this.worldFlashlight.target.position.set(0, -0.05, -12);
    worldCamera.add(this.worldFlashlight);
    worldCamera.add(this.worldFlashlight.target);

    this.worldTorchLight = new THREE.PointLight(0xff8426, 0, 17, 1.4);
    this.worldTorchLight.position.set(0.28, 0.12, -0.55);
    worldCamera.add(this.worldTorchLight);
  }

  public triggerSwing(type: 'chop' | 'jab' | 'throw' = 'chop'): void {
    this.swingType = type;
    this.swingDuration = type === 'jab' ? 0.28 : 0.34;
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
    aimHoldAmount: number, // 0..1 for Bow Draw or Spear Aim
    elapsed: number,
    dt: number
  ): void {
    // Toggle visible weapon
    for (const [id, group] of Object.entries(this.weaponGroups)) {
      group.visible = id === player.equippedWeapon;
    }

    // Carried shoulder logs visibility (1..3)
    this.leftShoulderLogs.children.forEach((child, idx) => {
      child.visible = idx < inv.logs && player.equippedWeapon !== 'bow';
    });

    // Tactical flashlight & Torch world lighting
    this.leftHandFlashlight.visible = player.flashlightOn && inv.logs === 0;
    this.worldFlashlight.intensity = player.flashlightOn ? 4.8 : 0;

    const holdingTorch = player.equippedWeapon === 'torch';
    this.worldTorchLight.intensity = holdingTorch
      ? 3.1 + Math.sin(elapsed * 23) * 0.55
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
    const bobAmp = player.onGround && speedHoriz > 0.25 ? (player.sprinting ? 0.022 : 0.011) : 0.0025;
    const bobX = Math.cos(this.bobTime * 0.5) * bobAmp;
    const bobY = Math.abs(Math.sin(this.bobTime)) * bobAmp * 1.25;

    this.swayX += (0 - this.swayX) * Math.min(1, dt * 8);
    this.swayY += (0 - this.swayY) * Math.min(1, dt * 8);

    this.rigRoot.position.set(bobX + this.swayX, -bobY + this.swayY, 0);

    // Reset rightHandPivot transforms before applying swing / aim states
    this.rightHandPivot.position.set(0, 0, 0);
    this.rightHandPivot.rotation.set(0, 0, 0);

    // Spear throw ready pose when holding RMB
    if (player.equippedWeapon === 'spear' && aimHoldAmount > 0.02 && this.swingProgress === 0) {
      this.rightHandPivot.position.set(0.06 * aimHoldAmount, 0.19 * aimHoldAmount, 0.16 * aimHoldAmount);
      this.rightHandPivot.rotation.set(0.28 * aimHoldAmount, 0, -0.15 * aimHoldAmount);
    }

    // Bowstring draw animation
    if (player.equippedWeapon === 'bow') {
      const hasArrow = inv.arrows > 0;
      this.bowArrowMesh.visible = hasArrow;
      const pullZ = -0.54 + aimHoldAmount * 0.24;
      const sPos = this.bowStringLine.geometry.attributes.position as THREE.BufferAttribute;
      sPos.setXYZ(1, -0.07, -0.15, pullZ);
      sPos.needsUpdate = true;
      this.bowArrowMesh.position.z = -0.52 + aimHoldAmount * 0.24;
      this.rightHandPivot.position.x = aimHoldAmount * 0.07;
    }

    // Fishing rod tension bend
    if (player.equippedWeapon === 'rod') {
      const bend = fishing.phase === 'reeling' ? (fishing.tension / 100) * 0.36 : 0;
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
          // Windup (0..0.28) -> Heavy Diagonal Cleave (0.28..0.62) -> Recover (0.62..1)
          if (p < 0.28) {
            const k = p / 0.28;
            this.rightHandPivot.rotation.set(0.45 * k, -0.2 * k, -0.35 * k);
            this.rightHandPivot.position.set(0.05 * k, 0.12 * k, 0.06 * k);
          } else if (p < 0.65) {
            const k = (p - 0.28) / 0.37;
            this.rightHandPivot.rotation.set(0.45 - 1.35 * k, -0.2 + 0.55 * k, -0.35 + 0.75 * k);
            this.rightHandPivot.position.set(0.05 - 0.16 * k, 0.12 - 0.24 * k, 0.06 - 0.22 * k);
          } else {
            const k = 1 - (p - 0.65) / 0.35;
            this.rightHandPivot.rotation.set(-0.9 * k, 0.35 * k, 0.4 * k);
            this.rightHandPivot.position.set(-0.11 * k, -0.12 * k, -0.16 * k);
          }
        } else {
          // Forward Spear Thrust / Throw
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
