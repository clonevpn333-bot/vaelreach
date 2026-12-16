// The wilds between the towns: every stretch of open land gets something to find or do.
//  - landmarks: mossy outcrops, giant boulders, standing monoliths, fallen trunks (Poly Haven CC0 scans, simplified + LOD)
//  - bandit forts: assembled from Poly Haven's modular fort kit (walls, gate, round towers), garrisoned by gunmen
//  - wayshrines on hilltops (statue, lanterns, offering chest), rocky lookout camps
//  - stunt ramps beside the roads, off-road rally trials (raced through Races), 150 Wyrm Shards to collect
//  - a final gap pass: any 200 m cell of land with nothing in reach gets a camp or shrine
//  - bird flocks wheeling over the countryside
import * as THREE from 'three';
import { TownKit } from './townkit.js';
import { rng } from '../core/geo.js';
import { TOWNS, SITES, BIOME } from './layout.js';

const ROCKS = ['boulder_01', 'boulder_n2', 'boulder_n5', 'rock_moss_01', 'rock_moss_02', 'log', 'statue', 'milcrate'];
// footprint (m, at scale 1): [w, h, d]
const SIZE = { boulder_01: [1.27, 1, 1.83], boulder_n2: [2.53, 0.88, 1.23], boulder_n5: [1.36, 0.54, 0.75], rock_moss_01: [8, 1.76, 6.94], rock_moss_02: [8.28, 1.37, 3.41], log: [4.05, 1.05, 1.05], statue: [1.48, 1.74, 1.56] };
const FORT_NAMES = ['Blackthorn Hold', 'Raven\'s Keep', 'Ashfang Fort', 'Gallows Rock', 'Smuggler\'s Bastion', 'Redcap Hold', 'Iron Fen Keep'];
const SAINTS = ['Aldric', 'the Drowned', 'Seren', 'Morrow', 'Embers', 'the Tide', 'Wren', 'the Lantern', 'Hollow Kings', 'Saint Ilse', 'the Wyrm', 'Old Stones', 'the Pilgrim', 'Thorn', 'Larks', 'the Moon', 'Rain', 'the Ferryman'];
const RALLY = ['Ridgeback Rally', 'Heather Scramble', 'Dust Devil Dash', 'Stonefield Sprint', 'Fernwood Run', 'Ashline Charge', 'Moorland Blitz'];
const SHARDS = 150;
const KEY = 'vaelreach.shards.v1';
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();

