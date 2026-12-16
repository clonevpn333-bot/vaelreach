// Vaelreach rendering pipeline (three r187 + pmndrs postprocessing 6.39 + N8AO 2.1):
//  Sky       Poly Haven pure-sky HDRI: LDR cloud dome for the background, HDR → PMREM for image-based light
//            (sun disc removed from the env, lower hemisphere replaced by a ground bounce so it is not blue).
//  Sun       directional light whose colour/intensity is the HDRI's measured sun irradiance, so sun:sky
//            stays in the photographed ratio; texel-snapped (stable) soft PCF shadows following the focus.
//  Post      RenderPass → N8AO contact AO → [height fog + aerial perspective, restrained bloom, AgX + grade] → SMAA/FXAA
// Everything is in linear HDR until the grade; pmndrs encodes to sRGB on the final pass.
import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, Effect, EffectAttribute, BlendFunction, BloomEffect, SMAAEffect, SMAAPreset, FXAAEffect } from 'postprocessing';
import { N8AOPostPass } from '../../lib/n8ao/N8AO.js';

const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();

// ───────────────────────────────── Sky + image-based light
const DOME_VERT = `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const DOME_FRAG = `
uniform sampler2D uSky; uniform float uDecode; uniform vec3 uSunDir; uniform vec3 uSunRad; uniform vec3 uHorizon; uniform vec3 uGround;
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  float u = atan(d.z, d.x) / 6.2831853 + 0.5;
  float v = asin(clamp(d.y, 0.0, 1.0)) / 1.5707963;
  vec3 sky = texture2D(uSky, vec2(u, v)).rgb * uDecode;
  // below the horizon: haze into the ground-bounce colour (never seen much: terrain covers it)
  float below = smoothstep(0.0, -0.08, d.y);
  vec3 col = mix(sky, mix(uHorizon, uGround, smoothstep(0.0, -0.3, d.y)), below);
  // sun disc (0.27°) with a soft aureole, kept well under half-float range
  float c = dot(d, uSunDir);
  col += uSunRad * (smoothstep(0.99996, 0.99999, c) * 600.0 + pow(max(c, 0.0), 900.0) * 6.0);
  gl_FragColor = vec4(col, 1.0);
}`;

// The sky HDR ships as a PNG: top half RGB mantissas, bottom half the shared RGBE exponent (radiance format).
async function loadRGBE(url) {
  const bmp = await createImageBitmap(await (await fetch(THREE.DefaultLoadingManager.resolveURL(url))).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const W = bmp.width, H = bmp.height / 2, cv = document.createElement('canvas'); cv.width = W; cv.height = H * 2;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
  const s = cx.getImageData(0, 0, W, H * 2).data, f = new Float32Array(W * H * 4), o = W * H * 4;
  for (let i = 0; i < W * H; i++) { const e = s[o + i * 4], k = e ? Math.pow(2, e - 128) / 255 : 0;
    f[i * 4] = s[i * 4] * k; f[i * 4 + 1] = s[i * 4 + 1] * k; f[i * 4 + 2] = s[i * 4 + 2] * k; f[i * 4 + 3] = 1; }
  const t = new THREE.DataTexture(f, W, H, THREE.RGBAFormat, THREE.FloatType);
  Object.assign(t, { colorSpace: THREE.LinearSRGBColorSpace, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, flipY: true });
  t.needsUpdate = true; return t;
}
export class Sky {
  static async load(renderer, scene, { quality = 'high', base = 'assets/' } = {}) {
    const meta = await (await fetch(base + 'sky.json')).json();
    const tl = new THREE.TextureLoader();
    const [ldr, hdr] = await Promise.all([
      tl.loadAsync(base + (quality === 'low' ? 'sky_2k.jpg' : 'sky_4k.jpg')),
      loadRGBE(base + 'sky_1k_rgbe.png'),
    ]);
    return new Sky(renderer, scene, meta, ldr, hdr);
  }
  constructor(renderer, scene, meta, ldr, hdr) {
    this.meta = meta;
    ldr.colorSpace = THREE.SRGBColorSpace; ldr.wrapS = THREE.RepeatWrapping; ldr.anisotropy = 4;
    this.sunDir = new THREE.Vector3(...meta.sunDir).normalize();
    const irr = new THREE.Vector3(...meta.sunIrradiance);
    this.sunIntensity = Math.max(irr.x, irr.y, irr.z);
    this.sunColor = new THREE.Color(irr.x / this.sunIntensity, irr.y / this.sunIntensity, irr.z / this.sunIntensity);
    this.horizon = new THREE.Color(...meta.horizon); this.zenith = new THREE.Color(...meta.zenith);
    // ground bounce: average ground albedo × (sun·cosθ + sky) / π
    const groundAlbedo = new THREE.Color(0.20, 0.19, 0.13);
    const E = this.sunIntensity * Math.max(0.05, this.sunDir.y) + Math.PI * (0.5 * (this.horizon.r + this.zenith.r));
    this.ground = groundAlbedo.clone().multiplyScalar(E / Math.PI);
    // ---- environment: clean the HDR (remove sun disc, replace lower hemisphere), then PMREM
    const { width: W, height: H } = hdr.image; const px = hdr.image.data; const ch = px.length / (W * H);
    const lum = (i) => 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    let sorted = []; for (let y = 0; y < H / 2; y += 4) for (let x = 0; x < W; x += 4) sorted.push(lum((y * W + x) * ch));
    sorted.sort((a, b) => a - b); const cap = sorted[Math.floor(sorted.length * 0.995)] * 1.5;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * ch;
      if (y >= H / 2) { const t = Math.min(1, (y - H / 2) / (H * 0.08)); const g = this.ground, h = this.horizon;
        px[i] = h.r + (g.r - h.r) * t; px[i + 1] = h.g + (g.g - h.g) * t; px[i + 2] = h.b + (g.b - h.b) * t; continue; }
      const l = lum(i); if (l > cap) { const k = cap / l; px[i] *= k; px[i + 1] *= k; px[i + 2] *= k; }
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping; hdr.needsUpdate = true;
    const pm = new THREE.PMREMGenerator(renderer);
    this.envMap = pm.fromEquirectangular(hdr).texture; pm.dispose(); hdr.dispose();
    scene.environment = this.envMap; scene.environmentIntensity = 1.0;
    // ---- background dome
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
      vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true,
      uniforms: { uSky: { value: ldr }, uDecode: { value: meta.decode }, uSunDir: { value: this.sunDir },
        uSunRad: { value: new THREE.Color().copy(this.sunColor).multiplyScalar(this.sunIntensity) },
        uHorizon: { value: this.horizon }, uGround: { value: this.ground } },
    }));
    this.dome.frustumCulled = false; this.dome.renderOrder = -1000; this.dome.scale.setScalar(1000);
    scene.add(this.dome);
  }
  update(camera) { this.dome.position.copy(camera.position); }
}

// ───────────────────────────────── Sun with stable soft shadows
export class Sun {
  constructor(scene, sky, { shadows = true, mapSize = 4096, range = 60, radius = 3, blurSamples = 12 } = {}) {
    this.sky = sky; this.range = range;
    this.light = new THREE.DirectionalLight(sky.sunColor, sky.sunIntensity);
    this.light.castShadow = shadows;
    const s = this.light.shadow; s.mapSize.set(mapSize, mapSize); s.radius = radius; s.blurSamples = blurSamples;
    s.bias = -0.0002; s.normalBias = 0.035;
    Object.assign(s.camera, { left: -range, right: range, top: range, bottom: -range, near: 1, far: 600 });
    s.camera.updateProjectionMatrix();
    scene.add(this.light, this.light.target);
    this._texel = (2 * range) / mapSize;
    // light-space basis for texel snapping
    const d = sky.sunDir; this._f = d.clone().negate(); this._r = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), this._f).normalize(); this._u = new THREE.Vector3().crossVectors(this._f, this._r);
  }
  update(focus) {
    // snap the focus to whole shadow texels in light space so shadow edges do not crawl as the camera moves
    const t = this._texel, r = focus.dot(this._r), u = focus.dot(this._u), f = focus.dot(this._f);
    tmpV.copy(this._r).multiplyScalar(Math.round(r / t) * t).addScaledVector(this._u, Math.round(u / t) * t).addScaledVector(this._f, f);
    this.light.target.position.copy(tmpV);
    this.light.position.copy(tmpV).addScaledVector(this.sky.sunDir, 300);
    this.light.target.updateMatrixWorld();
  }
}

// ───────────────────────────────── Post effects
class FogEffect extends Effect {
  constructor() {
    super('VrFog', `
uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCamPos; uniform vec3 uFogColor; uniform vec3 uSunDir; uniform vec3 uSunCol;
uniform float uDensity; uniform float uFalloff; uniform float uStart; uniform float uBase;
void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor){
  if (depth >= 0.9999999) { outputColor = inputColor; return; }
  vec4 vp = uInvProj * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); vp.xyz /= vp.w;
  vec3 wp = (uCamWorld * vec4(vp.xyz, 1.0)).xyz;
  vec3 V = wp - uCamPos; float dist = length(V); vec3 rd = V / max(dist, 1e-3);
  float d = max(dist - uStart, 0.0);
  // exponential height fog, analytic along the ray (density uDensity at height uBase, falling off with height)
  float a = uDensity * exp(-uFalloff * (uCamPos.y - uBase));
  float k = uFalloff * rd.y;
  float optical = abs(k) < 1e-4 ? a * d : a * (1.0 - exp(-k * d)) / k;
  float T = exp(-optical);
  float mu = dot(rd, uSunDir);
  float g = 0.55; float hg = (1.0 - g*g) / (12.566 * pow(1.0 + g*g - 2.0*g*mu, 1.5));
  vec3 inscat = uFogColor + uSunCol * hg * 0.6;
  outputColor = vec4(inputColor.rgb * T + inscat * (1.0 - T), inputColor.a);
}`, { attributes: EffectAttribute.DEPTH, uniforms: new Map([
      ['uInvProj', new THREE.Uniform(new THREE.Matrix4())], ['uCamWorld', new THREE.Uniform(new THREE.Matrix4())], ['uCamPos', new THREE.Uniform(new THREE.Vector3())],
      ['uFogColor', new THREE.Uniform(new THREE.Color())], ['uSunDir', new THREE.Uniform(new THREE.Vector3(0, 1, 0))], ['uSunCol', new THREE.Uniform(new THREE.Color())],
      ['uDensity', new THREE.Uniform(0.0016)], ['uFalloff', new THREE.Uniform(0.012)], ['uStart', new THREE.Uniform(25)], ['uBase', new THREE.Uniform(0)]]) });
  }
}
class GradeEffect extends Effect {
  constructor() {
    super('VrGrade', `
