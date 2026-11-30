import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const TacticalGradeVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignetteStrength: { value: 0.34 },
    uContrast: { value: 1.04 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignetteStrength;
    uniform float uContrast;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = (texel.rgb - 0.5) * uContrast + 0.5;
      vec2 centered = vUv - 0.5;
      float distSq = dot(centered, centered);
      float vig = clamp(1.0 - distSq * (1.25 * uVignetteStrength), 0.55, 1.0);
      gl_FragColor = vec4(clamp(col * vig, 0.0, 1.0), texel.a);
    }
  `,
};

/**
 * Option C HDR Post-Processing Pipeline:
 * - 4x MSAA HalfFloat linear render target
 * - World RenderPass + Depth-Cleared First-Person Viewmodel RenderPass
 * - Subtle HDR UnrealBloomPass (flames, ocean glints, cockpit warnings, stalker eye-shine)
 * - OutputPass (ACES Filmic Tone Mapping + sRGB) + Cinematic Tactical Vignette/Contrast
 */
export class PostProcessingPipeline {
  public enabled = true;
  private readonly composer: EffectComposer;
  private readonly vmRenderPass: RenderPass;
  private readonly bloomPass: UnrealBloomPass;

  constructor(
    renderer: THREE.WebGLRenderer,
    worldScene: THREE.Scene,
    worldCamera: THREE.PerspectiveCamera,
    vmScene: THREE.Scene,
    vmCamera: THREE.PerspectiveCamera,
    width: number,
    height: number
  ) {
    const dpr = renderer.getPixelRatio();
    const isWebGL2 = renderer.capabilities.isWebGL2;
    const rt = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(width * dpr)),
      Math.max(1, Math.floor(height * dpr)),
      {
        type: THREE.HalfFloatType,
        samples: isWebGL2 ? 4 : 0,
      }
    );

    this.composer = new EffectComposer(renderer, rt);
    this.composer.setSize(width, height);

    const worldPass = new RenderPass(worldScene, worldCamera);
    this.composer.addPass(worldPass);

    this.vmRenderPass = new RenderPass(vmScene, vmCamera);
    this.vmRenderPass.clear = false;
    this.vmRenderPass.clearDepth = true;
    this.composer.addPass(this.vmRenderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.32, // Subtle gritty bloom strength
      0.42, // Bloom spread radius
      0.86  // High luminance threshold so only fires, glints, beacons & eyes bloom
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    const vignettePass = new ShaderPass(TacticalGradeVignetteShader);
    this.composer.addPass(vignettePass);
  }

  public resize(width: number, height: number): void {
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  }

  public render(
    renderer: THREE.WebGLRenderer,
    worldScene: THREE.Scene,
    worldCamera: THREE.PerspectiveCamera,
    showViewmodels: boolean,
    fallbackRenderOverlay: () => void
  ): void {
    if (!this.enabled) {
      renderer.render(worldScene, worldCamera);
      if (showViewmodels) {
        fallbackRenderOverlay();
      }
      return;
    }

    this.vmRenderPass.enabled = showViewmodels;
    this.composer.render();
  }
}