export class Wilds {
  static async load(loader, preset) {
    const low = /low|chrome/i.test(preset.name || '');
    const kit = await TownKit.load(loader, ROCKS, 'models/landmarks/', { lod: true, farCull: low ? 420 : 900 });
    const fort = await loader.loadAsync('models/landmarks/fort_kit.glb');
    return new Wilds(kit, fort.scene, low);
  }
  constructor(kit, fortScene, low) {
    this.kit = kit; this.low = low; this.sites = []; this.forts = []; this.jumps = []; this.trials = []; this.shards = []; this.fills = 0;
    this.fortParts = {};
    fortScene.updateMatrixWorld(true);
    const PIECES = ['wall_thin_straight_02', 'wall_thin_straight_04', 'wall_thin_gate_01', 'tower_round'];
    fortScene.traverse(o => { if (!o.isMesh) return; let a = o; while (a && !PIECES.includes(a.name)) a = a.parent; if (a) (this.fortParts[a.name] ||= []).push(o); });
  }
  // ---------------------------------------------------------------- placement
  place(world, towns, foliage) {
    const W = world, R = rng(31337); this.world = W; this.towns = towns;
    const content = []; // everything that counts as "something here" for the gap pass
    for (const t of W.towns) content.push({ x: t.x, z: t.z, r: t.r });
    for (const p of towns.pois) content.push({ x: p.x, z: p.z, r: p.r || 10 });
    const land = (x, z, minY = 1.2) => { const y = W.sample(x, z); return y > minY && W.water(x, z) < y - 0.4; };
    const clearOf = (x, z, pad) => W.towns.every(t => Math.hypot(x - t.x, z - t.z) > t.r + pad) && towns.pois.every(p => Math.hypot(x - p.x, z - p.z) > (p.r || 10) + pad)
      && this.sites.every(s => Math.hypot(x - s.x, z - s.z) > s.r + pad);
    const offRoad = (x, z, k = 0.02) => W.maskAt(x, z, 0) < k && W.maskAt(x, z, 3) < 0.3 && W.maskAt(x, z, 2) < 0.02;
    const span = (x, z, r, n = 8) => { let lo = 1e9, hi = -1e9; for (let i = 0; i <= n; i++) { const a = i / n * 6.283; for (const k of [0, 0.5, 1]) { const y = W.sample(x + Math.cos(a) * r * k, z + Math.sin(a) * r * k); lo = Math.min(lo, y); hi = Math.max(hi, y); } } return { lo, hi, d: hi - lo }; };
    const half = 1900;
    const site = (s) => { this.sites.push(s); content.push(s); towns.pois.push({ id: 'w' + this.sites.length, name: s.name || '', type: s.type, x: s.x, z: s.z, r: s.r }); foliage?.clearArea(s.x, s.z, s.clear ?? s.r * 0.9); return s; };
    const coll = (id, x, z, r, boxes) => towns.colliders.push({ id, x, z, r, boxes });

    // ---- bandit forts: flat ground far from towns, well apart
    for (let i = 0; i < 4000 && this.forts.length < 7; i++) {
      const x = (R() * 2 - 1) * half * 0.9, z = (R() * 2 - 1) * half * 0.9;
      if (!land(x, z, 3) || !offRoad(x, z) || !clearOf(x, z, 180)) continue;
      if (this.forts.some(f => Math.hypot(f.x - x, f.z - z) < 600) || Math.hypot(x - SITES.start.x, z - SITES.start.z) < 450) continue;
      if ([SITES.shrine, SITES.lair, SITES.hut, SITES.fallsPool].some(S => S && Math.hypot(x - S.x, z - S.z) < 380)) continue;
      const sp = span(x, z, 24); if (sp.d > 4.6) continue;
      let ok = true; for (let k = 0; k < 12; k++) { const a = k / 12 * 6.283, px = x + Math.cos(a) * 26, pz = z + Math.sin(a) * 26; if (!land(px, pz, 1.5) || W.maskAt(px, pz, 0) > 0.05) { ok = false; break; } } if (!ok) continue;
      const f = this._fort(x, z, sp.lo + Math.min(1.2, sp.d * 0.3) - 0.35, R() * 6.283, FORT_NAMES[this.forts.length], R);
      site({ x, z, r: 30, type: 'fort', name: f.name, clear: 30 }); coll('fort' + this.forts.length, x, z, 40, f.boxes); this.forts.push(f);
    }
    // ---- wayshrines on knolls and hilltops
    const shrine = (x, z, name) => {
      const y = W.sample(x, z), yaw = R() * 6.283, K = this.kit;
      K.add('statue', x, y - 0.05, z, yaw, 0.95 + R() * 0.1, 1.35);
      const c = Math.cos(yaw), s = Math.sin(yaw);
      for (const sgn of [-1, 1]) { const lx = x + c * 2.1 * sgn, lz = z - s * 2.1 * sgn; towns.propKit.add('props/wooden_lantern_01', lx, W.sample(lx, lz), lz, yaw, 1); }
      const bx = x + s * 2.4, bz = z + c * 2.4; towns.chests.push({ x: bx, y: W.sample(bx, bz), z: bz, yaw: yaw + Math.PI, town: 'shrine', open: false, loot: 40 + Math.floor(R() * 60) });
      for (let k = 0; k < 3; k++) { const a = R() * 6.283, d = 4 + R() * 3; this._rock(['boulder_n2', 'boulder_n5'][k % 2], x + Math.cos(a) * d, z + Math.sin(a) * d, 1.2 + R() * 1.2, R); }
      this.shards.push({ x: x - s * 2.6, y: y + 1.6, z: z - c * 2.6 });
      coll('shrine' + this.sites.length, x, z, 8, [[x, y + 1.1, z, 0.9, 1.1, 0.9, yaw]]);
      return site({ x, z, r: 9, type: 'shrine', name, clear: 7 });
    };
    let nS = 0;
    for (let i = 0; i < 5000 && nS < 16; i++) {
      const x = (R() * 2 - 1) * half * 0.92, z = (R() * 2 - 1) * half * 0.92;
      if (!land(x, z, 6) || !offRoad(x, z) || !clearOf(x, z, 140)) continue;
      const y = W.sample(x, z); let avg = 0; for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283; avg += W.sample(x + Math.cos(a) * 45, z + Math.sin(a) * 45) / 8; }
      if (y - avg < 5 || span(x, z, 5).d > 1.4) continue;
      shrine(x, z, 'Wayshrine of ' + SAINTS[nS % SAINTS.length]); nS++;
    }
    // ---- stunt ramps beside straight stretches of road
    const rampAt = (x, z, yaw, road) => {
      const L = 11, H = 2.7, y = W.sample(x, z) - 0.15, pitch = Math.atan2(H, L), cx = x + Math.sin(yaw) * L / 2, cz = z + Math.cos(yaw) * L / 2;
      const J = { x, z, y, yaw, L, H, done: false, name: 'Stunt jump' };
      this.jumps.push(J);
      // collider: the slope as one pitched slab (its top face is the ramp surface)
      const sl = Math.hypot(L, H) / 2, my = y + H / 2 - 0.12;
      coll('jump' + this.jumps.length, cx, cz, 14, [[cx, my, cz, 2.6, 0.12, sl, yaw, -pitch]]);
      site({ x: cx, z: cz, r: 8, type: 'jump', name: '', clear: 9 });
      // clear the landing run of trees
      for (let k = 1; k < 6; k++) foliage?.clearArea(x + Math.sin(yaw) * (L + k * 9), z + Math.cos(yaw) * (L + k * 9), 7);
    };
    for (const rd of W.roads) {
      if (this.jumps.length >= 22) break;
      let acc = 0, next = 260 + R() * 300;
      for (let i = 4; i < rd.pts.length - 4; i++) {
        const a = rd.pts[i - 1], b = rd.pts[i]; acc += Math.hypot(b[0] - a[0], b[1] - a[1]); if (acc < next) continue;
        const p0 = rd.pts[i - 4], p1 = rd.pts[i + 4], dx = p1[0] - p0[0], dz = p1[1] - p0[1], dl = Math.hypot(dx, dz) || 1;
        // straight enough?
        const mid = rd.pts[i], dev = Math.abs((mid[0] - p0[0]) * dz - (mid[1] - p0[1]) * dx) / dl; if (dev > 2 || dl < 20) continue;
        const nx = -dz / dl, nz = dx / dl, side = R() < 0.5 ? 1 : -1, off = rd.halfW + 7;
        const x = b[0] + nx * side * off - dx / dl * 6, z = b[1] + nz * side * off - dz / dl * 6, yaw = Math.atan2(dx, dz);
        let ok = land(x, z, 2) && clearOf(x, z, 40) && this.jumps.every(j => Math.hypot(j.x - x, j.z - z) > 350);
        for (let k = 0; ok && k < 7; k++) { const lx = x + dx / dl * (k * 9), lz = z + dz / dl * (k * 9); if (!land(lx, lz, 1.5) || W.maskAt(lx, lz, 0) > 0.05 || Math.abs(W.sample(lx, lz) - W.sample(x, z)) > 4) ok = false; }
        if (!ok) continue;
        acc = 0; next = 300 + R() * 400; rampAt(x, z, yaw, rd);
        if (this.jumps.length >= 22) break;
      }
    }
    // ---- off-road rally trials: a wandering line across open country, starting near a road
    for (let i = 0; i < 400 && this.trials.length < 6; i++) {
      const rd = W.roads[(R() * W.roads.length) | 0], p = rd.pts[(R() * rd.pts.length) | 0];
      let x = p[0] + (R() - 0.5) * 60, z = p[1] + (R() - 0.5) * 60; if (!land(x, z, 2) || !clearOf(x, z, 60)) continue;
      if (this.trials.some(t => Math.hypot(t.path[0][0] - x, t.path[0][1] - z) < 600)) continue;
      let h = R() * 6.283; const path = [[x, z]];
      for (let s = 0; s < 60; s++) {
        let best = null, bs = 1e9;
        for (const dh of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1]) {
          const hh = h + dh + (R() - 0.5) * 0.15, nx = x + Math.sin(hh) * 30, nz = z + Math.cos(hh) * 30;
          if (Math.abs(nx) > half || Math.abs(nz) > half || !land(nx, nz, 1.5) || W.towns.some(t => Math.hypot(nx - t.x, nz - t.z) < t.r + 30)) continue;
          const slope = Math.abs(W.sample(nx, nz) - W.sample(x, z)) / 30; if (slope > 0.22) continue;
          if (path.slice(0, -3).some(q => Math.hypot(q[0] - nx, q[1] - nz) < 60)) continue;
          const sc = Math.abs(dh) + slope * 3; if (sc < bs) { bs = sc; best = [nx, nz, hh]; }
        }
        if (!best) break; [x, z, h] = best; path.push([x, z]);
      }
      if (path.length < 40) continue;
      const len = (path.length - 1) * 30, name = RALLY[this.trials.length];
      this.trials.push({ name, path, len, par: [len / 24, len / 19.5, len / 15.5] });
      site({ x: path[0][0], z: path[0][1], r: 12, type: 'trial', name, clear: 6 });
      for (const q of path) foliage?.clearArea(q[0], q[1], 5);
    }
    // ---- landmark scatter: outcrops, boulder fields, monoliths, fallen trunks
    let nRock = 0;
    const clusters = this.low ? 320 : 460;
    for (let i = 0; i < clusters * 6 && nRock < clusters; i++) {
      const x = (R() * 2 - 1) * half, z = (R() * 2 - 1) * half;
      if (!land(x, z, 1.8) || !offRoad(x, z, 0.01) || !clearOf(x, z, 25)) continue;
      const b = W.biomeAt(x, z); if (b === BIOME.COAST && R() < 0.6) continue;
      nRock++;
      const k = R(), box = [];
      if (b === BIOME.FOREST && k < 0.45) { // mossy rocks and fallen trunks
        this._rock(R() < 0.5 ? 'rock_moss_01' : 'rock_moss_02', x, z, 0.9 + R() * 0.6, R, box);
        for (let q = 0; q < 2; q++) { const a = R() * 6.283, d = 6 + R() * 6; this._rock('log', x + Math.cos(a) * d, z + Math.sin(a) * d, 0.9 + R() * 0.5, R, box); }
      } else if (k < 0.16 && b !== BIOME.FOREST) { // standing monolith: one big boulder on end, with rubble
        this._rock('boulder_01', x, z, 4.5 + R() * 3.5, R, box, true);
        for (let q = 0; q < 3; q++) { const a = R() * 6.283, d = 5 + R() * 5; this._rock('boulder_n5', x + Math.cos(a) * d, z + Math.sin(a) * d, 1.5 + R() * 1.5, R, box); }
      } else if (k < 0.55) { // boulder field
        const n = 3 + ((R() * 5) | 0);
        for (let q = 0; q < n; q++) { const a = R() * 6.283, d = R() * 16; this._rock(['boulder_01', 'boulder_n2', 'boulder_n5'][(R() * 3) | 0], x + Math.cos(a) * d, z + Math.sin(a) * d, 1.6 + R() * 3.4, R, box); }
      } else { // outcrop
        this._rock(R() < 0.5 ? 'rock_moss_01' : 'rock_moss_02', x, z, 1.1 + R() * 1.3, R, box);
        if (R() < 0.6) { const a = R() * 6.283; this._rock('boulder_n2', x + Math.cos(a) * 7, z + Math.sin(a) * 7, 1.5 + R() * 2, R, box); }
      }
      if (box.length) coll('rk' + nRock, x, z, 30, box);
      content.push({ x, z, r: 14, weak: true });
    }
    // ---- gap pass: any 200 m cell of land with nothing in reach gets a lookout camp or a shrine
    const CELL = 200;
    for (let gx = -half + CELL / 2; gx < half; gx += CELL) for (let gz = -half + CELL / 2; gz < half; gz += CELL) {
      let x = gx + (R() - 0.5) * 80, z = gz + (R() - 0.5) * 80;
      if (!land(x, z, 2.5) || !offRoad(x, z)) { x = gx; z = gz; if (!land(x, z, 2.5) || !offRoad(x, z)) continue; }
      const near = content.some(c => !c.weak && Math.hypot(c.x - x, c.z - z) < c.r + 150);
      if (near || !clearOf(x, z, 40) || span(x, z, 6).d > 1.8) continue;
      if (R() < 0.3) shrine(x, z, 'Wayshrine of ' + SAINTS[(nS++) % SAINTS.length]);
      else this._camp(x, z, R, site, coll);
      this.fills++;
    }
    // ---- Wyrm Shards: shrines already hold some; the rest go where the map is quietest, high places first
    for (let i = 0; i < 20000 && this.shards.length < SHARDS; i++) {
      const x = (R() * 2 - 1) * half * 0.95, z = (R() * 2 - 1) * half * 0.95; if (!land(x, z, 2)) continue;
      if (this.shards.some(s => Math.hypot(s.x - x, s.z - z) < 140)) continue;
      const y = W.sample(x, z), inTown = W.towns.some(t => Math.hypot(x - t.x, z - t.z) < t.r);
      if (inTown && R() < 0.8) continue;
      this.shards.push({ x, y: y + 1.4, z });
    }
    // monuments for the story places
    for (const [x, z] of [[SITES.shrine.x - 14, SITES.shrine.z + 6], [SITES.shrine.x + 14, SITES.shrine.z + 6]]) this.kit.add('statue', x, W.sample(x, z), z, Math.PI, 1, 2.2);
    W.trials = this.trials;
    return this;
  }
  _rock(name, x, z, sc, R, box, upright = false) {
    const W = this.world; const S = SIZE[name], y0 = W.sample(x, z); if (W.water(x, z) > y0 - 0.2) return;
    const yaw = R() * 6.283, sink = S[1] * sc * (name === 'log' ? 0.12 : 0.22);
    if (upright) {
      // stand the boulder on its long axis: a monolith (kit instances are yaw-only, so use a raw matrix)
      const inst = this.kit.add(name, x, y0 - sink, z, yaw, 0.92 + R() * 0.1, sc);
      if (inst) { _q.setFromEuler(_e.set(Math.PI / 2, yaw, 0, 'YXZ')); inst.m.compose(_v.set(x, y0 - 0.4 + S[2] * sc * 0.5, z), _q, _s.set(sc * 0.8, sc * 1.25, sc * 0.8)); }
      box?.push([x, y0 + S[2] * sc * 0.5, z, S[0] * sc * 0.32, S[2] * sc * 0.55, S[1] * sc * 0.4, yaw]);
      return;
    }
    this.kit.add(name, x, y0 - sink, z, yaw, 0.9 + R() * 0.15, sc);
    const h = S[1] * sc; if (h < 0.9 || !box) return;
    const f = name.startsWith('rock_moss') ? 0.3 : 0.4;
    box.push([x, y0 + h * 0.4 - sink, z, S[0] * sc * f, h * 0.45, S[2] * sc * f, yaw]);
  }
  _camp(x, z, R, site, coll) {
    const W = this.world, T = this.towns, PK = T.propKit, y = W.sample(x, z), yaw = R() * 6.283, c = Math.cos(yaw), s = Math.sin(yaw), box = [];
    const at = (lx, lz) => [x + c * lx + s * lz, z - s * lx + c * lz];
    this._rock(R() < 0.5 ? 'rock_moss_01' : 'rock_moss_02', ...at(0, -7), 1.2 + R() * 0.5, R, box);
    PK.add('props/stone_fire_pit', x, y, z, R() * 6, 1); box.push([x, y + 0.2, z, 0.6, 0.2, 0.6, 0]);
    for (const [lx, lz, m] of [[2.6, 1.2, 'props/painted_wooden_bench'], [-2.4, 1.8, 'props/wooden_crate_02'], [3.5, -3, 'props/wooden_barrels_01_a'], [-3.2, -2.5, 'props/wooden_lantern_01']]) { const [px, pz] = at(lx, lz); PK.add(m, px, W.sample(px, pz), pz, yaw + R() * 0.6, 1); }
    const [cx, cz] = at(-1, 3.5); T.chests.push({ x: cx, y: W.sample(cx, cz), z: cz, yaw, town: 'camp', open: false, loot: 30 + Math.floor(R() * 70) });
    this.shards.push({ x: x + s * 5, y: y + 1.5, z: z + c * 5 });
    coll('camp' + this.sites.length, x, z, 20, box);
    site({ x, z, r: 10, type: 'camp', name: '', clear: 9 });
  }
  // a square fort, 29.6 m walls, round towers on the corners, the gate on the -z side
  _fort(x, z, y, yaw, name, R) {
    const h = 14.8, parts = [], boxes = [];
    const cs = Math.cos(yaw), sn = Math.sin(yaw), toW = (lx, lz) => [x + cs * lx + sn * lz, z - sn * lx + cs * lz];
    // wall pieces run along local +z from their pivot, 2.6 m thick along local +x
    const wall = (piece, ax, az, dirYaw, len) => {
      // centre the thickness on the wall line
      const off = -1.3, wy = yaw + dirYaw, ox = Math.cos(wy) * off, oz = -Math.sin(wy) * off;
      const [px, pz] = toW(ax, az); parts.push({ piece, x: px + ox, y, z: pz + oz, yaw: wy });
      const mx = px + Math.sin(wy) * len / 2, mz = pz + Math.cos(wy) * len / 2;
      if (piece === 'wall_thin_gate_01') { // two jambs and a lintel; the middle 3.6 m stays open
        for (const t of [0.95, len - 0.95]) boxes.push([px + Math.sin(wy) * t, y + 4.3, pz + Math.cos(wy) * t, 1.3, 4.3, 0.95, wy]);
        boxes.push([mx, y + 7, mz, 1.3, 1.6, len / 2, wy]);
      } else boxes.push([mx, y + 4.3, mz, 1.3, 4.3, len / 2, wy]);
    };
    const sides = [[-h, -h, 0], [-h, h, Math.PI / 2], [h, h, Math.PI], [h, -h, -Math.PI / 2]];
    for (const [ax, az, dy] of sides) {
      const fx = Math.sin(dy), fz = Math.cos(dy), front = dy === -Math.PI / 2;
      if (!front) { wall('wall_thin_straight_02', ax, az, dy, 14.8); wall('wall_thin_straight_02', ax + fx * 14.8, az + fz * 14.8, dy, 14.8); }
      else { let d = 0; for (const p of ['wall_thin_straight_04', 'wall_thin_straight_04', 'wall_thin_gate_01', 'wall_thin_straight_04']) { wall(p, ax + fx * d, az + fz * d, dy, 7.4); d += 7.4; } }
    }
    for (const [ax, az] of [[-h, -h], [-h, h], [h, h], [h, -h]]) {
      const [px, pz] = toW(ax, az); parts.push({ piece: 'tower_round', x: px, y, z: pz, yaw: yaw + R() * 6.283 });
      boxes.push([px, y + 6.5, pz, 5.6, 6.5, 5.6, yaw], [px, y + 6.5, pz, 5.6, 6.5, 5.6, yaw + Math.PI / 4]);
    }
    // the gate faces local -x... (side with dy -π/2 runs from (h,-h) toward -x): gate centre
    const gate = toW(h - 7.4 * 2 - 3.7, -h);
    // yard: loot crates, a fire, shelters, where the garrison stands
    const PK = this.towns.propKit, W = this.world, posts = [];
    for (const [lx, lz, m, r] of [[0, 0, 'props/stone_fire_pit', 0], [6, 6, 'props/stall_3', Math.PI], [-6, 7, 'props/stall_1', Math.PI], [7, -4, 'props/wooden_barrels_01_a', 0], [-8, -3, 'props/wooden_crate_02', 0.3], [-7, -6, 'props/wooden_crate_01', 0.8], [4, 9, 'props/wooden_barrels_01_b', 0]]) {
      const [px, pz] = toW(lx, lz); PK.add(m, px, Math.max(y, W.sample(px, pz)), pz, yaw + r, 1);
    }
    for (const [lx, lz] of [[2, 10], [-3, -9]]) { const [px, pz] = toW(lx, lz); this.kit.add('milcrate', px, Math.max(y, W.sample(px, pz)), pz, yaw + R(), 1, 1.2); this.towns.chests.push({ x: px, y: Math.max(y, W.sample(px, pz)), z: pz, yaw, town: 'fort', open: false, loot: 120 + Math.floor(R() * 160) }); }
    for (const [lx, lz] of [[3, 3], [-4, 2], [0, -6], [8, 1], [-9, 6], [5, -9]]) { const [px, pz] = toW(lx, lz); posts.push(new THREE.Vector3(px, Math.max(y, W.sample(px, pz)), pz)); }
    const [ox, oz] = toW(h + 9, -h - 9);
    return { x, z, y, yaw, name, parts, boxes, posts, gate: { x: gate[0], z: gate[1] }, cleared: false, outside: { x: ox, z: oz } };
  }
  // ---------------------------------------------------------------- rendering
  build(scene, preset) {
    const low = this.low;
    this.kit.build(scene, { near: low ? 70 : 120, shadows: preset.shadows });
    // forts: one InstancedMesh per kit piece and material
    this.fortMeshes = [];
    const byPiece = {}; for (const f of this.forts) for (const p of f.parts) (byPiece[p.piece] ||= []).push(p);
    for (const [piece, list] of Object.entries(byPiece)) for (const src of (this.fortParts[piece] || [])) {
      const im = new THREE.InstancedMesh(src.geometry, src.material, list.length); im.castShadow = !!preset.shadows; im.receiveShadow = true;
      list.forEach((p, i) => { _q.setFromAxisAngle(_v.set(0, 1, 0), p.yaw); _m.compose(_v.set(p.x, p.y, p.z), _q, _s.set(1, 1, 1)); im.setMatrixAt(i, _m); });
      im.computeBoundingSphere(); scene.add(im); this.fortMeshes.push(im);
    }
    // stunt ramps: plank wedges in one mesh
    if (this.jumps.length) {
      const pos = [], uv = [], idx = [];
      for (const J of this.jumps) {
        const c = Math.cos(J.yaw), s = Math.sin(J.yaw), P = (lx, ly, lz) => [J.x + c * lx + s * lz, J.y + ly, J.z - s * lx + c * lz];
        const w = 2.6, L = J.L, H = J.H, base = pos.length / 3;
        const v = [P(-w, 0, 0), P(w, 0, 0), P(-w, H, L), P(w, H, L), P(-w, 0, L), P(w, 0, L)];
        // top slope, back face, two side triangles
        const quads = [[0, 1, 2, 3, [0, 0, 1, 0, 0, 3, 1, 3]], [4, 5, 2, 3, null]];
        for (const p of v) pos.push(...p);
        uv.push(0, 0, 2.2, 0, 0, 4, 2.2, 4, 0, 0, 2.2, 0);
        idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3); // slope (faces up/back)
        idx.push(base + 4, base + 5, base + 2, base + 5, base + 3, base + 2); // vertical back
        idx.push(base, base + 4, base + 2, base + 1, base + 3, base + 5); // sides
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
      g.computeVertexNormals();
      const tl = new THREE.TextureLoader(), map = tl.load('assets/tex/planks_d.webp'), nrm = tl.load('assets/tex/planks_n.webp');
      for (const t of [map, nrm]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; } map.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, normalMap: nrm, roughness: 0.8, side: THREE.DoubleSide, color: 0xffe2b8 }));
      mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); this.rampMesh = mesh;
      // chevron flags at the lips
      const fm = new THREE.MeshBasicMaterial({ color: 0xff7a1a, side: THREE.DoubleSide });
      for (const J of this.jumps) for (const sgn of [-1, 1]) {
        const f = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.45), fm), c = Math.cos(J.yaw), s = Math.sin(J.yaw), lx = sgn * 2.8;
        f.position.set(J.x + c * lx + s * J.L, J.y + J.H + 1.1, J.z - s * lx + c * J.L); f.rotation.y = J.yaw + Math.PI / 2; scene.add(f);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 5), new THREE.MeshStandardMaterial({ color: 0x3a2a1a })); pole.position.set(f.position.x, J.y + J.H + 0.55, f.position.z); scene.add(pole);
      }
    }
    // Wyrm Shards: faceted crystals with an additive halo; collected ones persist
    let got = []; try { got = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { got = []; }
    this.got = new Set(got);
    const cg = new THREE.OctahedronGeometry(0.42, 0); cg.scale(0.7, 1.6, 0.7);
    const cm = new THREE.MeshStandardMaterial({ color: 0x7ff0ff, emissive: 0x29c8ff, emissiveIntensity: 2.2, roughness: 0.15, metalness: 0.1, flatShading: true });
    this.shardMesh = new THREE.InstancedMesh(cg, cm, this.shards.length); this.shardMesh.frustumCulled = false;
    const hg = new THREE.PlaneGeometry(2.2, 2.2), hm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.,0.,0.,1.); mv.xy += position.xy * length(instanceMatrix[0].xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec2 vUv; void main(){ float d = length(vUv - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.2); gl_FragColor = vec4(vec3(0.25, 0.8, 1.0) * a * 1.4, a); }' });
    this.haloMesh = new THREE.InstancedMesh(hg, hm, this.shards.length); this.haloMesh.frustumCulled = false;
    scene.add(this.shardMesh, this.haloMesh);
    this.shards.forEach((s, i) => { s.i = i; s.got = this.got.has(i); });
    // birds
    this.birds = new Birds(scene, this.world, low ? 6 : 12);
    this.t = 0; this.air = null;
  }
  // ---------------------------------------------------------------- per frame
  update(dt, ctx) {
    this.t += dt; const t = this.t, P = ctx.playerPos, cam = ctx.camera.position;
    // shards: spin + bob, hide collected and far ones; pick up nearby
    const reach = ctx.dragon ? 7 : ctx.car ? 3.6 : 2.2, sm = this.shardMesh, hm = this.haloMesh;
    let k = 0;
    for (const s of this.shards) {
      if (s.got) continue;
      const dx = s.x - cam.x, dz = s.z - cam.z; if (dx * dx + dz * dz > 360000) continue;
      const by = s.y + Math.sin(t * 2 + s.i) * 0.18;
      if (Math.hypot(s.x - P.x, s.z - P.z) < reach && Math.abs(by - P.y - 1) < reach + 1) { this._collect(s, ctx); continue; }
      _q.setFromAxisAngle(_v.set(0, 1, 0), t * 1.4 + s.i); _m.compose(_v.set(s.x, by, s.z), _q, _s.set(1, 1, 1)); sm.setMatrixAt(k, _m);
      _m.compose(_v.set(s.x, by, s.z), _q.identity(), _s.setScalar(1 + 0.15 * Math.sin(t * 3 + s.i))); hm.setMatrixAt(k, _m); k++;
    }
    sm.count = hm.count = k; sm.instanceMatrix.needsUpdate = hm.instanceMatrix.needsUpdate = true;
    // airtime: any jump in a car counts; launching off a ramp scores a stunt bonus
    const car = ctx.car;
    if (car && !ctx.dragon) {
      const gy = this.world.sample(car.pos.x, car.pos.z), air = car.pos.y - gy > 1.6 + (car.M?.size?.y || 1.2) * 0.5;
      if (air && !this.air) { this.air = { t: 0, x: car.pos.x, z: car.pos.z, ramp: this.jumps.find(j => Math.hypot(j.x + Math.sin(j.yaw) * j.L - car.pos.x, j.z + Math.cos(j.yaw) * j.L - car.pos.z) < 9), top: car.pos.y }; }
      if (this.air) {
        const A = this.air; A.t += dt; A.top = Math.max(A.top, car.pos.y);
        if (!air && A.t > 0.15) {
          const dist = Math.hypot(car.pos.x - A.x, car.pos.z - A.z);
          if (A.t > 0.9) {
            let gold = Math.round(dist * 0.6 + A.t * 10); let title = A.ramp ? 'STUNT JUMP' : 'BIG AIR';
            if (A.ramp && !A.ramp.done) { A.ramp.done = true; gold += 150; title = 'UNIQUE STUNT JUMP'; }
            ctx.reward(gold); ctx.hud.announce(title, `${dist.toFixed(0)} m · ${A.t.toFixed(1)} s air · +${gold} gold`, 2.4); ctx.audio?.play('coins');
          }
          this.air = null;
        }
        if (this.air && A.t > 8) this.air = null;
      }
    } else this.air = null;
    this.birds.update(dt, cam);
    // fort meshes: hide far forts (cheap distance cull)
    if ((this._fc = (this._fc || 0) + 1) % 20 === 0) { const far = this.low ? 520 : 1100; for (const im of this.fortMeshes) im.visible = this.forts.some(f => Math.hypot(f.x - cam.x, f.z - cam.z) < far); }
  }
  _collect(s, ctx) {
    s.got = true; this.got.add(s.i); try { localStorage.setItem(KEY, JSON.stringify([...this.got])); } catch (e) { /* ignore */ }
    const n = this.got.size, gold = 25 + (n % 10 === 0 ? 250 : 0);
    ctx.reward(gold); ctx.audio?.play('coins', s, 0.9);
    ctx.hud.toast(n % 10 === 0 ? `Wyrm Shard ${n}/${this.shards.length} · milestone! +${gold} gold` : `Wyrm Shard ${n}/${this.shards.length} · +${gold} gold`, 2.2);
    ctx.onShard?.(n);
  }
  // nearby uncollected shards for the minimap
  shardDots(p, r = 260) { const out = []; for (const s of this.shards) if (!s.got && Math.abs(s.x - p.x) < r && Math.abs(s.z - p.z) < r) out.push(s); return out; }
}

