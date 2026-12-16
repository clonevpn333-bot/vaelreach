// Kit buildings: normalized GLB houses (tools/normalize_asset.mjs) drawn as GPU instances, one draw per model
// per LOD. Near instances use the full mesh, far ones the meshopt-simplified *_lod.glb. Front (door side) = +z.
import * as THREE from 'three';

// footprints (m) measured from the normalized models; role steers where the layout uses them
export const KIT = {
  cottage: { w: 6.9, d: 6.7, h: 8.5, role: 'row' },
  townhouse: { w: 7.0, d: 7.4, h: 12.5, role: 'row' },
  milekhin: { w: 13.0, d: 12.7, h: 11.5, role: 'wide' },
  tavern: { w: 12.1, d: 9.4, h: 11, role: 'landmark' },
  gatehouse: { w: 15.1, d: 12.8, h: 12, role: 'gate' },
  windmill: { w: 16.2, d: 9.6, h: 15, role: 'outskirts' },
};

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

export function extract(root) {
  // normalized models: one primitive per material; keep each mesh with its matrix relative to the root
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    const mat = o.material; mat.envMapIntensity = 1; if (mat.map) mat.map.anisotropy = 8;
    if (mat.transparent && mat.opacity > 0.98) mat.transparent = false;
    if (mat.alphaTest > 0 || mat.transparent) { mat.transparent = false; mat.alphaTest = Math.max(mat.alphaTest, 0.4); mat.side = THREE.DoubleSide; }
    parts.push({ geo: o.geometry, mat, local: o.matrixWorld.clone() });
  });
  return parts;
}

export class TownKit {
  // names: buildings with a *_lod.glb far version; props: 'dir/name' paths drawn near only (culled at farCull)
  static async load(loader, names, base = 'models/buildings/', { lod = true, farCull = Infinity } = {}) {
    const kit = new TownKit(); kit.farCull = farCull;
    await Promise.all(names.map(async (n) => {
      const [hi, lo] = await Promise.all([loader.loadAsync(`${base}${n}.glb`), lod ? loader.loadAsync(`${base}${n}_lod.glb`) : null]);
      kit.models[n] = { hi: extract(hi.scene), lo: lo ? extract(lo.scene) : null, list: [] };
    }));
    return kit;
  }
  constructor() { this.models = {}; this.group = new THREE.Group(); this.near = 150; this._frame = 0; this.farCull = Infinity; }
  add(name, x, y, z, yaw, tint = 1, scale = 1) {
    const M = this.models[name]; if (!M) return null;
    const inst = { name, x, y, z, yaw, tint, m: new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromAxisAngle(_up, yaw), _s.setScalar(scale)) };
    _s.setScalar(1);
    M.list.push(inst); return inst;
  }
  // after more instances were added: throw the instanced meshes away and build again
  rebuild() {
    if (!this._scene) return;
    for (const c of [...this.group.children]) this.group.remove(c);
    for (const M of Object.values(this.models)) { delete M.hiMeshes; delete M.loMeshes; }
    this._scene.remove(this.group); this.build(this._scene, this._opts);
  }
  build(scene, { near = 150, shadows = true } = {}) {
    this.near = near; this._scene = scene; this._opts = { near, shadows };
    for (const [n, M] of Object.entries(this.models)) {
      if (!M.list.length) continue;
      for (const lod of ['hi', 'lo']) {
        if (!M[lod]) continue;
        M[lod + 'Meshes'] = M[lod].map((P, j) => {
          const im = new THREE.InstancedMesh(P.geo, P.mat, M.list.length);
          im.castShadow = shadows; im.receiveShadow = true; im.count = 0; im.name = `kit_${n}_${lod}${j}`;
          im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(M.list.length * 3), 3);
          this.group.add(im); return im;
        });
      }
    }
    scene.add(this.group);
    this.update(new THREE.Vector3(1e9, 0, 0), true);
  }
  // reassign instances between the near and far meshes (cheap: a few hundred instances; on camera moves of 8 m+)
  update(cam, force = false) {
    const lc = this._last || (this._last = new THREE.Vector3(1e9, 0, 0));
    if (!force && lc.distanceToSquared(cam) < 64 && (this._frame++ % 30)) return;
    lc.copy(cam);
    const c = new THREE.Color();
    for (const M of Object.values(this.models)) {
      if (!M.hiMeshes) continue;
      let h = 0, l = 0;
      for (const it of M.list) {
        const d = Math.hypot(it.x - cam.x, it.z - cam.z);
        if (d > this.farCull) continue;
        const near = d < this.near || !M.lo, meshes = near ? M.hiMeshes : M.loMeshes, parts = near ? M.hi : M.lo, k = near ? h++ : l++;
        c.setRGB(it.tint, it.tint * 0.995, it.tint * 0.985);
        for (let j = 0; j < parts.length; j++) { _m.multiplyMatrices(it.m, parts[j].local); meshes[j].setMatrixAt(k, _m); meshes[j].setColorAt(k, c); }
      }
      for (const [meshes, n] of [[M.hiMeshes, h], [M.loMeshes, l]]) {
        if (!meshes) continue;
        for (const mesh of meshes) {
          mesh.count = n; mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
          if (n) mesh.computeBoundingSphere();
          mesh.visible = n > 0;
        }
      }
    }
  }
}

// ---------- oriented-rectangle overlap (separating axis) for tight street frontage ----------
export function rectsOverlap(a, b, pad = 0) {
  const axes = [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2];
  for (const ang of axes) {
    const ax = Math.sin(ang), az = Math.cos(ang);
    const proj = (r) => {
      const c = r.x * ax + r.z * az;
      const ex = Math.abs(Math.cos(r.yaw) * ax - Math.sin(r.yaw) * az) * r.hw + Math.abs(Math.sin(r.yaw) * ax + Math.cos(r.yaw) * az) * r.hd;
      return [c - ex - pad, c + ex + pad];
    };
    const [a0, a1] = proj(a), [b0, b1] = proj(b);
    if (a1 < b0 || b1 < a0) return false;
  }
  return true;
}
// world-space corners of a rect (local x right, local z front)
export function rectCorners(r, inset = 0) {
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw), out = [];
  for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
    const x = lx * (r.hw - inset), z = lz * (r.hd - inset);
    out.push([r.x + c * x + s * z, r.z - s * x + c * z]);
  }
  return out;
}
