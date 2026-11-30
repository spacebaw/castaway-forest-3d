import * as THREE from 'three';
import { FlightIntroState } from '../sim/flightIntro';
import { ProceduralTextureSet } from './textures';
import { createRng } from '../math/prng';

export class FlightIntroRenderer {
  public readonly root = new THREE.Group();
  private readonly aircraftGroup = new THREE.Group();
  private readonly cockpitGroup = new THREE.Group();
  private readonly yokeGroup = new THREE.Group();
  private readonly fireCutoffHandle: THREE.Mesh;
  private readonly crackOverlay: THREE.Mesh;
  private readonly propLeft: THREE.Mesh;
  private readonly propRight: THREE.Mesh;
  private readonly engineFireGroup = new THREE.Group();
  private readonly engineFireLight: THREE.PointLight;
  private readonly cockpitAlarmLight: THREE.PointLight;
  private readonly cockpitDashLight: THREE.PointLight;
  private readonly stormHemiLight: THREE.HemisphereLight;
  private readonly lightningDirLight: THREE.DirectionalLight;

  private readonly nycGroup = new THREE.Group();
  private readonly cloudGroup = new THREE.Group();
  private readonly islandApproachGroup = new THREE.Group();
  private readonly rainLines: THREE.LineSegments;
  private readonly lightningBolt: THREE.Line;

  private readonly pfdCanvas: HTMLCanvasElement;
  private readonly pfdCtx: CanvasRenderingContext2D;
  private readonly pfdTexture: THREE.CanvasTexture;

