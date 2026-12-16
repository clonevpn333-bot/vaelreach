// Cars: parked cars are instanced (one InstancedMesh per part per model, streamed around the camera) with static
// box colliders near the player; a car that is entered, hit hard or driven by an AI becomes a Jolt WheeledVehicle
// (JoltPhysics VehicleConstraint) with its own model clone. Undriven active cars far from the player park again.
// Models: 19 Sketchfab CC-BY cars (see assets/credits.json), normalised + decimated by tools/make_lod.mjs.
import * as THREE from 'three';
// like townkit.extract, but car glass stays transparent (tinted windows, no depth write)
function extract(root) {
  root.updateMatrixWorld(true); const parts = [];
  root.traverse(o => {
    if (!o.isMesh) return; const m = o.material;
    if (m.transparent || m.opacity < 0.98) { m.transparent = true; m.depthWrite = false; m.opacity = Math.min(m.opacity, 0.55); m.roughness = Math.min(m.roughness ?? 0.1, 0.1); o.renderOrder = 2; }
    if (m.map) m.map.anisotropy = 4;
    parts.push({ geo: o.geometry, mat: m, local: o.matrixWorld.clone() });
  });
  return parts;
}

// handling classes: torque (Nm), rpm, mass (kg), top speed hint (m/s) for AI
const CLASS = {
  hyper: { torque: 1150, maxRPM: 8200, mass: 1350, top: 58 },
  sport: { torque: 900, maxRPM: 7800, mass: 1400, top: 52 },
  gt: { torque: 780, maxRPM: 7000, mass: 1550, top: 48 },
  classic: { torque: 560, maxRPM: 6200, mass: 1250, top: 40 },
  open: { torque: 980, maxRPM: 9000, mass: 800, top: 62 },
};
export const CARS = {
  '300sl': { cls: 'classic', name: 'Gullwing 300' }, bmw_m3: { cls: 'gt', name: 'Bavaria M3' }, c8: { cls: 'sport', name: 'Stingray C8' },
  db11: { cls: 'gt', name: 'Marten DB11' }, f1: { cls: 'open', name: 'Formula MCL' }, ferzor: { cls: 'hyper', name: 'Ferzor' },
  gallardo: { cls: 'sport', name: 'Gallardo' }, gt2rs: { cls: 'sport', name: '911 GT2 RS' }, gt3: { cls: 'sport', name: '911 GT3' },
  mclaren_spider: { cls: 'hyper', name: 'Spider' }, mp412c: { cls: 'sport', name: 'MP4-12C' }, nsx: { cls: 'gt', name: 'NSX' },
  one1: { cls: 'hyper', name: 'One:1' }, porsche930: { cls: 'classic', name: '930 Turbo' }, porsche930b: { cls: 'classic', name: '930 Turbo S' },
  rs5: { cls: 'gt', name: 'RS5' }, rx7: { cls: 'gt', name: 'RX-7 FC' }, spitfire: { cls: 'classic', name: 'Spitfire' }, w201: { cls: 'classic', name: 'W201' },
};
export const CAR_NAMES = Object.keys(CARS);
const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), s1 = new THREE.Vector3(1, 1, 1);

