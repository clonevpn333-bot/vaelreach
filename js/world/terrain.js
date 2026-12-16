// Terrain renderer ported from Terrain3D (github.com/TokisanGames/Terrain3D, MIT):
//  - GeoClipMap mesh generation and per-LOD snapping (terrain_3d_mesher.cpp)
//  - vertex geomorphing between LODs (main.glsl vertex())
//  - control-map decoding, 4-tap bilinear material accumulation, height blending,
//    UV detiling and the auto-shader slope blend (main.glsl / auto_shader.glsl)
// Rendered with three.js instanced meshes; lighting/shadows come from MeshStandardMaterial.
import * as THREE from 'three';
import { W } from './heightmap.js';

const TILE = 0, EDGE_A = 1, EDGE_B = 2, FILL_A = 3, FILL_B = 4, TRIM_A = 5, TRIM_B = 6, STD_TILE = 7, STD_EDGE_A = 8, STD_EDGE_B = 9;

function gridGeometry(sx, sy, standard) {
  const pos = [], idx = [];
  for (let y = 0; y <= sy; y++) for (let x = 0; x <= sx; x++) pos.push(x, 0, y);
  for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    const bl = y * (sx + 1) + x, br = bl + 1, tl = (y + 1) * (sx + 1) + x, tr = tl + 1;
    // Terrain3D builds clockwise triangles (Godot's front face); three.js wants counter-clockwise.
    if ((x + y) % 2 === 0 || standard) idx.push(bl, tl, tr, bl, tr, br);
    else idx.push(bl, tl, br, tl, tr, br);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

export class Terrain {
  constructor(ctx, world, tex, { meshSize = 24, lods = 7, spacing = 1 } = {}) {
    this.ctx = ctx; this.world = world;
    this.meshSize = meshSize; this.lods = lods; this.spacing = spacing;
    const R = W.res;
    // Height (R32F), normals (RGBA8) and control map (R32UI) textures.
    this.heightTex = new THREE.DataTexture(world.h, R, R, THREE.RedFormat, THREE.FloatType);
    this.heightTex.minFilter = this.heightTex.magFilter = THREE.NearestFilter; this.heightTex.needsUpdate = true;
    const nrm = new Uint8Array(R * R * 4), n = new THREE.Vector3();
    for (let gz = 0; gz < R; gz++) for (let gx = 0; gx < R; gx++) {
      world.normal(world.toWorld(gx), world.toWorld(gz), n);
      const i = (gz * R + gx) * 4;
      nrm[i] = (n.x * 0.5 + 0.5) * 255; nrm[i + 1] = (n.y * 0.5 + 0.5) * 255; nrm[i + 2] = (n.z * 0.5 + 0.5) * 255; nrm[i + 3] = 255;
    }
    this.normalTex = new THREE.DataTexture(nrm, R, R, THREE.RGBAFormat);
    this.normalTex.minFilter = THREE.LinearMipmapLinearFilter; this.normalTex.magFilter = THREE.LinearFilter; this.normalTex.generateMipmaps = true; this.normalTex.needsUpdate = true;
    this.controlTex = new THREE.DataTexture(world.control, R, R, THREE.RedIntegerFormat, THREE.UnsignedIntType);
    this.controlTex.internalFormat = 'R32UI';
    this.controlTex.minFilter = this.controlTex.magFilter = THREE.NearestFilter; this.controlTex.needsUpdate = true;
    this.maskTex = new THREE.DataTexture(world.mask, R, R, THREE.RGBAFormat);
    this.maskTex.minFilter = this.maskTex.magFilter = THREE.LinearFilter; this.maskTex.needsUpdate = true;

    this.uniforms = {
      uHeight: { value: this.heightTex }, uNormalMap: { value: this.normalTex }, uControl: { value: this.controlTex },
      uAlbedoArr: { value: tex.albedo }, uNormalArr: { value: tex.normal },
      uTarget: { value: new THREE.Vector3() }, uMeshSize: { value: meshSize }, uSpacing: { value: spacing },
      uRes: { value: R }, uCell: { value: W.cell }, uHalf: { value: W.half },
      uAutoSlope: { value: 1.6 }, uAutoHeightReduction: { value: 0.0 }, uBlendSharpness: { value: 0.87 },
      uTexScale: { value: tex.scale || new Float32Array([0.12, 0.06, 0.1, 0.08, 0.1, 0.05, 0.16, 0.18, 0.045, 0.07, 0.11, 0.1]) },
      uTexDetile: { value: new Float32Array([0.5, 0.25, 0.4, 0.3, 0.5, 0.3, 0.0, 0.3, 0.12, 0.35, 0.45, 0.45]) }, uDebug: { value: 0 },
    };
    this.material = this._material();
    this.group = new THREE.Group();
    this._build();
    ctx.scene.add(this.group);
  }

  _material() {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
    const U = this.uniforms;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      const common = `
precision highp usampler2D; precision highp sampler2DArray;
uniform sampler2D uHeight; uniform sampler2D uNormalMap; uniform usampler2D uControl;
uniform sampler2DArray uAlbedoArr; uniform sampler2DArray uNormalArr;
uniform vec3 uTarget; uniform float uMeshSize, uSpacing, uRes, uCell, uHalf;
uniform float uAutoSlope, uAutoHeightReduction, uBlendSharpness;
uniform float uTexScale[12]; uniform float uTexDetile[12]; uniform float uDebug;
varying vec3 vWorld;
float t3dHeight(vec2 wxz){
  vec2 g = clamp((wxz + uHalf) / uCell, vec2(0.0), vec2(uRes - 1.001));
  ivec2 i = ivec2(floor(g)); vec2 f = fract(g);
  float h00 = texelFetch(uHeight, i, 0).r, h10 = texelFetch(uHeight, i + ivec2(1,0), 0).r;
  float h01 = texelFetch(uHeight, i + ivec2(0,1), 0).r, h11 = texelFetch(uHeight, i + ivec2(1,1), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
`;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + common)
        .replace('#include <begin_vertex>', `
  // ---- Terrain3D vertex(): geomorph across clipmap LODs ----
  vec3 v_vertex = (instanceMatrix * vec4(position, 1.0)).xyz;
  float scale = instanceMatrix[0][0];
  float inv_scale = 1.0 / scale;
  float max_xz = max(abs(v_vertex.x - uTarget.x), abs(v_vertex.z - uTarget.z));
  float vertex_lerp = smoothstep(0.0, 1.0, (max_xz * inv_scale - uMeshSize - 4.0) / (uMeshSize - 4.0));
  vec2 vertex_fract = fract(position.xz * 0.5) * 2.0;
  vec2 shift = (scale < uSpacing + 1e-6) ?
    mix(vertex_fract, vec2(vertex_fract.x, -vertex_fract.y),
      round(fract(round(mod(v_vertex.z * inv_scale, 4.0)) * round(mod(v_vertex.x * inv_scale, 4.0)) * 0.25))) :
    vertex_fract * round((fract(v_vertex.xz * 0.25 * inv_scale) - 0.5) * 4.0);
  vec2 start_pos = v_vertex.xz;
  vec2 end_pos = v_vertex.xz - shift * scale;
  v_vertex.xz -= shift * scale * vertex_lerp;
  v_vertex.y = mix(t3dHeight(start_pos), t3dHeight(end_pos), vertex_lerp);
  vWorld = v_vertex;
  vec3 transformed = v_vertex;
`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = normalMatrix * objectNormal;')
        .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;')
        .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(transformed, 1.0);');

      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + common + `
#define TAU 6.28318530718
#define DECODE_BLEND(c) (float((c) >> 14u & 0xFFu) / 255.0)
#define DECODE_AUTO(c) (((c) & 0x1u) == 1u)
#define DECODE_BASE(c) int((c) >> 27u & 0x1Fu)
#define DECODE_OVER(c) int((c) >> 22u & 0x1Fu)
#define DECODE_ANGLE(c) (float((c) >> 10u & 0xFu) * TAU / 16.0)
struct T3DMat { vec4 albedo_height; vec4 normal_rough; float total_weight; };
float t3dRandom(in vec2 xy) { return fract(sin(dot(xy, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 rotate_vec2(const vec2 v, const vec2 cs) { return vec2(cs.x * v.x + cs.y * v.y, cs.x * v.y - cs.y * v.x); }
// Terrain3D accumulate_material(), single texture id contribution.
void t3dLayer(int id, float id_w, float weight, vec2 i_uv, vec2 i_pos, vec4 i_dd, vec2 c_cs, mat3 TNB, float sharpness, float wnY, inout T3DMat mat, bool second){
  float id_scale = uTexScale[id];
  vec4 id_dd = i_dd * id_scale;
  vec2 uv_center = floor(i_pos * id_scale + 0.5);
  vec2 id_detile = (t3dRandom(uv_center) * 2.0 - 1.0) * uTexDetile[id] * vec2(TAU, 1.0);
  vec2 id_cs = vec2(cos(id_detile.x), sin(id_detile.x));
  vec2 id_uv = rotate_vec2(i_uv * id_scale - uv_center, id_cs) + uv_center + id_detile.y - 0.5;
  id_cs = vec2(id_cs.x * c_cs.x - id_cs.y * c_cs.y, id_cs.y * c_cs.x + id_cs.x * c_cs.y);
  id_dd.xy = rotate_vec2(id_dd.xy, id_cs); id_dd.zw = rotate_vec2(id_dd.zw, id_cs);
  vec4 alb = textureGrad(uAlbedoArr, vec3(id_uv, float(id)), id_dd.xy, id_dd.zw);
  vec4 nrm = textureGrad(uNormalArr, vec3(id_uv, float(id)), id_dd.xy, id_dd.zw);
  nrm.xyz = nrm.xzy * 2.0 - 1.0;
  nrm.xyz = normalize(nrm.xyz);
  nrm.xz = rotate_vec2(nrm.xz, id_cs);
  float hb = second ? alb.a * clamp(wnY, 0.0, 1.0) : alb.a;
  float id_weight = exp2(sharpness * log2(weight + id_w + hb)) * weight;
  mat.albedo_height += alb * id_weight;
  mat.normal_rough += nrm * id_weight;
  mat.total_weight += id_weight;
}
void t3dAccumulate(uint control, float weight, vec3 w_normal, mat3 TNB, vec4 base_dd, inout T3DMat mat){
  int base = DECODE_BASE(control), over = DECODE_OVER(control);
  float blend = DECODE_BLEND(control);
  if (DECODE_AUTO(control)) {
    // auto_shader.glsl: slope based blend between rock (base) and the painted layer (overlay)
    float auto_blend = clamp(uAutoSlope * 2.0 * (w_normal.y - 1.0) + 1.0 - uAutoHeightReduction * 0.01 * vWorld.y, 0.0, 1.0);
    if (auto_blend < 0.999) { over = base == 1 ? 4 : base; base = 1; blend = auto_blend; }
  }
  float c_angle = DECODE_ANGLE(control);
  vec2 c_cs = vec2(cos(c_angle), sin(c_angle));
  // projection on steep faces (Terrain3D projection.glsl idea): use the dominant vertical plane
  vec2 i_uv = vWorld.xz; vec4 i_dd = base_dd;
  if (abs(w_normal.y) < 0.55) { i_uv = abs(w_normal.x) > abs(w_normal.z) ? vec2(vWorld.z, -vWorld.y) : vec2(vWorld.x, -vWorld.y); }
  vec2 i_pos = rotate_vec2(floor(vWorld.xz / uCell) * uCell, c_cs);
  i_uv = rotate_vec2(i_uv, c_cs);
  float sharpness = 60.0 * uBlendSharpness + 4.0;
  if (blend < 1.0) t3dLayer(base, 1.0 - blend, weight, i_uv, i_pos, i_dd, c_cs, TNB, sharpness, 1.0, mat, false);
  if (blend > 0.0 && over != base) t3dLayer(over, blend, weight, i_uv, i_pos, i_dd, c_cs, TNB, sharpness, w_normal.y, mat, true);
}
`)
        .replace('#include <map_fragment>', `
  // ---- Terrain3D fragment(): 4-tap control map lookup & material accumulation ----
  vec2 g = (vWorld.xz + uHalf) / uCell;
  vec2 index_id = floor(g);
  vec2 wgt = min(fract(g), 1.0 - 1e-7); vec2 inv = 1.0 - wgt;
  vec4 weights = vec4(inv.x * wgt.y, wgt.x * wgt.y, wgt.x * inv.y, inv.x * inv.y);
  ivec2 i3 = clamp(ivec2(index_id), ivec2(0), ivec2(int(uRes) - 2));
  uint ctl[4];
  ctl[0] = texelFetch(uControl, i3 + ivec2(0,1), 0).r;
  ctl[1] = texelFetch(uControl, i3 + ivec2(1,1), 0).r;
  ctl[2] = texelFetch(uControl, i3 + ivec2(1,0), 0).r;
  ctl[3] = texelFetch(uControl, i3, 0).r;
  vec3 w_normal = normalize(texture(uNormalMap, (g + 0.5) / uRes).xyz * 2.0 - 1.0);
  vec3 w_tangent = normalize(cross(w_normal, vec3(0.0, 0.0, 1.0)));
  vec3 w_binormal = normalize(cross(w_normal, w_tangent));
  mat3 TNB = mat3(w_tangent, w_normal, w_binormal);
  vec3 base_ddx = dFdx(vWorld), base_ddy = dFdy(vWorld);
  vec4 base_dd = vec4(base_ddx.xz, base_ddy.xz);
  T3DMat tm; tm.albedo_height = vec4(0.0); tm.normal_rough = vec4(0.0); tm.total_weight = 0.0;
  float region_mip = log2(max(length(base_ddx.xz), length(base_ddy.xz)) / uCell);
  if (region_mip < 3.0) {
    for (int k = 0; k < 4; k++) t3dAccumulate(ctl[k], weights[k], w_normal, TNB, base_dd, tm);
  } else {
    t3dAccumulate(ctl[3], 1.0, w_normal, TNB, base_dd, tm);
  }
  float iw = 1.0 / max(tm.total_weight, 1e-5);
  vec3 t3dAlbedo = tm.albedo_height.rgb * iw;
  vec3 t3dN = normalize(tm.normal_rough.xyz * iw);
  // macro variation (Terrain3D macro_variation.glsl idea): low-frequency tint breaks repetition
  float mv = t3dRandom(floor(vWorld.xz / 64.0)) * 0.5 + 0.5 * sin(vWorld.x * 0.011 + sin(vWorld.z * 0.013) * 2.0);
  t3dAlbedo *= mix(vec3(1.06, 1.0, 0.92), vec3(0.88, 0.96, 1.04), mv);
  diffuseColor.rgb *= t3dAlbedo;
  vec3 t3dWorldN = normalize(TNB * t3dN);
`)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>
  if (uDebug > 0.5 && uDebug < 1.5) gl_FragColor = vec4(t3dAlbedo, 1.0);
  else if (uDebug > 1.5 && uDebug < 2.5) gl_FragColor = vec4(t3dWorldN * 0.5 + 0.5, 1.0);
  else if (uDebug > 2.5 && uDebug < 3.5) gl_FragColor = vec4(region_mip < 3.0 ? 1.0 : 0.0, log2(tm.total_weight) / 128.0, isnan(tm.total_weight) || isinf(tm.total_weight) ? 1.0 : 0.0, 1.0);
  else if (uDebug > 3.5) gl_FragColor = vec4(float(DECODE_BASE(ctl[3])) / 8.0, float(DECODE_OVER(ctl[3])) / 8.0, DECODE_BLEND(ctl[3]), 1.0);
`)
        // ground is micro-shadowed (grass, grit, pores): damp the grazing Fresnel sheen that otherwise greys the whole field
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n  material.specularF90 = 0.3; material.specularColor *= 0.7; material.specularColorBlended = material.specularColor;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(tm.normal_rough.a * iw, 0.8, 1.0);')
        .replace('#include <normal_fragment_begin>', `
  vec3 normal = normalize((viewMatrix * vec4(t3dWorldN, 0.0)).xyz);
  vec3 nonPerturbedNormal = normalize((viewMatrix * vec4(w_normal, 0.0)).xyz);
  float faceDirection = 1.0;
`)
        .replace('#include <normal_fragment_maps>', '');
    };
    m.customProgramCacheKey = () => 'terrain3d';
    return m;
  }

  _build() {
    const ms = this.meshSize;
    const geos = [
      gridGeometry(ms, ms), gridGeometry(2, ms * 4 + 8), gridGeometry(ms * 4 + 4, 2), gridGeometry(4, ms), gridGeometry(ms, 4),
      gridGeometry(2, ms * 4 + 2, true), gridGeometry(ms * 4 + 2, 2, true), gridGeometry(ms, ms, true),
      gridGeometry(2, ms * 4 + 8, true), gridGeometry(ms * 4 + 4, 2, true),
    ];
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    this.tilePosLod0 = [V(0, 0, ms), V(ms, 0, ms), V(ms, 0, 0), V(ms, 0, -ms), V(ms, 0, -ms * 2), V(0, 0, -ms * 2), V(-ms, 0, -ms * 2), V(-ms * 2, 0, -ms * 2),
      V(-ms * 2, 0, -ms), V(-ms * 2, 0, 0), V(-ms * 2, 0, ms), V(-ms, 0, ms), V(0, 0, 0), V(-ms, 0, 0), V(0, 0, -ms), V(-ms, 0, -ms)];
    this.trimA = [V(ms * 2, 0, -ms * 2), V(-ms * 2 - 2, 0, -ms * 2 - 2)];
    this.trimB = [V(-ms * 2, 0, -ms * 2 - 2), V(-ms * 2 - 2, 0, ms * 2)];
    this.tilePos = [V(2, 0, ms + 2), V(ms + 2, 0, ms + 2), V(ms + 2, 0, -2), V(ms + 2, 0, -ms - 2), V(ms + 2, 0, -ms * 2 - 2), V(-2, 0, -ms * 2 - 2),
      V(-ms - 2, 0, -ms * 2 - 2), V(-ms * 2 - 2, 0, -ms * 2 - 2), V(-ms * 2 - 2, 0, -ms + 2), V(-ms * 2 - 2, 0, 2), V(-ms * 2 - 2, 0, ms + 2), V(-ms + 2, 0, ms + 2)];
    this.offA = ms * 2 + 2; this.offB = ms * 2 + 4; this.offC = ms * 2 + 6;
    this.edgePos = [[this.offA, this.offA, -this.offB], [this.offB, -this.offB, -this.offC]];
    this.fillA = [V(ms - 2, 0, -ms * 2 - 2), V(-ms - 2, 0, ms + 2)];
    this.fillB = [V(ms + 2, 0, ms - 2), V(-ms * 2 - 2, 0, -ms - 2)];
    // instance counts per mesh kind across all LODs
    const L = this.lods;
    const count = (k) => {
      switch (k) {
        case STD_TILE: return 16; case TILE: return 12 * (L - 1);
        case STD_EDGE_A: case STD_EDGE_B: return 2; case EDGE_A: case EDGE_B: return 2 * (L - 1);
        case TRIM_A: case TRIM_B: return 2; case FILL_A: case FILL_B: return 2 * (L - 1);
      }
    };
    this.meshes = geos.map((g, k) => {
      const im = new THREE.InstancedMesh(g, this.material, count(k));
      im.frustumCulled = false; im.receiveShadow = true; im.castShadow = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
      return im;
    });
    this.last = new THREE.Vector2(1e9, 1e9);
  }

  // Terrain3DMesher::snap()
  update(target) {
    this.uniforms.uTarget.value.copy(target);
    if (Math.max(Math.abs(this.last.x - target.x), Math.abs(this.last.y - target.z)) < this.spacing) return;
    this.last.set(target.x, target.z);
    const sp = this.spacing;
    const snapped = new THREE.Vector3(Math.floor(target.x / sp) * sp, 0, Math.floor(target.z / sp) * sp);
    const cursor = new Array(10).fill(0);
    const m4 = new THREE.Matrix4();
    const put = (kind, origin, scale, pos) => {
      m4.makeScale(scale, 1, scale);
      m4.setPosition(origin.x * scale + pos.x, 0, origin.z * scale + pos.z);
      this.meshes[kind].setMatrixAt(cursor[kind]++, m4);
    };
    const o = new THREE.Vector3();
    for (let lod = 0; lod < this.lods; lod++) {
      const snapStep = Math.pow(2, lod + 1) * sp;
      const scale = Math.pow(2, lod) * sp;
      const pos = new THREE.Vector3(Math.round(snapped.x / snapStep) * snapStep, 0, Math.round(snapped.z / snapStep) * snapStep);
      const nextStep = Math.pow(2, lod + 2) * sp;
      const nx = Math.round(snapped.x / nextStep) * nextStep, nz = Math.round(snapped.z / nextStep) * nextStep;
      const tx = Math.min(2, Math.max(0, Math.round((pos.x - nx) / snapStep) + 1));
      const tz = Math.min(2, Math.max(0, Math.round((pos.z - nz) / snapStep) + 1));
      if (lod === 0) for (const p of this.tilePosLod0) put(STD_TILE, p, scale, pos);
      else for (const p of this.tilePos) put(TILE, p, scale, pos);
      for (let i = 0; i < 2; i++) {
        o.set(this.edgePos[i][tx], 0, -(this.offA + tz * 2)); put(lod === 0 ? STD_EDGE_A : EDGE_A, o, scale, pos);
        o.set(-this.offA, 0, this.edgePos[i][tz]); put(lod === 0 ? STD_EDGE_B : EDGE_B, o, scale, pos);
      }
      if (lod === 0) { for (const p of this.trimA) put(TRIM_A, p, scale, pos); for (const p of this.trimB) put(TRIM_B, p, scale, pos); }
      else { for (const p of this.fillA) put(FILL_A, p, scale, pos); for (const p of this.fillB) put(FILL_B, p, scale, pos); }
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }
}
