// Water: ocean (camera-following grid with Gerstner swell), rivers + lakes (one mesh built from the
// world's fresh-water surface grid, with per-vertex flow), and the great waterfall curtain + mist.
// Depth colour uses the terrain heightmap, so shallows, sandbars and river banks shade correctly.
import * as THREE from 'three';
import { W } from './heightmap.js';
import { waterNormalTexture } from '../core/noisetex.js';

const COMMON = `
uniform sampler2D uHeight; uniform sampler2D uWaterNrm; uniform float uTime;
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uZenith; uniform vec3 uHorizon;
uniform float uRes, uCell, uHalf;
float terrainH(vec2 wxz){ vec2 g = clamp((wxz + uHalf) / uCell, vec2(0.0), vec2(uRes - 1.001)); return texture(uHeight, (g + 0.5) / uRes).r; }
`;

const VERT = `
${COMMON}
attribute vec2 flow; attribute float kind;
uniform vec3 uCamPos; uniform float uOcean;
varying vec3 vWorld; varying vec2 vFlow; varying float vKind; varying float vView;
vec3 gerstner(vec2 p, vec2 d, float steep, float wl, float t){
  float k = 6.28318 / wl; float c = sqrt(9.8 / k); float f = k * (dot(d, p) - c * t); float a = steep / k;
  return vec3(d.x * a * cos(f), a * sin(f), d.y * a * cos(f));
}
void main(){
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
  if (uOcean > 0.5) {
    float depth = clamp(-terrainH(p.xz), 0.0, 30.0);
    float amp = smoothstep(0.0, 6.0, depth) * 0.9 + 0.1;
    float fade = 1.0 - smoothstep(600.0, 1400.0, distance(p.xz, uCamPos.xz));
    vec3 g = gerstner(p.xz, normalize(vec2(1.0, 0.6)), 0.10, 38.0, uTime) + gerstner(p.xz, normalize(vec2(-0.4, 1.0)), 0.08, 21.0, uTime)
      + gerstner(p.xz, normalize(vec2(0.7, -0.5)), 0.06, 11.0, uTime);
    p += g * amp * fade;
  }
  vWorld = p; vFlow = flow; vKind = kind;
  vec4 mv = viewMatrix * vec4(p, 1.0); vView = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
${COMMON}
uniform vec3 uCamPos; uniform float uOcean; uniform vec3 uShallow; uniform vec3 uDeep; uniform float uNight;
varying vec3 vWorld; varying vec2 vFlow; varying float vKind; varying float vView;
vec4 nrmSample(vec2 uv){ return texture(uWaterNrm, uv); }
void main(){
  float tH = terrainH(vWorld.xz);
  float depth = max(vWorld.y - tH, 0.0);
  // two-phase flow-mapped normals (rivers) or two crossing scrolling layers (ocean/lakes)
  vec2 uv = vWorld.xz * 0.045;
  vec3 n;
  float foamTex;
  float speed = length(vFlow);
  if (speed > 0.01) {
    float ph0 = fract(uTime * 0.35), ph1 = fract(uTime * 0.35 + 0.5);
    float wgt = abs(ph0 - 0.5) * 2.0;
    vec4 a = nrmSample(uv - vFlow * ph0 * 0.6), b = nrmSample(uv - vFlow * ph1 * 0.6 + 0.37);
    vec4 s = mix(a, b, wgt);
    n = normalize(vec3((s.r - 0.5) * 2.0, 1.0, (s.g - 0.5) * 2.0) * vec3(1.2, 1.0, 1.2));
    foamTex = s.a;
  } else {
    vec4 a = nrmSample(uv + vec2(uTime * 0.012, uTime * 0.007));
    vec4 b = nrmSample(uv * 1.9 + vec2(-uTime * 0.016, uTime * 0.011));
    n = normalize(vec3((a.r + b.r - 1.0) * 1.3, 1.0, (a.g + b.g - 1.0) * 1.3));
    foamTex = a.a * 0.6 + b.a * 0.4;
  }
  // calmer fresh water, and distance softening of the normal (avoids sparkle aliasing)
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), (uOcean > 0.5 ? 0.0 : 0.45) + smoothstep(40.0, 600.0, vView) * 0.5));
  vec3 V = normalize(uCamPos - vWorld);
  float NdV = max(dot(n, V), 0.0);
  float fres = (0.02 + 0.98 * pow(1.0 - NdV, 5.0)) * (uOcean > 0.5 ? 1.0 : 0.8);
  vec3 R = reflect(-V, n);
  // reflected sky; low reflections mostly see the far shore (no SSR), so the horizon band is darkened
  vec3 farShore = mix(uHorizon * 0.55, vec3(0.10, 0.14, 0.10) * (uSunColor * 0.3 + uZenith), uOcean > 0.5 ? 0.15 : 0.65);
  vec3 sky = mix(farShore, uZenith * 1.1, smoothstep(0.0, 0.35, R.y));
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(n, H), 0.0), 900.0) * 40.0 + pow(max(dot(n, H), 0.0), 80.0) * 0.25;
  // body colour by depth (Beer-Lambert-ish), lit by sun + sky
  float ext = 1.0 - exp(-depth * (uOcean > 0.5 ? 0.12 : 0.35));
  vec3 lightIn = uSunColor * max(uSunDir.y, 0.0) * 0.3 + uZenith * 0.5; // sun term is irradiance: ~1/pi diffuse
  vec3 body = mix(uShallow, uDeep, ext) * lightIn;
  // subsurface glow on wave flanks facing the sun
  body += uShallow * uSunColor * pow(max(dot(V, -uSunDir) * 0.5 + 0.5, 0.0), 4.0) * 0.15 * (1.0 - ext);
  vec3 col = mix(body, sky, fres) + uSunColor * spec * (1.0 - uNight);
  // shore & rapids foam
  float shore = 1.0 - smoothstep(0.0, uOcean > 0.5 ? 1.4 : 0.35, depth);
  float rapids = smoothstep(0.8, 2.5, speed);
  float foam = smoothstep(0.45, 0.75, foamTex + shore * 0.55 + rapids * 0.35) * max(shore, rapids * 0.7);
  float wave = sin(uTime * 1.3 - depth * 3.0) * 0.5 + 0.5;
  foam = max(foam, shore * smoothstep(0.55, 0.9, foamTex * wave + shore * 0.3) * step(0.01, uOcean));
  col = mix(col, (uSunColor * max(uSunDir.y, 0.05) * 0.8 + uZenith * 0.8), clamp(foam, 0.0, 1.0));
  float alpha = clamp(max(ext * 1.15, fres) + foam + 0.12, 0.0, 1.0);
  // fade sea at the edge of the world into the sky haze
  gl_FragColor = vec4(col, alpha);
}`;

