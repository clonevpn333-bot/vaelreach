// Ambient traffic on every road and highway, built to be cheap:
//  - cars are kinematic points on lane polylines (no physics), car-following by IDM, curve speed limits;
//  - drawn as InstancedMeshes (one draw per car part per model, shared with nothing else);
//  - only cars near the player get a kinematic Jolt box, so you can collide with them;
//  - a hard hit turns a traffic car into a real physics car (a wreck); E next to a slow one carjacks it;
//  - the pool is recycled around the player, respawning out of sight; far cars update at a lower rate.
import * as THREE from 'three';

const MODELS = ['w201', 'bmw_m3', 'rs5', 'porsche930', '300sl', 'db11', 'gt3', 'mp412c', 'porsche930b', 'nsx'];
const UP = new THREE.Vector3(0, 1, 0), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e1 = new THREE.Euler(0, 0, 0, 'YXZ'), v1 = new THREE.Vector3(), S1 = new THREE.Vector3(1, 1, 1);
const IDM = { a: 2.2, b: 4.0, s0: 2.5, T: 1.1 };

export class Traffic {
  constructor({ scene, world, physics, vehicles, preset }) {
    Object.assign(this, { scene, world, physics, vehicles });
    const low = preset.name === 'low';
    this.N = low ? 26 : 64; this.R = low ? 330 : 440; this.physR = 45;
    this.lanes = []; this.cars = []; this.frame = 0; this.carjackable = null;
    this._lanes();
    // instanced parts per traffic model
    this.models = {}; const cap = Math.ceil(this.N / MODELS.length) + 2;
    for (const n of MODELS) {
      const M = vehicles.models[n]; if (!M) continue;
      const meshes = M.parts.map(P => { const im = new THREE.InstancedMesh(P.geo, P.mat, cap); im.count = 0; im.frustumCulled = false; im.castShadow = !!preset.shadows; im.receiveShadow = true; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.renderOrder = P.mat.transparent ? 2 : 0; scene.add(im); return im; });
      this.models[n] = { M, meshes, cap, n: 0 };
    }
    const names = Object.keys(this.models);
    for (let i = 0; i < this.N; i++) this.cars.push({ model: names[i % names.length], lane: null, s: 0, v: 0, v0: 0, alive: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, body: null, blend: 0, bx: 0, bz: 0, by: 0, wait: 0, i: 0, horn: 0 });
  }
  // ---- lanes: drive on the right; highways two lanes each way
  _lanes() {
    const w = this.world;
    for (const rd of w.roads) {
      const P = rd.pts, H = rd.heights, n = P.length; if (n < 4) continue;
      const hw = rd.type === 'highway', offs = hw ? [1.8, 5.4] : [rd.halfW >= 3 ? 1.6 : 1.15];
      const vmax = hw ? 30 : rd.type === 'street' ? 11 : rd.halfW >= 3 ? 18 : 13;
      for (const dir of [1, -1]) for (const off of offs) {
        const idx = dir > 0 ? [...Array(n).keys()] : [...Array(n).keys()].reverse();
        const X = new Float32Array(n), Z = new Float32Array(n), Y = new Float32Array(n), S = new Float32Array(n), V = new Float32Array(n);
        for (let k = 0; k < n; k++) {
          const i = idx[k], a = P[idx[Math.max(0, k - 1)]], b = P[idx[Math.min(n - 1, k + 1)]];
          let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
          X[k] = P[i][0] - tz * off; Z[k] = P[i][1] + tx * off; Y[k] = H[i];   // right of travel = (-tz, tx)
          S[k] = k ? S[k - 1] + Math.hypot(X[k] - X[k - 1], Z[k] - Z[k - 1]) : 0;
        }
        // curve speed limit from heading change over ~12 m, and slow inside towns
        for (let k = 0; k < n; k++) {
          const a = Math.max(0, k - 3), b = Math.min(n - 1, k + 3);
          const h1 = Math.atan2(X[Math.min(n - 1, a + 1)] - X[a], Z[Math.min(n - 1, a + 1)] - Z[a]), h2 = Math.atan2(X[b] - X[Math.max(0, b - 1)], Z[b] - Z[Math.max(0, b - 1)]);
          let dh = Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))); const len = Math.max(1, S[b] - S[a]);
          const R = dh > 1e-3 ? len / dh : 1e9;
          let v = Math.min(vmax, Math.sqrt(3.5 * R));
          for (const t of w.towns) if (Math.hypot(X[k] - t.x, Z[k] - t.z) < t.r) v = Math.min(v, 9);
          V[k] = Math.max(5, v);
        }
        // slow down ahead of tight spots: backward pass with comfortable braking
        for (let k = n - 2; k >= 0; k--) V[k] = Math.min(V[k], Math.sqrt(V[k + 1] * V[k + 1] + 2 * 2.5 * (S[k + 1] - S[k])));
        this.lanes.push({ X, Z, Y, S, V, n, len: S[n - 1], road: rd, hw, start: P[idx[0]], end: P[idx[n - 1]], next: [], cars: [] });
      }
    }
    // connections: lanes that start where this one ends (other roads from the same town, the next road section)
    for (const L of this.lanes) {
      L.next = this.lanes.filter(M => M !== L && Math.hypot(M.start[0] - L.end[0], M.start[1] - L.end[1]) < 10 && !(M.road === L.road));
      if (!L.next.length) L.next = this.lanes.filter(M => M.road === L.road && M !== L && Math.hypot(M.start[0] - L.end[0], M.start[1] - L.end[1]) < 10); // U-turn
    }
  }
  _at(L, s, c) { // position on lane at arc length s (index cached on the car)
    let i = Math.min(c.i, L.n - 2); while (i > 0 && L.S[i] > s) i--; while (i < L.n - 2 && L.S[i + 1] < s) i++; c.i = i;
    const t = Math.min(1, Math.max(0, (s - L.S[i]) / Math.max(1e-3, L.S[i + 1] - L.S[i])));
    c.x = L.X[i] + (L.X[i + 1] - L.X[i]) * t; c.z = L.Z[i] + (L.Z[i + 1] - L.Z[i]) * t; c.y = L.Y[i] + (L.Y[i + 1] - L.Y[i]) * t;
    const dx = L.X[i + 1] - L.X[i], dz = L.Z[i + 1] - L.Z[i];
    c.yaw = Math.atan2(dx, dz); c.pitch = -Math.atan2(L.Y[i + 1] - L.Y[i], Math.hypot(dx, dz) || 1);
    return L.V[i] + (L.V[i + 1] - L.V[i]) * t;
  }
  _spawn(c, pp, camFwd, initial) {
    for (let tries = 0; tries < 24; tries++) {
      const L = this.lanes[(Math.random() * this.lanes.length) | 0], s = Math.random() * L.len;
      const k = Math.min(L.n - 1, Math.floor(s / Math.max(1, L.len) * (L.n - 1)));
      const dx = L.X[k] - pp.x, dz = L.Z[k] - pp.z, d = Math.hypot(dx, dz);
      if (d > this.R * 0.92 || d < (initial ? 30 : this.R * 0.45)) continue;
      if (!initial && camFwd && (dx * camFwd.x + dz * camFwd.z) / d > 0.2 && d < this.R * 0.8) continue; // not in front of the camera
      if (L.cars.some(o => Math.abs(o.s - s) < 30)) continue;
      c.lane = L; c.s = s; c.i = k; c.alive = true; c.blend = 0; c.wait = 0;
      c.v0 = 0.85 + Math.random() * 0.25; c.v = this._at(L, s, c) * c.v0 * 0.8; L.cars.push(c);
      return true;
    }
    return false;
  }
  _remove(c) { if (c.lane) { const a = c.lane.cars, i = a.indexOf(c); if (i >= 0) a.splice(i, 1); } c.lane = null; c.alive = false; if (c.body) { this.physics.removeBody(c.body); c.body = null; } }
  // ---- per frame. ctx: { playerPos, playerCar, camera }
  update(dt, ctx) {
    const pp = ctx.playerPos, car = ctx.playerCar, F = this.frame++;
    const camFwd = ctx.camera ? ctx.camera.getWorldDirection(v1).setY(0).normalize() : null;
    // keep the pool full around the player
    let spawned = 0;
    for (const c of this.cars) if (!c.alive && spawned < (F < 3 ? this.N : 2)) { if (this._spawn(c, pp, camFwd, F < 3)) spawned++; }
    // order cars per lane once per frame (few per lane)
    for (const L of this.lanes) if (L.cars.length > 1) L.cars.sort((a, b) => a.s - b.s);
    const obstacles = [];
    obstacles.push({ x: pp.x, z: pp.z, v: car ? car.fspeed : 0, me: true });
    for (const a of this.vehicles.active) if (a !== car) obstacles.push({ x: a.pos.x, z: a.pos.z, v: a.fspeed });
    this.carjackable = null; let cjd = 3.8;
    for (const m of Object.values(this.models)) m.n = 0;
    for (const c of this.cars) {
      if (!c.alive) continue;
      const L = c.lane, dP = Math.hypot(c.x - pp.x, c.z - pp.z);
      if (dP > this.R) { this._remove(c); continue; }
      const far = dP > 250, step = far ? 3 : 1;
      if (far && (F + (c.s | 0)) % step) { this._draw(c); continue; }
      const h = dt * step;
      // leader on this lane
      const idx = L.cars.indexOf(c), lead = L.cars[idx + 1];
      let gap = lead ? lead.s - c.s - 4.6 : 1e9, dv = lead ? c.v - lead.v : 0;
      // obstacles in the lane ahead (the player, other driven cars)
      if (dP < 70) {
        const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
        for (const o of obstacles) {
          const rx = o.x - c.x, rz = o.z - c.z, ahead = rx * fx + rz * fz, lat = Math.abs(rx * fz - rz * fx);
          if (ahead > 0 && ahead < 40 && lat < 2.3) { const g = ahead - 3.2; if (g < gap) { gap = g; dv = c.v - Math.max(0, o.v || 0); } if (o.me && c.v < 0.5) c.horn += h; }
        }
      }
      const v0 = this._at(L, c.s, c) * c.v0;
      const sStar = IDM.s0 + Math.max(0, c.v * IDM.T + c.v * dv / (2 * Math.sqrt(IDM.a * IDM.b)));
      let acc = IDM.a * (1 - Math.pow(c.v / Math.max(1, v0), 4) - (gap < 1e8 ? (sStar / Math.max(0.3, gap)) ** 2 : 0));
      acc = Math.max(-9, acc);
      c.v = Math.max(0, c.v + acc * h); c.s += c.v * h;
      if (c.horn > 1.6) { c.horn = -4; ctx.horn?.(c); }
      // lane end: continue on a connected lane, blending the jump at the junction
      if (c.s >= L.len - 0.5) {
        const nx = L.next.length ? L.next[(Math.random() * L.next.length) | 0] : null;
        if (!nx || nx.cars.some(o => o.s < 8)) { c.s = L.len - 0.5; c.v = 0; }
        else { c.bx = c.x; c.bz = c.z; c.by = c.y; c.blend = 1; const a = L.cars, i = a.indexOf(c); a.splice(i, 1); c.lane = nx; c.s = 0; c.i = 0; nx.cars.unshift(c); }
      }
      this._at(c.lane, c.s, c);
      if (c.blend > 0) { c.blend = Math.max(0, c.blend - h / 1.2); const k = c.blend * c.blend; c.x += (c.bx - c.x) * k; c.z += (c.bz - c.z) * k; c.y += (c.by - c.y) * k; }
      // collider near the player
      if (dP < this.physR && !c.body) c.body = this.physics.addKinematicBox(c.x, c.y + 0.7, c.z, 0.9, 0.55, 2.2, c.yaw);
      else if (dP > this.physR + 10 && c.body) { this.physics.removeBody(c.body); c.body = null; }
      if (c.body) { q1.setFromEuler(e1.set(c.pitch, c.yaw, 0)); this.physics.moveKinematic(c.body, c.x, c.y + 0.7, c.z, q1, dt); }
      // a hard hit from the player's car wrecks it into a physics car
      if (car && dP < 4.2 && Math.abs(car.speed - c.v) > 7) { this._wreck(c, car); continue; }
      if (!car && dP < cjd && c.v < 3) { cjd = dP; this.carjackable = c; }
      this._draw(c);
    }
    for (const m of Object.values(this.models)) for (const im of m.meshes) { im.count = m.n; im.instanceMatrix.needsUpdate = true; }
  }
  _draw(c) {
    const m = this.models[c.model]; if (m.n >= m.cap) return;
    q1.setFromEuler(e1.set(c.pitch, c.yaw, 0));
    m1.compose(v1.set(c.x, c.y, c.z), q1, S1);
    for (let j = 0; j < m.meshes.length; j++) m.meshes[j].setMatrixAt(m.n, m2.multiplyMatrices(m1, m.M.parts[j].local));
    m.n++;
  }
  // traffic car -> real physics car (keeps its speed), freeing the slot
  toPhysics(c, extra = {}) {
    const pos = new THREE.Vector3(c.x, c.y, c.z), yaw = c.yaw, v = c.v, model = c.model;
    this._remove(c);
    const a = this.vehicles.spawn(model, pos, yaw, { owner: 'traffic', ...extra });
    a.car.setVelocity?.({ x: Math.sin(yaw) * v, y: 0, z: Math.cos(yaw) * v });
    return a;
  }
  _wreck(c, car) { const a = this.toPhysics(c); this.onWreck?.(a, car); }
  points() { return []; }
  dots() { return this.cars.filter(c => c.alive).map(c => ({ x: c.x, z: c.z })); }
}