// soft dust / tyre smoke puffs behind wheels (one Points draw, ring buffer)
class Dust {
  constructor(scene, n = 600) {
    this.n = n; this.i = 0; this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.age = new Float32Array(n).fill(99); this.life = new Float32Array(n).fill(1); this.size = new Float32Array(n); this.col = new Float32Array(n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('aAge', new THREE.BufferAttribute(new Float32Array(n), 1)); g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1)); g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uScale: { value: 600 } },
      vertexShader: `attribute float aAge; attribute float aSize; attribute vec3 aCol; uniform float uScale; varying float vA; varying vec3 vC;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vA = aAge < 1.0 ? (1.0 - aAge) * smoothstep(0.0, 0.08, aAge) : 0.0; vC = aCol;
          gl_PointSize = aAge < 1.0 ? uScale * aSize * (0.5 + aAge * 1.6) / -mv.z : 0.0; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; varying vec3 vC; void main(){ vec2 c = gl_PointCoord - 0.5; float d = 1.0 - smoothstep(0.15, 0.5, length(c)); gl_FragColor = vec4(vC, d * vA * 0.45); }` });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 6; scene.add(this.pts);
  }
  emit(x, y, z, vx, vy, vz, size, life, r, g, b) {
    const i = this.i; this.i = (i + 1) % this.n;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3); this.age[i] = 0; this.life[i] = life; this.size[i] = size; this.col.set([r, g, b], i * 3);
  }
  update(dt, viewportH) {
    const A = this.pts.geometry.attributes.aAge.array;
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= 1) { A[i] = 9; continue; }
      this.age[i] += dt / this.life[i]; const k = i * 3, drag = Math.exp(-dt * 2.2);
      this.vel[k] *= drag; this.vel[k + 1] = this.vel[k + 1] * drag + dt * 0.25; this.vel[k + 2] *= drag;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt; A[i] = this.age[i];
    }
    const G = this.pts.geometry.attributes; G.position.needsUpdate = true; G.aAge.needsUpdate = true; G.aSize.needsUpdate = true; G.aCol.needsUpdate = true;
    this.mat.uniforms.uScale.value = viewportH * 0.9;
  }
}

// Driver seat from the model itself: cast rays down over the left-hand cabin and find the roof (if any).
// Returns the root height for a seated human whose head top is ~1.24 m above its root.
const _ray = new THREE.Raycaster();
function seatOf(root, box) {
  const size = box.getSize(new THREE.Vector3()), cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2, x = cx + size.x * 0.2;
  const cands = [];
  for (let dz = -0.25; dz <= 0.26; dz += 0.05) {
    const z = cz + dz * size.z;
    _ray.set(new THREE.Vector3(x, box.max.y + 1, z), new THREE.Vector3(0, -1, 0));
    // surfaces from the top down; ignore stray geometry far above any real car roof
    const hits = _ray.intersectObject(root, true).map(h => h.point.y - box.min.y).filter(y => y < 1.6);
    // roof: the highest surface between 0.85 and 1.6 m with at least 35 cm of cabin under it
    for (let i = 0; i < hits.length - 1; i++) if (hits[i] > 0.85 && hits[i] - hits[i + 1] > 0.35) { cands.push({ roof: hits[i], dz: z - cz }); break; }
  }
  if (!cands.length) return { y: Math.max(-0.4, Math.min(0.28, size.y - 0.12 - 1.24)), z: -0.15, roof: null };
  // seat under the cabin centre; head clearance from the lowest roof point within 30 cm of it
  const c = cands.reduce((a, b) => Math.abs(b.dz) < Math.abs(a.dz) ? b : a);
  const roof = Math.min(...cands.filter(k => Math.abs(k.dz - c.dz) < 0.3).map(k => k.roof));
  return { y: Math.max(-0.4, Math.min(0.28, roof - 0.07 - 1.24)), z: c.dz, roof: +roof.toFixed(2) };
}