export class Water {
  constructor(ctx, world, terrain, preset = {}) {
    this.ctx = ctx; this.world = world; this.preset = preset;
    this.nrmTex = waterNormalTexture(256);
    this.uniforms = {
      uHeight: { value: null }, uWaterNrm: { value: this.nrmTex }, uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() },
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
      uRes: { value: W.res }, uCell: { value: W.cell }, uHalf: { value: W.half },
      uCamPos: { value: new THREE.Vector3() }, uNight: { value: 0 },
    };
    // terrain height texture is NEAREST; water samples it linearly for smooth shore lines
    this.heightLinear = terrain.heightTex.clone();
    this.heightLinear.minFilter = this.heightLinear.magFilter = THREE.LinearFilter; this.heightLinear.needsUpdate = true;
    this.uniforms.uHeight.value = this.heightLinear;
    const mk = (ocean, shallow, deep) => new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: true,
      uniforms: { ...this.uniforms, uOcean: { value: ocean }, uShallow: { value: new THREE.Color(...shallow) }, uDeep: { value: new THREE.Color(...deep) } },
    });
    this.oceanMat = mk(1, [0.10, 0.55, 0.52], [0.01, 0.09, 0.17]);
    this.freshMat = mk(0, [0.16, 0.42, 0.36], [0.02, 0.12, 0.14]);
    this.group = new THREE.Group(); ctx.scene.add(this.group);
    this._ocean();
    this._fresh();
    this._falls();
  }
  _ocean() {
    // radial grid: dense near the camera, sparse far away; follows the camera snapped to the grid
    const rings = this.preset.waterDetail ? 72 : 40, segs = this.preset.waterDetail ? 128 : 64, pos = [], idx = [];
    for (let r = 0; r <= rings; r++) {
      const t = r / rings, rad = r === 0 ? 0 : Math.pow(t, 2.2) * 12000;
      for (let s = 0; s < segs; s++) { const a = s / segs * Math.PI * 2; pos.push(Math.cos(a) * rad, 0, Math.sin(a) * rad); }
    }
    for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
      const a = r * segs + s, b = r * segs + (s + 1) % segs, c = a + segs, d = b + segs;
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('flow', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.setAttribute('kind', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
    g.setIndex(idx);
    this.ocean = new THREE.Mesh(g, this.oceanMat);
    this.ocean.frustumCulled = false; this.ocean.renderOrder = 5;
    this.group.add(this.ocean);
  }
  // Rivers (ribbons) + lakes (merged row quads), bucketed into 1 km chunks for frustum culling.
  _fresh() {
    const w = this.world, CH = 1024, chunks = new Map();
    const chunk = (x, z) => {
      const k = Math.floor((x + W.half) / CH) + ',' + Math.floor((z + W.half) / CH);
      let c = chunks.get(k); if (!c) chunks.set(k, c = { pos: [], flow: [], idx: [] }); return c;
    };
    const quad = (c, p, f) => { // p: 4 corners [x,y,z], f: 4 flows [fx,fz]; order a b c d (a-b near edge, c-d far edge)
      const base = c.pos.length / 3;
      for (let k = 0; k < 4; k++) { c.pos.push(p[k][0], p[k][1], p[k][2]); c.flow.push(f[k][0], f[k][1]); }
      c.idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    };
    // rivers
    for (const rv of w.rivers) {
      const P = rv.path, S = rv.surface, Wd = rv.width, n = P.length;
      const L = [], Rr = [], F = [];
      for (let i = 0; i < n; i++) {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
        let tx = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const hw = Wd[i] * 0.62 + 1.0, y = S[i] + 0.04;
        L.push([P[i][0] - tz * hw, y, P[i][1] + tx * hw]); Rr.push([P[i][0] + tz * hw, y, P[i][1] - tx * hw]);
        const drop = i < n - 1 ? Math.max(0, S[i] - S[i + 1]) / (Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]) || 1) : 0;
        const sp = Math.min(3, 0.6 + drop * 25);
        F.push([tx * sp, tz * sp]);
      }
      for (let i = 0; i < n - 1; i++) {
        if (S[i] - S[i + 1] > 3) continue; // the waterfall curtain covers big steps
        quad(chunk(P[i][0], P[i][1]), [L[i], Rr[i], L[i + 1], Rr[i + 1]], [F[i], F[i], F[i + 1], F[i + 1]]);
      }
    }
    // lakes: merge horizontal runs of lake cells (dilated by one cell so the plane slides under the shore)
    const hy = w.hydro;
    if (hy) {
      const G = hy.G, cs = hy.cell, id = hy.lakeId;
      // lake ids dilated by two coarse cells so the plane always reaches under the shaped shore
      let D = Int32Array.from(id);
      for (let pass = 0; pass < 2; pass++) {
        const N2 = Int32Array.from(D);
        for (let r = 0; r < G; r++) for (let c = 0; c < G; c++) {
          if (D[r * G + c] >= 0) continue;
          for (let k = 0; k < 8; k++) {
            const cc = c + [1, -1, 0, 0, 1, 1, -1, -1][k], rr = r + [0, 0, 1, -1, 1, -1, 1, -1][k];
            if (cc < 0 || rr < 0 || cc >= G || rr >= G) continue;
            const v = D[rr * G + cc];
            // never spread a lake over lower ground (its outlet valley)
            if (v >= 0 && hy.Hc[r * G + c] >= w.lakes[v].level - 0.3) { N2[r * G + c] = v; break; }
          }
        }
        D = N2;
      }
      const dil = (c, r) => D[r * G + c];
      const z0 = [0, 0];
      for (let r = 0; r < G; r++) {
        let c = 0;
        while (c < G) {
          const l = dil(c, r);
          if (l < 0) { c++; continue; }
          let e = c; while (e + 1 < G && dil(e + 1, r) === l && (e + 1 - c) < 32) e++;
          const L = w.lakes[l].level + 0.03;
          const x0 = c * cs - W.half, x1 = (e + 1) * cs - W.half, za = r * cs - W.half, zb = (r + 1) * cs - W.half;
          quad(chunk((x0 + x1) / 2, (za + zb) / 2), [[x0, L, za], [x1, L, za], [x0, L, zb], [x1, L, zb]], [z0, z0, z0, z0]);
          c = e + 1;
        }
      }
    }
    this.freshTris = 0;
    for (const c of chunks.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(c.pos, 3));
      g.setAttribute('flow', new THREE.Float32BufferAttribute(c.flow, 2));
      g.setAttribute('kind', new THREE.Float32BufferAttribute(new Float32Array(c.pos.length / 3), 1));
      g.setIndex(c.idx); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, this.freshMat); m.renderOrder = 6;
      this.group.add(m);
      this.freshTris += c.idx.length / 3;
    }
    this.freshChunks = chunks.size;
  }
  // All waterfall curtains in one geometry + one mist particle system.
  _falls() {
    const falls = this.world.waterfalls || []; if (!falls.length) return;
    const hi = !!this.preset.waterDetail;
    const cols = hi ? 12 : 6;
    const pos = [], uv = [], len = [], idx = [];
    const mist = [], seeds = [];
    const mistBudget = hi ? 1600 : 400;
    const totalDrop = falls.reduce((s, f) => s + f.drop * f.width, 0);
    for (const f of falls) {
      const dir = new THREE.Vector2(f.dir.x, f.dir.z).normalize(), side = new THREE.Vector2(-dir.y, dir.x);
      const H = f.top.y - f.bottom.y, horiz = Math.hypot(f.bottom.x - f.top.x, f.bottom.z - f.top.z);
      const rows = Math.max(6, Math.min(hi ? 40 : 16, Math.round(H / 3)));
      const base = pos.length / 3;
      for (let r = 0; r <= rows; r++) {
        const t = r / rows;
        const out = Math.sqrt(t) * Math.min(6, 1 + H * 0.05) + horiz * Math.pow(t, 0.8);
        const y = f.top.y + 0.2 - t * H;
        for (let c = 0; c <= cols; c++) {
          const s = c / cols - 0.5, width = f.width * (1.0 + t * 0.3);
          const bulge = Math.cos(s * Math.PI) * Math.min(2, H * 0.02) * Math.sin(t * Math.PI);
          pos.push(f.top.x + dir.x * (out + bulge) + side.x * s * width, y, f.top.z + dir.y * (out + bulge) + side.y * s * width);
          uv.push(c / cols, t); len.push(H);
        }
      }
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const a = base + r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
      const n = Math.max(4, Math.round(mistBudget * f.drop * f.width / totalDrop));
      for (let i = 0; i < n; i++) {
        const s = (Math.random() - 0.5) * f.width * 1.5, o = horiz + 2 + Math.random() * (6 + f.width);
        mist.push(f.top.x + dir.x * o + side.x * s, f.bottom.y + Math.random() * Math.min(14, H * 0.4), f.top.z + dir.y * o + side.y * s);
        seeds.push(Math.random(), Math.min(1.6, 0.5 + f.drop / 60));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('flen', new THREE.Float32BufferAttribute(len, 1));
    g.setIndex(idx); g.computeBoundingSphere();
    this.fallsMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uWaterNrm: this.uniforms.uWaterNrm, uTime: this.uniforms.uTime, uSunColor: this.uniforms.uSunColor, uZenith: this.uniforms.uZenith },
      vertexShader: `attribute float flen; varying vec2 vUv; varying float vLen; void main(){ vUv = uv; vLen = flen; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D uWaterNrm; uniform float uTime; uniform vec3 uSunColor; uniform vec3 uZenith;
        varying vec2 vUv; varying float vLen;
        void main(){
          float v = vUv.y * vLen * 0.05;
          float a = texture2D(uWaterNrm, vec2(vUv.x * 3.0, v * 0.6 - uTime * 0.9)).a;
          float b = texture2D(uWaterNrm, vec2(vUv.x * 7.0 + 0.3, v * 1.3 - uTime * 1.7)).b;
          float streak = smoothstep(0.35, 0.8, a * 0.6 + b * 0.6);
          float edge = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
          float top = smoothstep(0.0, 0.03, vUv.y);
          vec3 base = mix(vec3(0.12, 0.35, 0.36), vec3(0.85, 0.95, 1.0), streak) * (uSunColor * 0.45 + uZenith * 0.7);
          gl_FragColor = vec4(base * (1.0 + vUv.y * 0.5), (0.55 + streak * 0.45) * edge * top);
        }`,
    });
    this.fallsMesh = new THREE.Mesh(g, this.fallsMat);
    this.fallsMesh.renderOrder = 7;
    this.group.add(this.fallsMesh);
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.Float32BufferAttribute(mist, 3)); mg.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 2));
    this.mistMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: this.uniforms.uTime, uSunColor: this.uniforms.uSunColor, uZenith: this.uniforms.uZenith, uScale: { value: 900 } },
      vertexShader: `attribute vec2 seed; uniform float uTime; uniform float uScale; varying float vA;
        void main(){ vec3 p = position; float t = fract(seed.x + uTime * 0.05); p.y += t * 14.0 * seed.y; p.x += sin(uTime * 0.3 + seed.x * 20.0) * 3.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); vA = sin(t * 3.14159) * 0.2 * (1.0 - smoothstep(250.0, 600.0, -mv.z)); gl_PointSize = min(400.0, uScale * (4.0 + seed.x * 6.0) * seed.y / -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uSunColor; uniform vec3 uZenith; varying float vA;
        void main(){ vec2 c = gl_PointCoord - 0.5; float d = 1.0 - smoothstep(0.1, 0.5, length(c)); gl_FragColor = vec4((uSunColor * 0.5 + uZenith) * 0.9, d * vA); }`,
    });
    this.mist = new THREE.Points(mg, this.mistMat);
    this.mist.frustumCulled = false; this.mist.renderOrder = 8;
    this.group.add(this.mist);
  }
  update(camera, atmo, time, viewportH) {
    const u = this.uniforms;
    u.uTime.value = time; u.uCamPos.value.copy(camera.position);
    u.uSunDir.value.copy(atmo.sunDir); u.uSunColor.value.copy(atmo.sunColor);
    u.uZenith.value.copy(atmo.zenithColor); u.uHorizon.value.copy(atmo.horizonColor);
    u.uNight.value = THREE.MathUtils.smoothstep(-atmo.sunDir.y, -0.05, 0.15);
    for (const m of [this.oceanMat, this.freshMat]) m.uniforms.uCamPos.value.copy(camera.position);
    const snap = 16;
    this.ocean.position.set(Math.round(camera.position.x / snap) * snap, 0, Math.round(camera.position.z / snap) * snap);
    if (this.mistMat) this.mistMat.uniforms.uScale.value = viewportH * 0.9;
  }
}
