import * as THREE from 'three';
import { getTerrainHeight, WATER_LEVEL } from '../world/terrain';
import { AtmosphereSample } from '../sim/dayNight';

export class WaterAndSkySystem {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly waterMesh: THREE.Mesh;
  private readonly waterMaterial: THREE.ShaderMaterial;
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly skyDome: THREE.Mesh;
  private readonly stars: THREE.Points;
  private readonly moonMesh: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    // 1. Atmospheric Gradient Sky Dome with Rayleigh Horizon Haze & Cloud Wisps
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uTopColor: { value: new THREE.Color(0x274766) },
        uHorizonColor: { value: new THREE.Color(0x7c93a3) },
        uFogColor: { value: new THREE.Color(0x6d818e) },
        uSunDir: { value: new THREE.Vector3(0.4, 0.35, -0.6).normalize() },
        uSunColor: { value: new THREE.Color(0xffe6c2) },
        uSunStrength: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uFogColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunStrength;
        varying vec3 vWorldDir;

        float skyHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float skyNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(skyHash(i + vec2(0.0, 0.0)), skyHash(i + vec2(1.0, 0.0)), u.x),
            mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y * 0.85 + 0.12, 0.0001, 1.0);
          vec3 sky = mix(uHorizonColor, uTopColor, pow(h, 0.62));

          // Subtle high-altitude Pacific NW cirrus / marine cloud wisps
          if (dir.y > 0.03) {
            vec2 cloudUv = dir.xz / (dir.y + 0.22) * 1.45 + vec2(uTime * 0.006, -uTime * 0.003);
            float c1 = skyNoise(cloudUv * 2.1);
            float c2 = skyNoise(cloudUv * 5.2 + 3.7);
            float cloudMask = smoothstep(0.46, 0.84, c1 * 0.68 + c2 * 0.32) * smoothstep(0.03, 0.26, dir.y);
            vec3 cloudTint = mix(uHorizonColor * 1.18, uSunColor * 0.85, 0.35 * uSunStrength);
            sky = mix(sky, cloudTint, cloudMask * 0.28);
          }

          float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0001);
          sky += uSunColor * pow(sunAmt, 10.0) * 0.36 * uSunStrength;
          sky += uSunColor * pow(sunAmt, 260.0) * 1.85 * uSunStrength;

          gl_FragColor = vec4(sky, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>

          // Match Three.js FogExp2 output sRGB color right along the horizon band
          float horizonFog = 1.0 - smoothstep(-0.02, 0.14, dir.y);
          vec3 fogOut = linearToOutputTexel(vec4(uFogColor, 1.0)).rgb;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogOut, horizonFog * 0.85);
        }
      `,
    });

    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 20), this.skyMaterial);
    this.group.add(this.skyDome);

    // 2. Night Starfield + Pale Moon
    const starCount = 1150;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.88 + 0.08);
      const r = 820;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeom = new THREE.BufferGeometry();
    starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xdbe9ff,
      size: 2.2,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.stars = new THREE.Points(starGeom, starMat);
    this.group.add(this.stars);

    this.moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(18, 20, 20),
      new THREE.MeshBasicMaterial({ color: 0xe6f0ff, fog: false })
    );
    this.group.add(this.moonMesh);

    // 3. Dynamic Ocean Mesh with Precomputed Seafloor Depth Attribute for Multi-Band Surf!
    const oceanSize = 1100;
    const oceanSegs = 230;
    const waterGeom = new THREE.PlaneGeometry(oceanSize, oceanSize, oceanSegs, oceanSegs);
    waterGeom.rotateX(-Math.PI / 2);
    const wPos = waterGeom.attributes.position as THREE.BufferAttribute;
    const waterDepthAttr = new Float32Array(wPos.count);
    for (let i = 0; i < wPos.count; i++) {
      const wx = wPos.getX(i);
      const wz = wPos.getZ(i);
      const terrainH = Math.abs(wx) < 230 && Math.abs(wz) < 230 ? getTerrainHeight(wx, wz) : -16;
      waterDepthAttr[i] = WATER_LEVEL - terrainH; // Positive when underwater
    }
    waterGeom.setAttribute('aDepth', new THREE.BufferAttribute(waterDepthAttr, 1));

    this.waterMaterial = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.5).normalize() },
        uLightColor: { value: new THREE.Color(0xffe5bd) },
        uSkyColor: { value: new THREE.Color(0x557187) },
        uFogColor: { value: new THREE.Color(0x6d818e) },
        uFogDensity: { value: 0.005 },
      },
      vertexShader: /* glsl */ `
        attribute float aDepth;
        uniform float uTime;
        varying float vDepth;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vWaveCrest;

        void main() {
          vDepth = aDepth;
          vec3 p = position;

          float shoreDamp = clamp(aDepth / 2.1, 0.14, 1.0);
          float shoalSteepen = 1.0 + (1.0 - smoothstep(0.2, 2.8, abs(aDepth - 1.1))) * 0.42;

          float w1 = sin(p.x * 0.09 + uTime * 1.45 + p.z * 0.04) * 0.24 * shoalSteepen;
          float w2 = cos(p.z * 0.13 - uTime * 1.85 - p.x * 0.06) * 0.17;
          float w3 = sin((p.x + p.z) * 0.24 + uTime * 2.6) * 0.08;
          float w4 = cos((p.x - p.z * 1.3) * 0.42 - uTime * 3.1) * 0.035;

          float hDisp = (w1 + w2 + w3 + w4) * shoreDamp;
          p.y += hDisp;
          vWaveCrest = w1 + w2 + w3;

          float nx = (-0.09 * cos(p.x * 0.09 + uTime * 1.45 + p.z * 0.04) * 0.24 * shoalSteepen
                     - 0.24 * cos((p.x + p.z) * 0.24 + uTime * 2.6) * 0.08) * shoreDamp;
          float nz = ( 0.13 * sin(p.z * 0.13 - uTime * 1.85 - p.x * 0.06) * 0.17
                     - 0.24 * cos((p.x + p.z) * 0.24 + uTime * 2.6) * 0.08) * shoreDamp;
          vNormal = normalize(vec3(nx * 3.6, 1.0, nz * 3.6));

          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uLightColor;
        uniform vec3 uSkyColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying float vDepth;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying float vWaveCrest;

        void main() {
          vec3 viewVec = normalize(cameraPosition - vWorldPos);
          float dist = length(cameraPosition - vWorldPos);

          // Multi-scale wind chop normal detail
          float r1 = sin(vWorldPos.x * 0.95 + uTime * 2.3 + vWorldPos.z * 0.35) * 0.055;
          float r2 = cos(vWorldPos.z * 1.35 - uTime * 2.0 - vWorldPos.x * 0.42) * 0.055;
          float r3 = sin((vWorldPos.x - vWorldPos.z) * 3.1 + uTime * 3.8) * 0.024;
          vec3 n = normalize(vNormal + vec3(r1 + r3, 0.0, r2 - r3));

          // Turquoise-jade reef shallows -> cold North Atlantic abyssal slate
          vec3 reefGlow = vec3(0.09, 0.29, 0.30);
          vec3 midCol = vec3(0.04, 0.14, 0.19);
          vec3 deepCol = vec3(0.014, 0.048, 0.088);
          float dShallow = clamp(vDepth / 2.2, 0.0, 1.0);
          float dDeep = clamp((vDepth - 1.6) / 6.5, 0.0, 1.0);
          vec3 waterCol = mix(mix(reefGlow, midCol, dShallow), deepCol, dDeep);

          // Subsurface wave-crest translucency when backlit by low sun
          float backLight = pow(max(dot(viewVec, -normalize(uSunDir)), 0.0001), 3.0);
          waterCol += vec3(0.05, 0.20, 0.18) * backLight * clamp(vWaveCrest + 0.25, 0.0, 1.0) * 0.55;

          // Schlick Fresnel sky reflection
          float ndv = clamp(dot(viewVec, n), 0.0, 1.0);
          float fresnel = pow(max(1.0 - ndv, 0.0001), 4.2);
          waterCol = mix(waterCol, uSkyColor * 0.72, clamp(fresnel * 0.84, 0.0, 0.86));

          // Crisp HDR specular sun/moon glints on chop
          vec3 sumV = normalize(uSunDir) + viewVec;
          vec3 halfV = length(sumV) > 0.001 ? normalize(sumV) : vec3(0.0, 1.0, 0.0);
          float specTight = pow(max(dot(n, halfV), 0.0001), 160.0);
          float specBroad = pow(max(dot(n, halfV), 0.0001), 28.0);
          waterCol += uLightColor * (specTight * 1.75 + specBroad * 0.16);

          // 3-Band Breaking Shoreline Surf + Receding Lace + Offshore Whitecaps
          float warp = sin(vWorldPos.x * 0.21 + vWorldPos.z * 0.19) * 1.7
                     + cos(vWorldPos.x * 0.53 - vWorldPos.z * 0.47) * 0.65;
          float surfZone = 1.0 - smoothstep(0.0, 2.45, abs(vDepth - 0.58));
          float primaryBreak = smoothstep(0.28, 0.86, sin(vDepth * 6.8 - uTime * 3.15 + warp));
          float secondaryLace = smoothstep(0.45, 0.92, sin(vDepth * 13.5 - uTime * 2.1 - warp * 1.4)) * 0.55;
          float swashLip = 1.0 - smoothstep(0.0, 0.28, abs(vDepth - 0.08));
          float whitecaps = smoothstep(0.25, 0.44, vWaveCrest + r3 * 1.8) * 0.28;

          float foam = clamp(surfZone * (primaryBreak * 0.85 + secondaryLace) + swashLip * 0.65 + whitecaps, 0.0, 0.96);
          vec3 foamLit = mix(vec3(0.76, 0.83, 0.86), uLightColor * 0.42 + vec3(0.62, 0.66, 0.68), 0.55);
          waterCol = mix(waterCol, foamLit, foam);

          float alpha = clamp(0.62 + dShallow * 0.22 + dDeep * 0.14 + foam * 0.36, 0.0, 0.98);

          gl_FragColor = vec4(waterCol, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>

          // Exponential distance fog matching Three.js FogExp2 in output sRGB space
          float fogFactor = clamp(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), 0.0, 1.0);
          vec3 fogOut = linearToOutputTexel(vec4(uFogColor, 1.0)).rgb;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogOut, fogFactor);
          gl_FragColor.a = mix(gl_FragColor.a, 1.0, fogFactor);
        }
      `,
    });

    this.waterMesh = new THREE.Mesh(waterGeom, this.waterMaterial);
    this.waterMesh.position.y = WATER_LEVEL;
    this.group.add(this.waterMesh);

    // 4. Directional Sun / Moon Shadow Light + Hemisphere Fill
    this.sunLight = new THREE.DirectionalLight(0xfff0d6, 2.2);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 290;
    const shadowSpan = 76;
    this.sunLight.shadow.camera.left = -shadowSpan;
    this.sunLight.shadow.camera.right = shadowSpan;
    this.sunLight.shadow.camera.top = shadowSpan;
    this.sunLight.shadow.camera.bottom = -shadowSpan;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x88a4bd, 0x252b1f, 0.65);
    scene.add(this.hemiLight);

    scene.fog = new THREE.FogExp2(0x6d818e, 0.005);
    scene.add(this.group);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
    this.sunLight.visible = visible;
    this.hemiLight.visible = visible;
  }

  public getMaterials(): { sky: THREE.ShaderMaterial; water: THREE.ShaderMaterial } {
    return { sky: this.skyMaterial, water: this.waterMaterial };
  }

  public update(
    elapsed: number,
    atmos: AtmosphereSample,
    focusX: number,
    focusZ: number
  ): void {
    this.waterMaterial.uniforms.uTime.value = elapsed;
    this.skyMaterial.uniforms.uTime.value = elapsed;
    this.skyDome.position.set(focusX, 0, focusZ);
    this.stars.position.set(focusX, 0, focusZ);

    const elev = atmos.sunElevation;
    const azim = atmos.sunAzimuth;
    const isMoonActive = atmos.sunIntensity <= 0.05;

    const lightElev = isMoonActive ? 0.52 : Math.max(0.08, elev);
    const lightAzim = isMoonActive ? azim + Math.PI : azim;

    const dir = new THREE.Vector3(
      Math.sin(lightAzim) * Math.cos(lightElev),
      Math.sin(lightElev),
      -Math.cos(lightAzim) * Math.cos(lightElev)
    ).normalize();

    this.sunLight.position.set(
      focusX + dir.x * 115,
      dir.y * 115,
      focusZ + dir.z * 115
    );
    this.sunLight.target.position.set(focusX, 0, focusZ);
    this.sunLight.target.updateMatrixWorld();

    this.sunLight.color.setHex(atmos.sunColorHex);
    this.sunLight.intensity = isMoonActive ? atmos.moonIntensity : atmos.sunIntensity;

    this.hemiLight.color.setHex(atmos.skyHorizonHex);
    this.hemiLight.groundColor.setHex(isMoonActive ? 0x090e12 : 0x282d20);
    this.hemiLight.intensity = atmos.ambientIntensity;

    this.skyMaterial.uniforms.uTopColor.value.setHex(atmos.skyTopHex);
    this.skyMaterial.uniforms.uHorizonColor.value.setHex(atmos.skyHorizonHex);
    this.skyMaterial.uniforms.uFogColor.value.setHex(atmos.fogHex);
    this.skyMaterial.uniforms.uSunDir.value.copy(dir);
    this.skyMaterial.uniforms.uSunColor.value.setHex(atmos.sunColorHex);
    this.skyMaterial.uniforms.uSunStrength.value = isMoonActive ? 0.25 : 1.0;

    (this.stars.material as THREE.PointsMaterial).opacity = atmos.starVisibility * 0.88;
    this.moonMesh.visible = atmos.starVisibility > 0.15;
    this.moonMesh.position.set(focusX + dir.x * 760, dir.y * 760, focusZ + dir.z * 760);

    this.waterMaterial.uniforms.uSunDir.value.copy(dir);
    this.waterMaterial.uniforms.uLightColor.value.setHex(atmos.sunColorHex);
    this.waterMaterial.uniforms.uSkyColor.value.setHex(atmos.skyHorizonHex);
    this.waterMaterial.uniforms.uFogColor.value.setHex(atmos.fogHex);
    this.waterMaterial.uniforms.uFogDensity.value = atmos.fogDensity;

    const scene = this.group.parent as THREE.Scene | null;
    if (scene && scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.setHex(atmos.fogHex);
      scene.fog.density = atmos.fogDensity;
    }
  }
}