uniform float uExposure; uniform float uSaturation; uniform float uContrast; uniform float uVignette; uniform vec3 uWhite; uniform vec3 uLift; uniform float uFlash; uniform vec3 uFlashCol;
const mat3 VR_SRGB_TO_2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
const mat3 VR_2020_TO_SRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
vec3 vrAgxContrast(vec3 x){ vec3 x2 = x*x, x4 = x2*x2; return 15.5*x4*x2 - 40.14*x4*x + 31.96*x4 - 6.868*x2*x + 0.4298*x2 + 0.1191*x - 0.00232; }
// AgX (three.js r187 / Filament / Blender), with a gentle "punch" look applied in the log domain
vec3 vrAgX(vec3 c){
  const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  c = inset * (VR_SRGB_TO_2020 * c);
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  c = vrAgxContrast(c);
  // look: saturation + slope around mid grey (kept small: no crushed shadows)
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  c = pow(max(c, 0.0), vec3(uContrast));
  c = outset * c;
  c = pow(max(c, 0.0), vec3(2.2));
  return clamp(VR_2020_TO_SRGB * c, 0.0, 1.0);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
  vec3 c = inputColor.rgb * uExposure * uWhite;
  c = vrAgX(c);
  c = c + uLift * (1.0 - c);
  vec2 q = uv - 0.5; c *= 1.0 - dot(q, q) * uVignette;
  c = mix(c, uFlashCol, uFlash);
  outputColor = vec4(c, inputColor.a);
}`, { uniforms: new Map([['uExposure', new THREE.Uniform(1)], ['uSaturation', new THREE.Uniform(1.18)], ['uContrast', new THREE.Uniform(1.04)], ['uVignette', new THREE.Uniform(0.35)],
      ['uWhite', new THREE.Uniform(new THREE.Vector3(1, 1, 1))], ['uLift', new THREE.Uniform(new THREE.Vector3(0.006, 0.008, 0.012))], ['uFlash', new THREE.Uniform(0)], ['uFlashCol', new THREE.Uniform(new THREE.Color(1, 1, 1))]]) });
  }
}

// speed + damage: radial blur toward the screen centre with edge chromatic aberration (driving fast, sprinting),
// desaturation and a red rim at low health. Runs in its own pass only while active.
class SpeedEffect extends Effect {
  constructor() {
    super('VrSpeed', `
