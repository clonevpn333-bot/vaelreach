// Terrain layer textures from the Poly Haven set (tools/build_assets.mjs), packed for the Terrain3D shader:
//   <i>_a.webp  RGB albedo (sRGB) + A displacement      <i>_n.webp  RGB normal (OpenGL) + A roughness
// Canvas 2D would premultiply alpha and destroy the colour where height/roughness is low, so each image
// is decoded unpremultiplied (createImageBitmap) and read back through a render target instead.
import * as THREE from 'three';

const VERT = `in vec3 position; out vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = `precision highp float; uniform sampler2D uTex; in vec2 vUv; out vec4 o; void main(){ o = texture(uTex, vUv); }`;

export async function loadTerrainTextures(renderer, base = 'assets/') {
  const man = await (await fetch(base + 'manifest.json')).json();
  const layers = man.terrain, n = layers.length;
  const load = async (url) => createImageBitmap(await (await fetch(url)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'flipY' });
  const imgs = await Promise.all(layers.flatMap((l, i) => [load(`${base}terrain/${i}_a.webp`), load(`${base}terrain/${i}_n.webp`)]));
  const size = imgs[0].width;
  const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, depthBuffer: false });
  const scene = new THREE.Scene(), cam = new THREE.Camera();
  const mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: { uTex: { value: null } }, depthTest: false, depthWrite: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false; scene.add(quad);
  const albedo = new Uint8Array(size * size * 4 * n), normal = new Uint8Array(size * size * 4 * n), tmp = new Uint8Array(size * size * 4);
  const prevRT = renderer.getRenderTarget();
  for (let k = 0; k < imgs.length; k++) {
    const t = new THREE.Texture(imgs[k]); t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = THREE.NoColorSpace;
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
    mat.uniforms.uTex.value = t;
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, tmp);
    ((k & 1) ? normal : albedo).set(tmp, (k >> 1) * size * size * 4);
    t.dispose(); imgs[k].close?.();
  }
  renderer.setRenderTarget(prevRT); rt.dispose(); mat.dispose();
  const mk = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, size, size, n);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true;
    return t;
  };
  // real-world tiling: one texture repeat per layer.size metres
  const scale = new Float32Array(12), names = [];
  layers.forEach((l, i) => { scale[i] = 1 / l.size; names.push(l.name); });
  return { albedo: mk(albedo, true), normal: mk(normal, false), count: n, scale, names, raw: { albedo, size } };
}