// Birds: small flocks wheeling over the land around the camera. Each bird is two flapping triangles (vertex shader).
class Birds {
  constructor(scene, world, nFlocks) {
    this.world = world; const per = 11; this.n = nFlocks * per;
    const g = new THREE.BufferGeometry();
    // body at origin, wings out along ±x; `side` drives the flap
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.25, -0.9, 0, -0.1, 0, 0, -0.2, 0, 0, 0.25, 0, 0, -0.2, 0.9, 0, -0.1], 3));
    g.setAttribute('side', new THREE.Float32BufferAttribute([0, -1, 0, 0, 0, 1], 1));
    const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { uT: { value: 0 } },
      vertexShader: 'attribute float side; attribute float phase; uniform float uT; void main(){ vec3 p = position; p.y += abs(side) * sin(uT * 9.0 + phase) * 0.55; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0); }',
      fragmentShader: 'void main(){ gl_FragColor = vec4(0.06, 0.06, 0.07, 1.0); }' });
    const ph = new Float32Array(this.n); for (let i = 0; i < this.n; i++) ph[i] = Math.random() * 6.28;
    g.setAttribute('phase', new THREE.InstancedBufferAttribute(ph, 1));
    this.mesh = new THREE.InstancedMesh(g, m, this.n); this.mesh.frustumCulled = false; scene.add(this.mesh);
    this.flocks = Array.from({ length: nFlocks }, (_, i) => ({ c: new THREE.Vector3(1e9, 0, 0), r: 30 + Math.random() * 50, w: (Math.random() < 0.5 ? -1 : 1) * (0.12 + Math.random() * 0.12), a: Math.random() * 6.28, h: 30 + Math.random() * 60, birds: Array.from({ length: per }, () => [(Math.random() - 0.5) * 18, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 18, 0.9 + Math.random() * 0.5]) }));
    this.t = 0;
  }
  update(dt, cam) {
    this.t += dt; this.mesh.material.uniforms.uT.value = this.t; let k = 0;
    for (const F of this.flocks) {
      if (Math.hypot(F.c.x - cam.x, F.c.z - cam.z) > 700) { const a = Math.random() * 6.28, d = 200 + Math.random() * 400; F.c.set(cam.x + Math.cos(a) * d, 0, cam.z + Math.sin(a) * d); }
      F.a += F.w * dt; F.c.x += Math.sin(this.t * 0.05 + F.r) * dt * 2;
      const gx = F.c.x + Math.cos(F.a) * F.r, gz = F.c.z + Math.sin(F.a) * F.r, gy = this.world.sample(gx, gz) + F.h, head = F.a + (F.w > 0 ? Math.PI / 2 : -Math.PI / 2);
      const hx = Math.cos(head), hz = Math.sin(head);
      for (const b of F.birds) {
        const x = gx + b[0] + Math.sin(this.t * 0.7 + b[1]) * 2, y = gy + b[1] + Math.sin(this.t * 1.3 + b[0]) * 1.5, z = gz + b[2];
        _q.setFromAxisAngle(_v.set(0, 1, 0), Math.atan2(hx, hz)); _m.compose(_v.set(x, y, z), _q, _s.setScalar(b[3])); this.mesh.setMatrixAt(k++, _m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