export class Vehicles {
  static async load(loader, scene, world, physics, preset) {
    const V = new Vehicles(scene, world, physics, preset);
    const gl = await Promise.all(CAR_NAMES.map(n => loader.loadAsync(`models/cars/lod/${n}.glb`)));
    CAR_NAMES.forEach((n, i) => {
      const root = gl[i].scene; root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root, true), size = box.getSize(new THREE.Vector3()); // precise: quantized meshes give loose boxes otherwise
      root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; const m = o.material; if (m && !m.transparent) m.envMapIntensity = 1.0; } });
      const parts = extract(root);
      const meshes = parts.map(P => { const im = new THREE.InstancedMesh(P.geo, P.mat, V.cap); im.count = 0; im.frustumCulled = false; im.castShadow = preset.shadows; im.receiveShadow = true; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); V.group.add(im); return im; });
      V.models[n] = { root, parts, meshes, size, min: box.min.clone(), n: 0, ...CARS[n], spec: CLASS[CARS[n].cls], seat: seatOf(root, box) };
    });
    scene.add(V.group); V.dust = new Dust(scene, preset.name === 'low' ? 250 : 700);
    return V;
  }
  constructor(scene, world, physics, preset) {
    this.scene = scene; this.world = world; this.physics = physics; this.preset = preset;
    this.group = new THREE.Group(); this.models = {}; this.cap = preset.name === 'low' ? 24 : 60;
    this.parked = []; this.active = []; this._last = new THREE.Vector3(1e9, 0, 0); this._t = 0;
    this.radius = preset.name === 'low' ? 140 : 260; this.onRunOver = null;
  }
  // ---- parked cars
  park(model, x, z, yaw, owner = 'town') {
    const y = this.world.sample(x, z);
    const p = { model, x, y, z, yaw, owner, body: null, id: this.parked.length + this.active.length + Math.random() };
    this.parked.push(p); this._last.set(1e9, 0, 0); return p;
  }
  _instances(cam) {
    for (const M of Object.values(this.models)) M.n = 0;
    const R2 = this.radius * this.radius;
    for (const p of this.parked) {
      const dx = p.x - cam.x, dz = p.z - cam.z; if (dx * dx + dz * dz > R2) continue;
      const M = this.models[p.model]; if (M.n >= this.cap) continue;
      m1.compose(v1.set(p.x, p.y + (p.tilt || 0), p.z), q1.setFromAxisAngle(UP, p.yaw), s1);
      for (let j = 0; j < M.parts.length; j++) M.meshes[j].setMatrixAt(M.n, m2.multiplyMatrices(m1, M.parts[j].local));
      M.n++;
    }
    for (const M of Object.values(this.models)) for (const im of M.meshes) { im.count = M.n; im.instanceMatrix.needsUpdate = true; }
  }
  _colliders(pp) {
    for (const p of this.parked) {
      const near = Math.hypot(p.x - pp.x, p.z - pp.z) < 70;
      if (near && !p.body) { const S = this.models[p.model].size; p.body = this.physics.addBox(p.x, p.y + S.y * 0.4, p.z, S.x * 0.47, S.y * 0.4, S.z * 0.48, p.yaw); }
      else if (!near && p.body) { this.physics.removeBody(p.body); p.body = null; }
    }
  }
  nearestParked(pos, r = 3.2) {
    let best = null, bd = r;
    for (const p of this.parked) { const d = Math.hypot(p.x - pos.x, p.z - pos.z); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  nearestActive(pos, r = 3.4) {
    let best = null, bd = r;
    for (const c of this.active) { if (c.driver) continue; const d = Math.hypot(c.pos.x - pos.x, c.pos.z - pos.z); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  // ---- active (simulated) cars
  activate(p) {
    const i = this.parked.indexOf(p); if (i >= 0) this.parked.splice(i, 1);
    if (p.body) { this.physics.removeBody(p.body); p.body = null; }
    this._last.set(1e9, 0, 0);
    return this.spawn(p.model, new THREE.Vector3(p.x, p.y, p.z), p.yaw, { owner: p.owner });
  }
  spawn(model, pos, yaw, extra = {}) {
    const M = this.models[model], S = M.size, sp = M.spec;
    const hw = S.x * 0.45, hl = S.z * 0.46, hh = Math.min(0.42, S.y * 0.25);
    const wheelR = model === 'f1' ? 0.36 : 0.33;
    // body box sits above the wheels: box centre at ground + wheelR + suspension rest + hh
    const car = this.physics.createCar(new THREE.Vector3(pos.x, pos.y + 0.95, pos.z), yaw, {
      hw, hl, hh, mass: sp.mass, torque: sp.torque, maxRPM: sp.maxRPM, wheelR, wheelW: 0.26,
      wheelX: hw - 0.12, wheelF: hl - 0.75, wheelR2: -hl + 0.8, wheelY: -hh + 0.05, suspMin: 0.12, suspMax: 0.36, spring: 2.2, steer: 0.5,
    });
    const obj = M.root.clone(true); this.scene.add(obj);
    // model origin is at its ground plane; body centre is hh + wheel clearance above it
    const c = { model, M, car, obj, pos: new THREE.Vector3().copy(pos), quat: new THREE.Quaternion(), yaw, driver: null, ctl: { f: 0, s: 0, b: 0, h: 0 },
      fwd: new THREE.Vector3(0, 0, 1), speed: 0, fspeed: 0, hp: 100, owner: extra.owner || 'none', drop: hh + 0.17, ...extra };
    this.active.push(c);
    return c;
  }
  despawn(c) {
    const i = this.active.indexOf(c); if (i >= 0) this.active.splice(i, 1);
    c.car.destroy(); this.scene.remove(c.obj);
  }
  _repark(c) {
    // upright and slow: back to a cheap instanced parked car
    this.despawn(c);
    const e = new THREE.Euler().setFromQuaternion(c.quat, 'YXZ');
    const p = this.park(c.model, c.pos.x, c.pos.z, e.y, c.owner); return p;
  }
  points() { return this.active.map(c => c.pos); }
  _puffs(c, dt) {
    if (c.speed < 4 || !this.dust) return;
    const w = this.world, road = w.maskAt(c.pos.x, c.pos.z, 0) > 0.3, side = Math.abs(c.fspeed) < c.speed * 0.92;
    const rate = (road ? 0 : Math.min(1, c.speed / 25)) + (side || c.ctl.h ? 0.8 : 0) + (c.ctl.f > 0.5 && c.speed < 9 ? 0.4 : 0);
    c._dustAcc = (c._dustAcc || 0) + rate * dt * 40;
    const S = c.M.size, rx = -c.fwd.z, rz = c.fwd.x;
    while (c._dustAcc > 1) {
      c._dustAcc -= 1;
      const sgn = Math.random() < 0.5 ? -1 : 1, bx = c.pos.x - c.fwd.x * S.z * 0.38 + rx * sgn * S.x * 0.42, bz = c.pos.z - c.fwd.z * S.z * 0.38 + rz * sgn * S.x * 0.42;
      const smoke = road; const t = smoke ? [0.82, 0.82, 0.84] : [0.62, 0.55, 0.43];
      this.dust.emit(bx, w.sample(bx, bz) + 0.2, bz, -c.fwd.x * c.speed * 0.15 + (Math.random() - 0.5) * 1.5, 0.4 + Math.random() * 0.6, -c.fwd.z * c.speed * 0.15 + (Math.random() - 0.5) * 1.5,
        0.9 + Math.random() * 0.9, 1.2 + Math.random() * 1.2, t[0], t[1], t[2]);
    }
  }
  update(dt, playerPos, viewportH = 720) {
    this._t -= dt; this.dust?.update(dt, viewportH);
    if (this._t <= 0 || this._last.distanceToSquared(playerPos) > 64) { this._t = 0.5; this._last.copy(playerPos); this._instances(playerPos); this._colliders(playerPos); }
    for (const c of [...this.active]) {
      const C = c.car;
      if (c.driver) C.drive(c.ctl.f, c.ctl.s, c.ctl.b, c.ctl.h); else C.drive(0, 0, 0.3, 1);
      C.transform(c.obj); c.quat.copy(c.obj.quaternion);
      c.fwd.set(0, 0, 1).applyQuaternion(c.quat);
      c.obj.position.addScaledVector(v1.set(0, 1, 0).applyQuaternion(c.quat), -c.drop);
      c.pos.copy(c.obj.position);
      C.velocity(v1); c.speed = v1.length(); c.fspeed = v1.dot(c.fwd);
      c.yaw = Math.atan2(c.fwd.x, c.fwd.z);
      // fell through / far under the terrain: put it back on top
      const gy = this.world.sample(c.pos.x, c.pos.z);
      if (c.pos.y < gy - 3) C.reset(new THREE.Vector3(c.pos.x, gy + 1.2, c.pos.z), c.yaw);
      // dust off-road / tyre smoke when sliding or launching
      this._puffs(c, dt);
      // run-over: pedestrians in front of a fast car
      if (c.speed > 4 && this.onRunOver) this.onRunOver(c);
      if (!c.driver && !c.keep && c.speed < 0.5 && c.pos.distanceTo(playerPos) > 160) this._repark(c);
    }
  }
  // upright a flipped car (player request)
  flip(c) { const p = c.pos; c.car.reset(new THREE.Vector3(p.x, this.world.sample(p.x, p.z) + 1.4, p.z), c.yaw); }
}

// Pure-pursuit driver for AI cars along a polyline path (array of [x,z]); loop or point-to-point.
export class AIDriver {
  constructor(car, path, { loop = false, skill = 1, lane = 0 } = {}) {
    this.c = car; this.path = path; this.loop = loop; this.skill = skill; this.lane = lane; this.i = 0; this.stuck = 0; this.progress = 0;
  }
  _nearest() {
    const P = this.path, n = P.length, p = this.c.pos;
    let best = this.i, bd = 1e18;
    for (let k = -4; k < 30; k++) { let j = this.i + k; if (this.loop) j = (j + n) % n; else if (j < 0 || j >= n) continue; const d = (P[j][0] - p.x) ** 2 + (P[j][1] - p.z) ** 2; if (d < bd) { bd = d; best = j; } }
    this.i = best; return Math.sqrt(bd);
  }
  update(dt) {
    const c = this.c, P = this.path, n = P.length; if (!n) return;
    const off = this._nearest();
    const look = Math.max(10, c.speed * 0.9 + 6);
    // walk the path `look` metres ahead
    let j = this.i, acc = 0;
    while (acc < look) { const k = this.loop ? (j + 1) % n : Math.min(n - 1, j + 1); if (k === j) break; acc += Math.hypot(P[k][0] - P[j][0], P[k][1] - P[j][1]); j = k; }
    const tx = P[j][0], tz = P[j][1];
    // lane offset (perpendicular)
    const k2 = this.loop ? (j + 1) % n : Math.min(n - 1, j + 1), dxp = P[k2][0] - tx, dzp = P[k2][1] - tz, dl = Math.hypot(dxp, dzp) || 1;
    const gx = tx + (-dzp / dl) * this.lane, gz = tz + (dxp / dl) * this.lane;
    const to = v1.set(gx - c.pos.x, 0, gz - c.pos.z), dist = to.length(); to.divideScalar(dist || 1);
    const right = v2.set(-c.fwd.z, 0, c.fwd.x);
    const lat = to.dot(right), ahead = to.dot(v1.set(c.fwd.x, 0, c.fwd.z).normalize());
    const ang = Math.atan2(lat, ahead);
    // curvature ahead -> target speed
    let turn = 0; { let a = this.i; for (let s = 0; s < 6; s++) { const b = this.loop ? (a + 4) % n : Math.min(n - 1, a + 4), d = this.loop ? (b + 4) % n : Math.min(n - 1, b + 4);
      const h1 = Math.atan2(P[b][1] - P[a][1], P[b][0] - P[a][0]), h2 = Math.atan2(P[d][1] - P[b][1], P[d][0] - P[b][0]); turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)))); a = b; } }
    const top = c.M.spec.top * (0.78 + 0.2 * this.skill);
    const want = THREE.MathUtils.clamp(top * (1 - turn * 0.9), 11, top);
    let f = c.fspeed < want ? 1 : 0, b = c.fspeed > want + 3 ? 0.7 : 0;
    const s = THREE.MathUtils.clamp(ang * 2.2, -1, 1);
    // unstick: reverse briefly when not moving
    if (c.speed < 1 && Math.abs(f) > 0) this.stuck += dt; else this.stuck = Math.max(0, this.stuck - dt);
    if (this.stuck > 2.5) { f = -1; b = 0; if (this.stuck > 4) this.stuck = 0; }
    if (Math.abs(ahead) < 0.2 && ahead < 0) f = 0.6;
    c.ctl.f = f; c.ctl.s = this.stuck > 2.5 ? -s : s; c.ctl.b = b; c.ctl.h = 0;
    this.progress = this.i;
    return off;
  }
}
