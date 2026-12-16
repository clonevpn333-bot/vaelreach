// Road geometry that the terrain splat cannot draw: highway asphalt with lane markings (procedural, no textures),
// and bridge decks with parapets and piers wherever a road crosses fresh water, with static colliders so cars
// and people can actually cross.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const LANE = 3.6;

function asphaltMaterial(width) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWidth = { value: width };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 uvr;\nvarying vec2 vR;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = uvr;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vR; uniform float uWidth;
float hsh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + vec2(1, 1)), f.x), f.y); }
float band(float d, float w) { float aa = fwidth(d) * 1.2 + 0.01; return 1.0 - smoothstep(w - aa, w + aa, d); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float x = (vR.x - 0.5) * uWidth, s = vR.y, ax = abs(x);
        // asphalt: fine grain, larger repair patches, darker wheel tracks
        float g = vn(vec2(x, s) * 3.1) * 0.5 + vn(vec2(x, s) * 0.21) * 0.5;
        float track = band(abs(fract((ax + ${(LANE / 2).toFixed(2)}) / ${LANE.toFixed(1)}) - 0.5) * ${LANE.toFixed(1)} - 0.0, 0.45) * step(ax, ${(LANE * 2).toFixed(1)});
        vec3 col = vec3(0.052, 0.054, 0.058) * (0.82 + 0.36 * g) * (1.0 - 0.12 * track);
        col = mix(col, vec3(0.085, 0.083, 0.08), step(${(LANE * 2 + 0.1).toFixed(2)}, ax)); // shoulder
        float wear = 0.75 + 0.25 * vn(vec2(s * 0.08, x));
        // markings: double yellow centre, dashed lane lines, solid white edges
        float yel = band(abs(ax - 0.16), 0.065);
        float dash = band(abs(ax - ${LANE.toFixed(1)}), 0.07) * step(fract(s / 12.0), 0.34);
        float edge = band(abs(ax - ${(LANE * 2).toFixed(2)}), 0.1);
        col = mix(col, vec3(0.72, 0.52, 0.10) * wear, yel);
        col = mix(col, vec3(0.78) * wear, max(dash, edge));
        diffuseColor.rgb = col;
      }`);
  };
  return m;
}

export class RoadMeshes {
  constructor(scene, world, physics, preset) {
    this.group = new THREE.Group(); this.group.name = 'roads'; scene.add(this.group);
    this.bodies = [];
    const hwW = 7.5 * 2 + 1.2;
    this.asphalt = asphaltMaterial(hwW);
    this.stone = new THREE.MeshStandardMaterial({ color: 0x8d867a, roughness: 0.92 });
    for (const rd of world.roads) if (rd.type === 'highway') this._ribbon(rd, hwW);
    for (const rd of world.roads) this._bridges(rd, physics, preset);
  }
  // asphalt strip following the carved profile, in ~160 m chunks so the camera can cull them
  _ribbon(rd, width) {
    const P = rd.pts, H = rd.heights, n = P.length, CH = 40;
    let dist = 0; const D = [0]; for (let i = 1; i < n; i++) D.push(dist += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    for (let a = 0; a < n - 1; a += CH) {
      const b = Math.min(n - 1, a + CH), m = b - a + 1;
      const pos = new Float32Array(m * 2 * 3), uvr = new Float32Array(m * 2 * 2), nor = new Float32Array(m * 2 * 3), idx = [];
      for (let k = 0; k < m; k++) {
        const i = a + k, p = P[i], q0 = P[Math.max(0, i - 1)], q1 = P[Math.min(n - 1, i + 1)];
        let tx = q1[0] - q0[0], tz = q1[1] - q0[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const nx = -tz, nz = tx, y = H[i] + 0.07;
        for (let s = 0; s < 2; s++) {
          const o = (s ? -1 : 1) * width / 2, j = k * 2 + s;
          pos.set([p[0] + nx * o, y, p[1] + nz * o], j * 3); nor.set([0, 1, 0], j * 3); uvr.set([s ? 1 : 0, D[i]], j * 2);
        }
        if (k < m - 1) { const j = k * 2; idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); } // counter-clockwise seen from above
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uvr', new THREE.BufferAttribute(uvr, 2));
      g.setIndex(idx); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, this.asphalt); mesh.receiveShadow = true; this.group.add(mesh);
    }
  }
  // decks over water: slab + parapets + piers; colliders for slab and parapets
  _bridges(rd, physics, preset) {
    const P = rd.pts, H = rd.heights, W = rd.halfW + 0.6, ow = rd.overWater; if (!ow) return;
    const parts = [];
    for (let i = 0; i < P.length - 1; i++) {
      if (!ow[i] || !ow[i + 1]) continue;
      const a = P[i], b = P[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz), yaw = Math.atan2(dx, dz);
      const cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2, y = (H[i] + H[i + 1]) / 2;
      const box = (w, h, l, ox, oy) => { const g = new THREE.BoxGeometry(w, h, l); g.translate(ox, oy, 0); g.rotateY(yaw); g.translate(cx, y, cz); parts.push(g); };
      box(W * 2, 0.7, len + 0.05, 0, -0.33);                       // deck slab (its top is the road surface)
      box(0.35, 0.95, len + 0.05, W - 0.17, 0.45); box(0.35, 0.95, len + 0.05, -W + 0.17, 0.45); // parapets
      if (i % 3 === 0) { // pier down to the river bed
        const bed = Math.min(physics?.world?.sample?.(cx, cz) ?? y - 6, y - 1), ph = y - 0.7 - bed + 1;
        const g = new THREE.BoxGeometry(W * 1.2, ph, 1.6); g.translate(0, -0.7 - ph / 2, 0); g.rotateY(yaw); g.translate(cx, y, cz); parts.push(g);
      }
      if (physics) {
        this.bodies.push(physics.addBox(cx, y - 0.33, cz, W, 0.35, len / 2 + 0.25, yaw));
        const rx = Math.cos(yaw), rz = -Math.sin(yaw); // local +x in world
        for (const s of [1, -1]) this.bodies.push(physics.addBox(cx + rx * (W - 0.17) * s, y + 0.45, cz + rz * (W - 0.17) * s, 0.17, 0.48, len / 2 + 0.25, yaw));
      }
    }
    if (!parts.length) return;
    const g = mergeGeometries(parts.map(p => p.toNonIndexed())); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, this.stone); mesh.castShadow = !!preset?.shadows; mesh.receiveShadow = true; this.group.add(mesh);
    for (const p of parts) p.dispose();
  }
}