uniform float uAmount; uniform float uHurt; uniform float uTime;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
  vec2 d = uv - 0.5; float r = length(d);
  float k = uAmount * smoothstep(0.12, 0.75, r);
  vec3 acc = vec3(0.0); float wsum = 0.0;
  for (int i = 0; i < 8; i++) { float t = float(i) / 7.0; float w = 1.0 - t * 0.6; vec2 o = d * k * 0.09 * t;
    acc.r += texture2D(inputBuffer, uv - o * 1.15).r * w; acc.g += texture2D(inputBuffer, uv - o).g * w; acc.b += texture2D(inputBuffer, uv - o * 0.85).b * w; wsum += w; }
  vec3 c = mix(inputColor.rgb, acc / wsum, clamp(k * 3.0, 0.0, 1.0));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(l) * vec3(1.05, 0.95, 0.95), uHurt * 0.6);
  float pulse = 0.75 + 0.25 * sin(uTime * 6.0);
  c = mix(c, vec3(0.55, 0.02, 0.05), uHurt * pulse * smoothstep(0.35, 0.75, r) * 0.6);
  outputColor = vec4(c, inputColor.a);
}`, { attributes: EffectAttribute.CONVOLUTION, uniforms: new Map([['uAmount', new THREE.Uniform(0)], ['uHurt', new THREE.Uniform(0)], ['uTime', new THREE.Uniform(0)]]) });
  }
}

export class PostFX {
  constructor(renderer, scene, camera, preset) {
    const high = preset.name !== 'low' && preset.name !== 'Chromebook';
    renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer; this.camera = camera; this.scene = scene;
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = null;
    if (preset.ao !== false) {
      this.ao = new N8AOPostPass(scene, camera, 1, 1);
      Object.assign(this.ao.configuration, { aoRadius: 1.6, distanceFalloff: 1.0, intensity: high ? 2.2 : 1.8, aoSamples: high ? 16 : 8, denoiseSamples: high ? 8 : 4, denoiseRadius: 10, halfRes: !high, gammaCorrection: false, screenSpaceRadius: false });
      this.composer.addPass(this.ao);
    }
    this.fog = new FogEffect();
    this.bloom = new BloomEffect({ mipmapBlur: true, intensity: 0.22, luminanceThreshold: 3.0, luminanceSmoothing: 0.3, radius: 0.7 });
    this.grade = new GradeEffect();
    const effects = [this.fog]; if (preset.bloom !== false) effects.push(this.bloom); effects.push(this.grade);
    this.composer.addPass(new EffectPass(camera, ...effects));
    this.speedFx = new SpeedEffect(); this.speedPass = new EffectPass(camera, this.speedFx); this.speedPass.enabled = false;
    this.composer.addPass(this.speedPass);
    this.composer.addPass(new EffectPass(camera, high ? new SMAAEffect({ preset: SMAAPreset.HIGH }) : new FXAAEffect()));
    this.exposure = 1;
  }
  setSize(w, h) { this.composer.setSize(w, h, false); }
  setAtmosphere(sky, { density = 0.0016, falloff = 0.012, start = 25, base = 0 } = {}) {
    const u = this.fog.uniforms;
    u.get('uFogColor').value.copy(sky.horizon).lerp(sky.zenith, 0.25);
    u.get('uSunDir').value.copy(sky.sunDir); u.get('uSunCol').value.copy(sky.sunColor).multiplyScalar(sky.sunIntensity);
    u.get('uDensity').value = density; u.get('uFalloff').value = falloff; u.get('uStart').value = start; u.get('uBase').value = base;
  }
  render(dt) {
    const c = this.camera, u = this.fog.uniforms;
    u.get('uInvProj').value.copy(c.projectionMatrixInverse); u.get('uCamWorld').value.copy(c.matrixWorld); u.get('uCamPos').value.copy(c.position);
    this.grade.uniforms.get('uExposure').value = this.exposure * (1 + (this.flashBoost || 0));
    const su = this.speedFx.uniforms; su.get('uAmount').value = this.speed || 0; su.get('uHurt').value = this.hurt || 0; su.get('uTime').value += dt;
    this.speedPass.enabled = (this.speed || 0) > 0.01 || (this.hurt || 0) > 0.01;
    this.grade.uniforms.get('uFlash').value = this.flash || 0; if (this.flash) this.flash = Math.max(0, this.flash - dt * 4);
    this.composer.render(dt);
  }
}

// Shared material conventions for every imported asset (unified response under one light rig)
export function unifyMaterials(root, { envIntensity = 1.0, shadows = true } = {}) {
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = shadows; o.receiveShadow = shadows;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || !m.isMeshStandardMaterial) continue;
      m.envMapIntensity = envIntensity;
      if (m.map) m.map.anisotropy = 8;
      if (m.transparent && m.opacity > 0.98 && !m.alphaMap) m.transparent = false;
    }
  });
}