  constructor(textures: ProceduralTextureSet) {
    const rng = createRng(7409);

    // ------------------------------------------------------------------------
    // 1. Live Cockpit Avionics Canvas (Artificial Horizon + Storm Radar)
    // ------------------------------------------------------------------------
    this.pfdCanvas = document.createElement('canvas');
    this.pfdCanvas.width = 512;
    this.pfdCanvas.height = 192;
    this.pfdCtx = this.pfdCanvas.getContext('2d')!;
    this.pfdTexture = new THREE.CanvasTexture(this.pfdCanvas);
    this.pfdTexture.colorSpace = THREE.SRGBColorSpace;

    // ------------------------------------------------------------------------
    // 2. Cockpit 3D Interior & Wings (Centered around Pilot Eye at (0, 0, 0))
    // ------------------------------------------------------------------------
    const darkTrim = new THREE.MeshStandardMaterial({
      color: 0x181c21,
      roughness: 0.78,
      metalness: 0.35,
    });
    const cabinWall = new THREE.MeshStandardMaterial({
      color: 0x22272e,
      roughness: 0.85,
      metalness: 0.2,
    });

    // Dashboard glareshield + Throttle Quadrant + Co-Pilot Seat
    const dash = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.58, 0.75), darkTrim);
    dash.position.set(0.32, -0.54, -0.92);
    this.cockpitGroup.add(dash);

    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 0.54), darkTrim);
    pedestal.position.set(0.36, -0.68, -0.52);
    this.cockpitGroup.add(pedestal);
    for (const lx of [0.31, 0.41]) {
      const leverShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.18, 6), cabinWall);
      leverShaft.position.set(lx, -0.42, -0.52);
      leverShaft.rotation.x = -0.35;
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.05, 8), darkTrim);
      knob.rotation.z = Math.PI * 0.5;
      knob.position.set(lx, -0.34, -0.55);
      this.cockpitGroup.add(leverShaft, knob);
    }

    const copilotSeat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.85, 0.14), cabinWall);
    copilotSeat.position.set(0.72, -0.35, 0.18);
    this.cockpitGroup.add(copilotSeat);

    // Avionics display screen
    const pfdScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(1.18, 0.36),
      new THREE.MeshBasicMaterial({ map: this.pfdTexture, fog: false })
    );
    pfdScreen.position.set(0.18, -0.43, -0.53);
    pfdScreen.rotation.x = -0.14;
    this.cockpitGroup.add(pfdScreen);

    // Cockpit floor, roof, side pillars
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 2.6), cabinWall);
    floor.position.set(0.32, -1.05, -0.2);
    this.cockpitGroup.add(floor);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 2.3), darkTrim);
    roof.position.set(0.32, 0.66, -0.15);
    this.cockpitGroup.add(roof);

    // Windshield frame A-pillars + center divider
    const pillarGeom = new THREE.BoxGeometry(0.07, 0.95, 0.08);
    const leftPillar = new THREE.Mesh(pillarGeom, darkTrim);
    leftPillar.position.set(-0.76, 0.14, -0.82);
    leftPillar.rotation.z = -0.18;
    leftPillar.rotation.x = 0.35;

    const centerPillar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.92, 0.06), darkTrim);
    centerPillar.position.set(0.32, 0.16, -0.95);
    centerPillar.rotation.x = 0.35;

    const rightPillar = new THREE.Mesh(pillarGeom, darkTrim);
    rightPillar.position.set(1.4, 0.14, -0.82);
    rightPillar.rotation.z = 0.18;
    rightPillar.rotation.x = 0.35;

    this.cockpitGroup.add(leftPillar, centerPillar, rightPillar);

    // Overhead Red Emergency Fire Cutoff T-Handle [E]
    this.fireCutoffHandle = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.09, 0.12),
      new THREE.MeshStandardMaterial({
        color: 0xd9251d,
        emissive: 0x6e0d08,
        roughness: 0.4,
      })
    );
    this.fireCutoffHandle.position.set(0.25, 0.52, -0.62);
    this.cockpitGroup.add(this.fireCutoffHandle);

    // Cracked windshield spiderweb lines (hidden until lightning strike)
    const crackCanvas = document.createElement('canvas');
    crackCanvas.width = 256;
    crackCanvas.height = 256;
    const cctx = crackCanvas.getContext('2d')!;
    cctx.strokeStyle = 'rgba(225,240,255,0.78)';
    cctx.lineWidth = 2;
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + 0.1;
      cctx.beginPath();
      cctx.moveTo(165, 110);
      cctx.lineTo(165 + Math.cos(ang) * 120, 110 + Math.sin(ang) * 110);
      cctx.stroke();
    }
    const crackTex = new THREE.CanvasTexture(crackCanvas);
    this.crackOverlay = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.95),
      new THREE.MeshBasicMaterial({
        map: crackTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        fog: false,
      })
    );
    this.crackOverlay.position.set(0.28, 0.12, -0.86);
    this.crackOverlay.visible = false;
    this.cockpitGroup.add(this.crackOverlay);

    // Pilot Control Yoke + Tactical Gloved Hands
    const yokeMat = new THREE.MeshStandardMaterial({
      map: textures.tacticalSteel,
      color: 0x22262b,
      roughness: 0.45,
      metalness: 0.65,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      map: textures.gloveFabric,
      color: 0x2e332b,
      roughness: 0.85,
    });

    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.36, 10), yokeMat);
    column.rotation.x = Math.PI / 2;
    column.position.set(0, 0, -0.14);
    this.yokeGroup.add(column);

    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), yokeMat);
    this.yokeGroup.add(crossbar);

    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.16, 10), yokeMat);
      horn.position.set(side * 0.17, 0.06, 0.01);
      horn.rotation.z = side * -0.12;
      this.yokeGroup.add(horn);

      // Gloved pilot hand gripping yoke horn
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.085, 0.09), gloveMat);
      hand.position.set(side * 0.17, 0.05, 0.03);
      this.yokeGroup.add(hand);

      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.052, 0.34, 10), gloveMat);
      forearm.position.set(side * 0.21, -0.09, 0.18);
      forearm.rotation.x = 1.15;
      forearm.rotation.z = side * -0.18;
      this.yokeGroup.add(forearm);
    }

    this.yokeGroup.position.set(-0.02, -0.34, -0.44);
    this.cockpitGroup.add(this.yokeGroup);

    // Exterior Left & Right Wings + Twin Turboprop Nacelles
    const wingMat = new THREE.MeshStandardMaterial({
      map: textures.fuselageMetal,
      roughness: 0.45,
      metalness: 0.6,
    });
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.18, 1.75), wingMat);
      wing.position.set(side * 4.8, -0.42, 0.35);
      this.aircraftGroup.add(wing);

      const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.32, 2.2, 14), wingMat);
      nacelle.rotation.x = Math.PI / 2;
      nacelle.position.set(side * 3.3, -0.48, -0.35);
      this.aircraftGroup.add(nacelle);
    }

    const propMat = new THREE.MeshBasicMaterial({
      color: 0x9aa6b2,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.propLeft = new THREE.Mesh(new THREE.CircleGeometry(1.05, 18), propMat);
    this.propLeft.position.set(-3.3, -0.48, -1.48);
    this.propRight = new THREE.Mesh(new THREE.CircleGeometry(1.05, 18), propMat.clone());
    this.propRight.position.set(3.3, -0.48, -1.48);
    this.aircraftGroup.add(this.propLeft, this.propRight);

    // Starboard Engine 3D Fire & Smoke Plume
    for (let i = 0; i < 8; i++) {
      const isSmoke = i >= 4;
      const cone = new THREE.Mesh(
        new THREE.SphereGeometry(isSmoke ? 0.55 + i * 0.12 : 0.36 + i * 0.08, 10, 10),
        new THREE.MeshBasicMaterial({
          color: isSmoke ? 0x191818 : i % 2 === 0 ? 0xff6a00 : 0xffcc33,
          transparent: true,
          opacity: isSmoke ? 0.65 : 0.88,
          fog: false,
        })
      );
      cone.position.set(0, (i - 2) * 0.12, i * 0.62);
      this.engineFireGroup.add(cone);
    }
    this.engineFireGroup.position.set(3.3, -0.35, -0.9);
    this.engineFireGroup.visible = false;
    this.aircraftGroup.add(this.engineFireGroup);

    this.engineFireLight = new THREE.PointLight(0xff5500, 0, 18);
    this.engineFireLight.position.set(3.1, 0.2, -0.6);
    this.aircraftGroup.add(this.engineFireLight);

    this.cockpitDashLight = new THREE.PointLight(0x52a8ff, 1.1, 3.5);
    this.cockpitDashLight.position.set(0.15, -0.1, -0.38);
    this.cockpitGroup.add(this.cockpitDashLight);

    this.cockpitAlarmLight = new THREE.PointLight(0xff1e14, 0, 4.5);
    this.cockpitAlarmLight.position.set(0.25, 0.42, -0.35);
    this.cockpitGroup.add(this.cockpitAlarmLight);

    // Dedicated dusk/storm ambient + lightning flash directional light (isolated to flight scene)
    this.stormHemiLight = new THREE.HemisphereLight(0x3a4f70, 0x10141c, 0.55);
    this.root.add(this.stormHemiLight);

    this.lightningDirLight = new THREE.DirectionalLight(0xdceeff, 0.35);
    this.lightningDirLight.position.set(18, 45, -60);
    this.root.add(this.lightningDirLight);

    this.aircraftGroup.add(this.cockpitGroup);
    this.root.add(this.aircraftGroup);

    // ------------------------------------------------------------------------
    // 3. Dusk Illuminated 3D NYC Manhattan Skyline
    // ------------------------------------------------------------------------
    const winCanvas = document.createElement('canvas');
    winCanvas.width = 128;
    winCanvas.height = 256;
    const wctx = winCanvas.getContext('2d')!;
    wctx.fillStyle = '#0d131d';
    wctx.fillRect(0, 0, 128, 256);
    for (let wy = 6; wy < 250; wy += 8) {
      for (let wx = 4; wx < 124; wx += 8) {
        if (rng() < 0.58) {
          wctx.fillStyle = rng() < 0.75 ? '#ffcf87' : '#9ad2ff';
          wctx.fillRect(wx, wy, 4, 5);
        }
      }
    }
    const nycTex = new THREE.CanvasTexture(winCanvas);
    nycTex.wrapS = nycTex.wrapT = THREE.RepeatWrapping;
    nycTex.colorSpace = THREE.SRGBColorSpace;

    const towerMat = new THREE.MeshBasicMaterial({ map: nycTex });

    for (let i = 0; i < 68; i++) {
      const bw = 14 + rng() * 24;
      const bd = 14 + rng() * 24;
      const bh = 45 + Math.pow(rng(), 1.5) * 195;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), towerMat);
      mesh.position.set((rng() * 2 - 1) * 340 - 60, bh * 0.5 - 210, -140 - rng() * 380);
      this.nycGroup.add(mesh);
    }

    // Iconic One WTC + Illuminated Spire
    const wtcBody = new THREE.Mesh(new THREE.BoxGeometry(28, 290, 28), towerMat);
    wtcBody.position.set(-95, -65, -260);
    const wtcSpire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.6, 2.2, 68, 8),
      new THREE.MeshBasicMaterial({ color: 0xdbeeff })
    );
    wtcSpire.position.set(-95, 114, -260);
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(2.5, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2b2b })
    );
    beacon.position.set(-95, 148, -260);
    this.nycGroup.add(wtcBody, wtcSpire, beacon);

    // Hudson / Atlantic dark dusk water surface below NYC
    const duskBay = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 2400),
      new THREE.MeshBasicMaterial({ color: 0x070d17 })
    );
    duskBay.rotation.x = -Math.PI / 2;
    duskBay.position.y = -210;
    this.nycGroup.add(duskBay);
    this.root.add(this.nycGroup);

    // ------------------------------------------------------------------------
    // 4. Storm Cloud Volumes, Rain Streaks & Jagged 3D Lightning Bolt
    // ------------------------------------------------------------------------
    const cloudMat = new THREE.MeshLambertMaterial({
      color: 0x141b26,
      transparent: true,
      opacity: 0.75,
    });

    for (let i = 0; i < 42; i++) {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(26 + rng() * 38, 1), cloudMat);
      puff.position.set((rng() * 2 - 1) * 190, (rng() * 2 - 1) * 65, -40 - rng() * 520);
      this.cloudGroup.add(puff);
    }
    this.root.add(this.cloudGroup);

    // 450 high-speed rain streaks rushing past windshield
    const rainCount = 450;
    const rainVerts = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const rx = (rng() * 2 - 1) * 18;
      const ry = (rng() * 2 - 1) * 10;
      const rz = -rng() * 60;
      rainVerts[i * 6] = rx;
      rainVerts[i * 6 + 1] = ry;
      rainVerts[i * 6 + 2] = rz;
      rainVerts[i * 6 + 3] = rx;
      rainVerts[i * 6 + 4] = ry - 0.35;
      rainVerts[i * 6 + 5] = rz + 2.8;
    }
    const rainGeom = new THREE.BufferGeometry();
    rainGeom.setAttribute('position', new THREE.BufferAttribute(rainVerts, 3));
    this.rainLines = new THREE.LineSegments(
      rainGeom,
      new THREE.LineBasicMaterial({
        color: 0x9ec0de,
        transparent: true,
        opacity: 0.48,
        fog: false,
      })
    );
    this.root.add(this.rainLines);

    // Jagged 3D Lightning Bolt
    const boltPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
      boltPts.push(new THREE.Vector3(0, 60 - i * 8, -120));
    }
    const boltGeom = new THREE.BufferGeometry().setFromPoints(boltPts);
    this.lightningBolt = new THREE.Line(
      boltGeom,
      new THREE.LineBasicMaterial({ color: 0xe8f4ff, fog: false })
    );
    this.lightningBolt.visible = false;
    this.root.add(this.lightningBolt);

    // Approaching Dark Forested Island Silhouette (for final emergency glide)
    const islSil = new THREE.Mesh(
      new THREE.ConeGeometry(160, 52, 9),
      new THREE.MeshBasicMaterial({ color: 0x0b1312 })
    );
    islSil.scale.set(1.6, 1, 1.1);
    const surfStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(280, 36),
      new THREE.MeshBasicMaterial({ color: 0x6f858d, transparent: true, opacity: 0.55 })
    );
    surfStrip.rotation.x = -Math.PI / 2;
    surfStrip.position.set(0, -24, 95);
    this.islandApproachGroup.add(islSil, surfStrip);
    this.islandApproachGroup.visible = false;
    this.root.add(this.islandApproachGroup);
  }

  public update(
    state: FlightIntroState,
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    dt: number,
    isTitlePreview = false
  ): void {
    const t = state.elapsed;

    // Spin propellers
    this.propLeft.rotation.z += dt * 42;
    if (!state.engineFire || !state.fireSuppressed) {
      this.propRight.rotation.z += dt * (state.engineFire ? 14 : 42);
    }

    // Yoke & aircraft banking
    this.yokeGroup.rotation.z = -state.roll * 1.15;
    this.yokeGroup.position.z = -0.44 + state.pitch * 0.14;

    this.aircraftGroup.rotation.z = -state.roll * 0.42;
    this.aircraftGroup.rotation.x = state.pitch * 0.35;

    // Camera inside pilot seat with realistic turbulence jitter
    const shakeAmp = isTitlePreview ? 0.004 : state.turbulenceShake * 0.028;
    camera.position.set(
      Math.sin(t * 27.3) * shakeAmp,
      Math.cos(t * 31.1) * shakeAmp,
      Math.sin(t * 19.7) * shakeAmp * 0.5
    );
    camera.rotation.set(
      state.pitch * 0.25 + Math.cos(t * 21) * shakeAmp * 0.4,
      0,
      -state.roll * 0.52
    );

    // NYC Skyline recedes behind/below as we fly into storm
    this.nycGroup.visible = isTitlePreview || t < 15.0;
    this.nycGroup.position.set(-state.lateralOffset * 1.4, -t * 6.5, t * 32.0);

    // Move storm clouds & rain streaks past cockpit
    for (const child of this.cloudGroup.children) {
      child.position.z += dt * 95;
      if (child.position.z > 25) {
        child.position.z -= 540;
      }
    }

    const rPos = this.rainLines.geometry.attributes.position as THREE.BufferAttribute;
    const rainSpeed = isTitlePreview ? 28 : 92;
    for (let i = 0; i < rPos.count; i += 2) {
      let z0 = rPos.getZ(i) + rainSpeed * dt;
      if (z0 > 2) z0 -= 60;
      rPos.setZ(i, z0);
      rPos.setZ(i + 1, z0 + 2.8);
    }
    rPos.needsUpdate = true;

    // Starboard Engine Fire & Cockpit Alarm Lights
    this.engineFireGroup.visible = state.engineFire;
    this.crackOverlay.visible = state.windshieldCracked;
    if (state.engineFire) {
      const flicker = 0.75 + Math.sin(t * 38) * 0.25;
      this.engineFireLight.intensity = (state.fireSuppressed ? 3.0 : 8.5) * flicker;
      const alarmPulse = Math.sin(t * 12) > 0 ? 2.6 : 0.25;
      this.cockpitAlarmLight.intensity = alarmPulse;
      this.fireCutoffHandle.position.y = state.fireSuppressed ? 0.43 : 0.52;

      this.engineFireGroup.children.forEach((c, idx) => {
        const s = (state.fireSuppressed ? 0.52 : 1.0) * (0.85 + Math.sin(t * 25 + idx) * 0.22);
        c.scale.setScalar(s);
      });
    } else {
      this.engineFireLight.intensity = 0;
      this.cockpitAlarmLight.intensity = 0;
    }

    // Lightning bolt & storm sky flash
    this.lightningBolt.visible = state.lightningFlash > 0.35;
    if (this.lightningBolt.visible) {
      const bPos = this.lightningBolt.geometry.attributes.position as THREE.BufferAttribute;
      const strikeWing = state.stage === 'engine_fire_glide' && t < 16.5;
      const targetX = strikeWing ? 3.3 : Math.sin(t * 7) * 45;
      const targetZ = strikeWing ? -1.0 : -110;
      for (let i = 0; i < bPos.count; i++) {
        const frac = i / (bPos.count - 1);
        bPos.setXYZ(
          i,
          targetX * frac + (1 - frac) * (targetX + 12) + (Math.random() - 0.5) * (strikeWing ? 1.5 : 8),
          55 * (1 - frac) + (strikeWing ? -0.4 : -35) * frac,
          -140 * (1 - frac) + targetZ * frac
        );
      }
      bPos.needsUpdate = true;
    }

    // Island silhouette approaching ahead in final glide
    this.islandApproachGroup.visible = state.islandVisibility > 0.02;
    if (this.islandApproachGroup.visible) {
      const distZ = -420 + state.islandVisibility * 335;
      const dropY = -75 + state.islandVisibility * 58;
      this.islandApproachGroup.position.set(-state.lateralOffset * 1.5, dropY, distZ);
    }

    // Storm background, lighting & fog
    const flash = state.lightningFlash;
    const duskFactor = isTitlePreview ? 1.0 : Math.max(0, 1 - t / 9.0);
    this.stormHemiLight.intensity = 0.28 + duskFactor * 0.38 + flash * 1.1;
    this.lightningDirLight.color.setHex(flash > 0.15 ? 0xe4f2ff : 0xc97b52);
    this.lightningDirLight.intensity = flash > 0.15 ? flash * 3.6 : duskFactor * 0.65;

    const bgHex = flash > 0.2 ? 0x5c7594 : isTitlePreview || t < 7 ? 0x101829 : 0x070b12;
    scene.background = new THREE.Color(bgHex);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.setHex(bgHex);
      scene.fog.density = 0.0042;
    }

    // Update Cockpit Avionics Canvas
    this.drawAvionics(state, t);
  }

  private drawAvionics(state: FlightIntroState, t: number): void {
    const ctx = this.pfdCtx;
    ctx.fillStyle = '#070d14';
    ctx.fillRect(0, 0, 512, 192);

    // Left: Artificial Horizon (ADI)
    ctx.save();
    ctx.beginPath();
    ctx.rect(14, 14, 210, 164);
    ctx.clip();
    ctx.translate(119, 96);
    ctx.rotate(-state.roll);
    const pitchPx = state.pitch * 110;
    ctx.fillStyle = '#1b558a';
    ctx.fillRect(-160, -160 + pitchPx, 320, 160);
    ctx.fillStyle = '#5e3d22';
    ctx.fillRect(-160, pitchPx, 320, 160);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-140, pitchPx);
    ctx.lineTo(140, pitchPx);
    ctx.stroke();
    ctx.restore();

    // Fixed yellow aircraft wings reticle
    ctx.strokeStyle = '#ffcc33';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(84, 96);
    ctx.lineTo(108, 96);
    ctx.moveTo(130, 96);
    ctx.lineTo(154, 96);
    ctx.stroke();

    // Digital Altitude & Speed
    ctx.fillStyle = '#7ef7b8';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(`SPD ${Math.round(state.airspeedKnots)} KT`, 20, 34);
    ctx.fillText(`ALT ${Math.round(state.altitudeFeet)} FT`, 20, 170);

    // Right: Storm Weather Radar + Warning Annunciators
    ctx.strokeStyle = '#1f4f3e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(370, 118, 68, Math.PI, Math.PI * 2);
    ctx.stroke();

    // Radar sweep line
    const sweepAng = Math.PI + ((Math.sin(t * 2.3) * 0.5 + 0.5) * Math.PI);
    ctx.strokeStyle = 'rgba(80,255,150,0.65)';
    ctx.beginPath();
    ctx.moveTo(370, 118);
    ctx.lineTo(370 + Math.cos(sweepAng) * 66, 118 + Math.sin(sweepAng) * 66);
    ctx.stroke();

    // Storm cell radar blips
    for (const h of state.hazards) {
      if (!h.active || h.zDist < 0 || h.zDist > 400) continue;
      const bx = 370 + (h.offsetX / 36) * 52;
      const by = 118 - (h.zDist / 400) * 62;
      ctx.fillStyle = '#ff3b2f';
      ctx.beginPath();
      ctx.arc(bx, by, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (state.engineFire) {
      ctx.fillStyle = Math.sin(t * 12) > 0 ? '#e01e16' : '#590b08';
      ctx.fillRect(245, 14, 250, 34);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(
        state.fireSuppressed ? 'ENG #2 OUT // GLIDE' : 'MASTER WARN: ENG #2 FIRE',
        254,
        36
      );
    } else {
      ctx.fillStyle = '#142923';
      ctx.fillRect(245, 14, 250, 30);
      ctx.fillStyle = '#6af0aa';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('WX RADAR // SQUALL AHEAD', 258, 34);
    }

    this.pfdTexture.needsUpdate = true;
  }
}
