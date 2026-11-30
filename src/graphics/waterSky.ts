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
    // 1. Atmospheric Gradient Sky Dome
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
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
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uFogColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunStrength;
        varying vec3 vWorldDir;

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y * 0.85 + 0.12, 0.0001, 1.0);
          vec3 sky = mix(uHorizonColor, uTopColor, pow(h, 0.65));

          float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0001);
          sky += uSunColor * pow(sunAmt, 12.0) * 0.32 * uSunStrength;
          sky += uSunColor * pow(sunAmt, 240.0) * 1.45 * uSunStrength;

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
    const starCount = 950;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.88 + 0.08); // Upper hemisphere
      const r = 820;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeom = new THREE.BufferGeometry();
    starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xdbe9ff,
      size: 2.3,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.stars = new THREE.Points(starGeom, starMat);
    this.group.add(this.stars);

    this.moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(18, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xdbe8fa, fog: false })
    );
    this.group.add(this.moonMesh);

    // 3. Dynamic Ocean Mesh with Precomputed Seafloor Depth Attribute for Surf Foam!
    const oceanSize = 1100;
    const oceanSegs = 200;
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

          float shoreDamp = clamp(aDepth / 2.2, 0.12, 1.0);
          float w1 = sin(p.x * 0.09 + uTime * 1.45 + p.z * 0.04) * 0.22;
          float w2 = cos(p.z * 0.13 - uTime * 1.85 - p.x * 0.06) * 0.16;
          float w3 = sin((p.x + p.z) * 0.24 + uTime * 2.6) * 0.07;

          p.y += (w1 + w2 + w3) * shoreDamp;
          vWaveCrest = (w1 + w2 + w3);

          // Approximate perturbed wave normal
          float nx = -0.09 * cos(p.x * 0.09 + uTime * 1.45 + p.z * 0.04) * 0.22 * shoreDamp;
          float nz =  0.13 * sin(p.z * 0.13 - uTime * 1.85 - p.x * 0.06) * 0.16 * shoreDamp;
          vNormal = normalize(vec3(nx * 3.2, 1.0, nz * 3.2));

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

          // High-detail normal ripple
          vec3 n = normalize(vNormal + vec3(
            sin(vWorldPos.x * 0.9 + uTime * 2.4) * 0.06,
            0.0,
            cos(vWorldPos.z * 1.1 - uTime * 2.1) * 0.06
          ));

          vec3 shallowCol = vec3(0.10, 0.27, 0.29);
          vec3 deepCol = vec3(0.02, 0.06, 0.10);
          float depthFactor = clamp(vDepth / 5.5, 0.0, 1.0);
          vec3 waterCol = mix(shallowCol, deepCol, depthFactor);

          // Fresnel sky reflection
          float ndv = clamp(dot(viewVec, n), 0.0, 1.0);
          float fresnel = pow(max(1.0 - ndv, 0.0001), 4.0);
          waterCol = mix(waterCol, uSkyColor * 0.65, clamp(fresnel * 0.78, 0.0, 0.8));

          // Specular sun/moon glints on ocean chop
          vec3 sumV = normalize(uSunDir) + viewVec;
          vec3 halfV = length(sumV) > 0.001 ? normalize(sumV) : vec3(0.0, 1.0, 0.0);
          float spec = pow(max(dot(n, halfV), 0.0001), 96.0);
          waterCol += uLightColor * spec * 1.15;

          // Animated shoreline surf foam where depth is 0..1.65m
          float surfZone = 1.0 - smoothstep(0.0, 1.85, abs(vDepth - 0.45));
          float surfBands = sin(vDepth * 7.5 - uTime * 3.1 + sin(vWorldPos.x * 0.22 + vWorldPos.z * 0.22) * 2.0);
          float foam = surfZone * smoothstep(0.25, 0.85, surfBands) * 0.82;
          foam += smoothstep(0.26, 0.42, vWaveCrest) * 0.18;
          waterCol = mix(waterCol, vec3(0.82, 0.88, 0.90), clamp(foam, 0.0, 0.88));

          float alpha = clamp(0.66 + depthFactor * 0.32 + foam * 0.35, 0.0, 0.97);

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
    const shadowSpan = 72;
    this.sunLight.shadow.camera.left = -shadowSpan;
    this.sunLight.shadow.camera.right = shadowSpan;
    this.sunLight.shadow.camera.top = shadowSpan;
    this.sunLight.shadow.camera.bottom = -shadowSpan;
    this.sunLight.shadow.bias = -0.0006;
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

    (this.stars.material as THREE.PointsMaterial).opacity = atmos.starVisibility * 0.85;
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
