// Ambient traffic on every road and highway, built to be cheap:
//  - cars are kinematic points on lane polylines (no physics), car-following by IDM, curve speed limits;
//  - drawn as InstancedMeshes (one draw per car part per model, shared with nothing else);
//  - only cars near the player get a kinematic Jolt box, so you can collide with them;
//  - a hard hit turns a traffic car into a real physics car (a wreck); E next to a slow one carjacks it;
//  - the pool is recycled around the player, respawning out of sight; far cars update at a lower rate.
import * as THREE from 'three';
import { CITY } from '../world/layout.js';

const MODELS = ['w201', 'bmw_m3', 'rs5', 'porsche930', '300sl', 'db11', 'gt3', 'mp412c', 'porsche930b', 'nsx'];
const UP = new THREE.Vector3(0, 1, 0), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e1 = new THREE.Euler(0, 0, 0, 'YXZ'), v1 = new THREE.Vector3(), S1 = new THREE.Vector3(1, 1, 1);
const IDM = { a: 2.2, b: 4.0, s0: 2.5, T: 1.1 };

export class Traffic {
  constructor({ scene, world, physics, vehicles, preset }) {
    Object.assign(this, { scene, world, physics, vehicles });
    const low = preset.name === 'low';
    this.N = preset.traffic || (low ? 26 : 64); this.R = preset.trafficRange || (low ? 330 : 440); this.physR = 45;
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
      const hw = rd.type === 'highway', city = rd.type === 'city';
      const offs = hw || (city && rd.halfW > 6) ? [1.8, 5.4] : city ? [2.2] : [rd.halfW >= 3 ? 1.6 : 1.15];
      const vmax = hw ? 30 : city ? 13 : rd.type === 'street' ? 11 : rd.halfW >= 3 ? 18 : 13;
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
          if (!city) for (const t of w.towns) if (Math.hypot(X[k] - t.x, Z[k] - t.z) < t.r) v = Math.min(v, t.city ? 13 : 9);
          V[k] = Math.max(5, v);
        }
        // slow down ahead of tight spots: backward pass with comfortable braking
        for (let k = n - 2; k >= 0; k--) V[k] = Math.min(V[k], Math.sqrt(V[k + 1] * V[k + 1] + 2 * 2.5 * (S[k + 1] - S[k])));
        this.lanes.push({ X, Z, Y, S, V, n, len: S[n - 1], road: rd, hw, off, start: P[idx[0]], end: P[idx[n - 1]], next: [], cars: [] });
      }
    }
    // connections: lanes that start where this one ends (other roads from the same town, the next road section)
    for (const L of this.lanes) {
      L.next = this.lanes.filter(M => M !== L && Math.hypot(M.start[0] - L.end[0], M.start[1] - L.end[1]) < 10 && !(M.road === L.road));
      if (!L.next.length) L.next = this.lanes.filter(M => M.road === L.road && M !== L && Math.hypot(M.start[0] - L.end[0], M.start[1] - L.end[1]) < 10); // U-turn
    }
    if (w.city) this._city();
  }
  // ---- Ironhaven junctions: lanes are cut back to the stop lines, joined by turn/straight connector lanes through the box,
  // and every junction with three or more arms runs a signal cycle (green / amber / all-red per axis).
  _city() {
    const C = CITY, N = C.n, mid = N / 2, B = C.block, hwOf = (k) => k === mid ? C.avenue : C.street, y = this.world.city.y + 0.05;
    const node = (x, z) => { const i = Math.round((x - (C.x - C.half)) / B), j = Math.round((z - (C.z - C.half)) / B); if (i < 0 || i > N || j < 0 || j > N) return null;
      const nx = C.x - C.half + i * B, nz = C.z - C.half + j * B; return Math.hypot(x - nx, z - nz) < 3 ? { i, j, x: nx, z: nz, key: `${i},${j}` } : null; };
    const dirAt = (L, end) => { const a = end ? L.n - 2 : 0, b = a + 1; const dx = L.X[b] - L.X[a], dz = L.Z[b] - L.Z[a], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
    this.nodes = new Map();
    const getN = (nd) => { let o = this.nodes.get(nd.key); if (!o) { o = { ...nd, inc: [], out: [], deg: 0, off: ((nd.i + nd.j) % 4) * 7 }; this.nodes.set(nd.key, o); } return o; };
    for (const L of this.lanes) {
      const ne = node(L.X[L.n - 1], L.Z[L.n - 1]) || node(L.end[0], L.end[1]), ns = node(L.X[0], L.Z[0]) || node(L.start[0], L.start[1]);
      if (ne) { const d = dirAt(L, true); getN(ne).inc.push({ L, d }); }
      if (ns) { const d = dirAt(L, false); getN(ns).out.push({ L, d }); }
    }
    // trim every incident lane to the stop line: hw of the crossing street + 4.5 m (kerb, crosswalk)
    const trims = new Map();
    for (const nd of this.nodes.values()) {
      for (const e of nd.inc) { const perp = Math.abs(e.d[0]) > Math.abs(e.d[1]) ? hwOf(nd.i) : hwOf(nd.j); const t = trims.get(e.L) || [0, 0]; t[1] = perp + 4.6; trims.set(e.L, t); }
      for (const e of nd.out) { const perp = Math.abs(e.d[0]) > Math.abs(e.d[1]) ? hwOf(nd.i) : hwOf(nd.j); const t = trims.get(e.L) || [0, 0]; t[0] = perp + 4.6; trims.set(e.L, t); }
    }
    for (const [L, [a, b]] of trims) this._trim(L, a, b);
    // connectors
    for (const nd of this.nodes.values()) {
      const arms = new Set([...nd.inc.map(e => e.L.road), ...nd.out.map(e => e.L.road)]); nd.deg = arms.size;
      nd.signal = nd.deg >= 3;
      for (const e of nd.inc) {
        const L = e.L, d0 = dirAt(L, true), multi = L.road.halfW > 6 || L.hw, inner = (L.off || 0) < 3;
        L.next = []; L.sig = nd.signal ? { node: nd, axis: Math.abs(d0[0]) > Math.abs(d0[1]) ? 'EW' : 'NS' } : null;
        for (const o of nd.out) {
          const M = o.L; if (M.road === L.road) continue;
          const d1 = dirAt(M, false), dot = d0[0] * d1[0] + d0[1] * d1[1], cr = d0[0] * d1[1] - d0[1] * d1[0];
          const turn = dot > 0.7 ? 'S' : cr > 0 ? 'R' : 'L';
          if (dot < -0.7) continue;
          const mMulti = M.road.halfW > 6 || M.hw, mInner = (M.off || 0) < 3;
          if (multi) { if (turn === 'R' && inner) continue; if (turn === 'L' && !inner) continue; }
          if (mMulti) { if (turn === 'R' && mInner) continue; if (turn === 'L' && !mInner) continue; if (turn === 'S' && multi && mInner !== inner) continue; }
          L.next.push(this._connector(L, M, d0, d1, y, turn));
        }
        if (!L.next.length) for (const o of nd.out) if (o.L.road !== L.road) { L.next.push(this._connector(L, o.L, d0, dirAt(o.L, false), y, 'S')); break; }
      }
    }
    this.signalTime = 0;
  }
  _trim(L, a, b) {
    const s0 = Math.min(a, L.len * 0.4), s1 = Math.max(s0 + 4, L.len - Math.min(b, L.len * 0.4));
    const X = [], Z = [], Y = [], V = [];
    const at = (s) => { let i = 0; while (i < L.n - 2 && L.S[i + 1] < s) i++; const t = Math.min(1, Math.max(0, (s - L.S[i]) / Math.max(1e-3, L.S[i + 1] - L.S[i])));
      return [L.X[i] + (L.X[i + 1] - L.X[i]) * t, L.Z[i] + (L.Z[i + 1] - L.Z[i]) * t, L.Y[i] + (L.Y[i + 1] - L.Y[i]) * t, L.V[i]]; };
    const push = (p) => { X.push(p[0]); Z.push(p[1]); Y.push(p[2]); V.push(p[3]); };
    push(at(s0)); for (let i = 0; i < L.n; i++) if (L.S[i] > s0 + 0.5 && L.S[i] < s1 - 0.5) push([L.X[i], L.Z[i], L.Y[i], L.V[i]]); push(at(s1));
    const n = X.length, S = new Float32Array(n); for (let i = 1; i < n; i++) S[i] = S[i - 1] + Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]);
    Object.assign(L, { X: Float32Array.from(X), Z: Float32Array.from(Z), Y: Float32Array.from(Y), V: Float32Array.from(V), S, n, len: S[n - 1] });
    L.V[n - 1] = Math.min(L.V[n - 1], 9);
  }
  _connector(L, M, d0, d1, y, turn) {
    const p0 = [L.X[L.n - 1], L.Z[L.n - 1]], p1 = [M.X[0], M.Z[0]], dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), k = dist * 0.4;
    const c0 = [p0[0] + d0[0] * k, p0[1] + d0[1] * k], c1 = [p1[0] - d1[0] * k, p1[1] - d1[1] * k], n = 12;
    const X = new Float32Array(n), Z = new Float32Array(n), Y = new Float32Array(n), S = new Float32Array(n), V = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = i / (n - 1), u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      X[i] = a * p0[0] + b * c0[0] + c * c1[0] + d * p1[0]; Z[i] = a * p0[1] + b * c0[1] + c * c1[1] + d * p1[1]; Y[i] = L.Y[L.n - 1] + (M.Y[0] - L.Y[L.n - 1]) * t;
      if (i) S[i] = S[i - 1] + Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]); V[i] = turn === 'S' ? 11 : turn === 'R' ? 5.5 : 7; }
    return { X, Z, Y, S, V, n, len: S[n - 1], road: null, conn: true, turn, next: [M], cars: [], start: p0, end: p1 };
  }
  // signal phase per junction: NS green 12 s, amber 3, all-red 1.5, then EW the same (33 s cycle, offset per junction)
  signal(nd, axis) {
    if (!nd || !nd.signal) return 'G';
    const T = 33, t = ((this.signalTime || 0) + nd.off) % T, p = axis === 'NS' ? t : (t + T / 2) % T;
    return p < 12 ? 'G' : p < 15 ? 'A' : 'R';
  }
  signalState(key, axis) { return this.signal(this.nodes?.get(key), axis); }
  _at(L, s, c) { // position on lane at arc length s (index cached on the car)
    let i = Math.min(c.i, L.n - 2); while (i > 0 && L.S[i] > s) i--; while (i < L.n - 2 && L.S[i + 1] < s) i++; c.i = i;
    const t = Math.min(1, Math.max(0, (s - L.S[i]) / Math.max(1e-3, L.S[i + 1] - L.S[i])));
    c.x = L.X[i] + (L.X[i + 1] - L.X[i]) * t; c.z = L.Z[i] + (L.Z[i + 1] - L.Z[i]) * t; c.y = L.Y[i] + (L.Y[i + 1] - L.Y[i]) * t;
    const dx = L.X[i + 1] - L.X[i], dz = L.Z[i + 1] - L.Z[i];
    c.yaw = Math.atan2(dx, dz); c.pitch = -Math.atan2(L.Y[i + 1] - L.Y[i], Math.hypot(dx, dz) || 1);
    return L.V[i] + (L.V[i + 1] - L.V[i]) * t;
  }
  _spawn(c, pp, camFwd, initial) {
    // in Ironhaven the streets fill densely around the player: city lanes only, closer spawn ring, tighter gaps
    const W = this.world.city, inCity = W && Math.max(Math.abs(pp.x - W.x), Math.abs(pp.z - W.z)) < W.half + 40;
    if (inCity && !this.cityLanes) this.cityLanes = this.lanes.filter(L => L.road?.type === 'city' && !L.conn && L.len >= 10);
    const pool = inCity && this.cityLanes.length ? this.cityLanes : this.lanes;
    const rMax = inCity ? 260 : this.R * 0.92, rMin = initial ? 25 : inCity ? 90 : this.R * 0.45, gap = inCity ? 16 : 30;
    for (let tries = 0; tries < 24; tries++) {
      const L = pool[(Math.random() * pool.length) | 0], s = Math.random() * L.len;
      if (L.conn || L.len < 10) continue;
      const k = Math.min(L.n - 1, Math.floor(s / Math.max(1, L.len) * (L.n - 1)));
      const dx = L.X[k] - pp.x, dz = L.Z[k] - pp.z, d = Math.hypot(dx, dz);
      if (d > rMax || d < rMin) continue;
      if (!initial && camFwd && (dx * camFwd.x + dz * camFwd.z) / d > 0.2 && d < rMax * 0.85) continue; // not in front of the camera
      if (L.cars.some(o => Math.abs(o.s - s) < gap)) continue;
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
    this.signalTime = (this.signalTime || 0) + dt;
    const camFwd = ctx.camera ? ctx.camera.getWorldDirection(v1).setY(0).normalize() : null;
    const Wc = this.world.city, dropR = Wc && Math.max(Math.abs(pp.x - Wc.x), Math.abs(pp.z - Wc.z)) < Wc.half + 40 ? 300 : this.R;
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
      if (dP > dropR) { this._remove(c); continue; }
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
      // red / amber signal at the end of this lane: stop at the line unless already too close to stop
      let red = false;
      if (L.sig) { const st = this.signal(L.sig.node, L.sig.axis), toLine = L.len - c.s - 0.6;
        if (st !== 'G' && toLine > -0.3 && !(st === 'A' && toLine < c.v * c.v / 8 + 1)) { red = true; if (toLine < gap) { gap = Math.max(0.05, toLine); dv = c.v; } } }
      // pedestrians on the crosswalks ahead
      if (this.peds && dP < 160) { const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
        for (const o of this.peds) { const rx = o.x - c.x, rz = o.z - c.z, ahead = rx * fx + rz * fz, lat = Math.abs(rx * fz - rz * fx);
          if (ahead > 0 && ahead < 18 && lat < 2.0) { const g = ahead - 3.0; if (g < gap) { gap = Math.max(0.05, g); dv = c.v; } } } }
      const v0 = this._at(L, c.s, c) * c.v0;
      const sStar = IDM.s0 + Math.max(0, c.v * IDM.T + c.v * dv / (2 * Math.sqrt(IDM.a * IDM.b)));
      let acc = IDM.a * (1 - Math.pow(c.v / Math.max(1, v0), 4) - (gap < 1e8 ? (sStar / Math.max(0.3, gap)) ** 2 : 0));
      acc = Math.max(-9, acc);
      c.v = Math.max(0, c.v + acc * h); c.s += c.v * h;
      if (c.horn > 1.6) { c.horn = -4; ctx.horn?.(c); }
      // lane end: continue on a connected lane, blending the jump at the junction
      if (c.s >= L.len - 0.5) {
        const nx = L.next.length ? L.next[(Math.random() * L.next.length) | 0] : null;
        if (!nx || red || nx.cars.some(o => o.s < 8)) { c.s = L.len - 0.5; c.v = 0; }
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
