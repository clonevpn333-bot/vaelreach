// Small procedural-geometry kit: build parts with vertex colours, transform, and merge into one BufferGeometry.
import * as THREE from 'three';

export function colored(geo, color, jitter = 0, seed = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  let s = seed * 9301 + 49297;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  for (let i = 0; i < n; i += 3) { // per-face jitter keeps a faceted, painted look
    const j = 1 + (rnd() - 0.5) * jitter;
    for (let k = 0; k < 3; k++) { col[(i + k) * 3] = c.r * j; col[(i + k) * 3 + 1] = c.g * j; col[(i + k) * 3 + 2] = c.b * j; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function xf(geo, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...(typeof s === 'number' ? [s, s, s] : s)));
  geo.applyMatrix4(m); return geo;
}

// noise-displaced blob (for foliage clumps and boulders)
export function blob(radius, detail, amp, seed, squash = 1) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 3.1 + seed) * Math.sin(v.y * 2.7 + seed * 1.7) * Math.sin(v.z * 3.3 + seed * 0.3);
    const n2 = Math.sin(v.x * 7.3 + seed * 3.1) * Math.sin(v.z * 6.1 - seed) * 0.5;
    v.multiplyScalar(1 + (n + n2) * amp); v.y *= squash;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export function merge(geos) {
  let n = 0; for (const g of geos) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = 5 / 6; uv[i * 2 + 1] = 0.5; } // solid tile of the leaf atlas
  let o = 0;
  for (let g of geos) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3); nrm.set(g.attributes.normal.array, o * 3);
    if (g.attributes.color) col.set(g.attributes.color.array, o * 3); else col.fill(1, o * 3, (o + c) * 3);
    if (g.userData.cardUV && g.attributes.uv) uv.set(g.attributes.uv.array, o * 2); // only leaf cards sample the atlas
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

// seeded RNG (mulberry32)
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const hash2 = (x, z) => { const k = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return k - Math.floor(k); };

// Leaf cards: K quads scattered through an ellipsoid canopy, with spherical normals (soft, volumetric shading)
// and UVs into one tile of the leaf atlas. tile: 0 broadleaf, 1 needles.
export function cards(center, radius, K, size, color, seed, tile = 0, squash = 0.8, droop = 0) {
  const R = rng(seed * 7919 + 13), pos = [], nrm = [], uv = [], col = [];
  const c = new THREE.Color(color), v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), nn = new THREE.Vector3();
  const u0 = tile / 3;
  for (let k = 0; k < K; k++) {
    // point in the ellipsoid, biased to the shell
    const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1), rr = radius * (0.45 + 0.55 * Math.cbrt(R()));
    const p = new THREE.Vector3(Math.sin(ph) * Math.cos(th) * rr, Math.cos(ph) * rr * squash, Math.sin(ph) * Math.sin(th) * rr);
    // card plane: facing mostly outward, random roll
    nn.copy(p).normalize().lerp(new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5), 0.6).normalize();
    a.set(0, 1, 0).cross(nn); if (a.lengthSq() < 1e-4) a.set(1, 0, 0); a.normalize();
    b.copy(nn).cross(a).normalize();
    const roll = R() * Math.PI * 2, ca = Math.cos(roll), sa = Math.sin(roll);
    const ax = a.clone().multiplyScalar(ca).addScaledVector(b, sa), bx = b.clone().multiplyScalar(ca).addScaledVector(a, -sa);
    const s = size * (0.75 + R() * 0.5), j = 0.85 + R() * 0.3;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    for (const [cx, cy] of corners) {
      v.copy(p).addScaledVector(ax, cx * s * 0.5).addScaledVector(bx, cy * s * 0.5);
      if (droop) v.y -= droop * (v.x * v.x + v.z * v.z) / (radius * radius) * radius * 0.4;
      pos.push(v.x + center[0], v.y + center[1], v.z + center[2]);
      const sn = v.clone().normalize().lerp(new THREE.Vector3(0, 1, 0), 0.35).normalize();
      nrm.push(sn.x, sn.y, sn.z);
      uv.push(u0 + (cx * 0.5 + 0.5) / 3, cy * 0.5 + 0.5);
      // inner leaves darker (cheap self-shadowing)
      const occ = 0.55 + 0.45 * Math.min(1, v.length() / radius);
      col.push(c.r * j * occ, c.g * j * occ, c.b * j * occ);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.userData.cardUV = true;
  return g;
}

// Procedural leaf atlas (canvas): broadleaf sprays | needle sprays | solid white, alpha cut-out.
export function leafAtlas() {
  const S = 768, cv = document.createElement('canvas'); cv.width = S; cv.height = 256;
  const g = cv.getContext('2d');
  const R = rng(99);
  g.clearRect(0, 0, S, 256);
  // broadleaf: ~70 leaves around a twig
  for (let i = 0; i < 90; i++) {
    const x = 128 + (R() - 0.5) * 210, y = 128 + (R() - 0.5) * 210;
    if (Math.hypot(x - 128, y - 128) > 112) continue;
    const ang = R() * Math.PI * 2, L = 16 + R() * 14, Wd = L * 0.45;
    const sh = 0.75 + R() * 0.4;
    g.save(); g.translate(x, y); g.rotate(ang);
    g.fillStyle = `rgb(${Math.round(255 * sh)},${Math.round(255 * sh)},${Math.round(255 * sh)})`;
    g.beginPath(); g.moveTo(-L / 2, 0); g.quadraticCurveTo(0, -Wd, L / 2, 0); g.quadraticCurveTo(0, Wd, -L / 2, 0); g.fill();
    g.strokeStyle = `rgba(0,0,0,0.25)`; g.lineWidth = 1; g.beginPath(); g.moveTo(-L / 2, 0); g.lineTo(L / 2, 0); g.stroke();
    g.restore();
  }
  // needles: fans of thin strokes
  for (let i = 0; i < 26; i++) {
    const x = 384 + (R() - 0.5) * 180, y = 128 + (R() - 0.5) * 180;
    if (Math.hypot(x - 384, y - 128) > 100) continue;
    const ang = R() * Math.PI * 2;
    for (let k = 0; k < 18; k++) {
      const a = ang + (k / 17 - 0.5) * 1.6, L = 22 + R() * 14, sh = 0.7 + R() * 0.4;
      g.strokeStyle = `rgb(${Math.round(255 * sh)},${Math.round(255 * sh)},${Math.round(255 * sh)})`; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); g.stroke();
    }
  }
  // third tile: solid white for trunks and inner volumes (sampled at its centre, safe at every mip)
  g.fillStyle = '#fff'; g.fillRect(512, 0, 256, 256);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
