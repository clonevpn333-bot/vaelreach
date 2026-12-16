// Ironhaven street life: pedestrians on a sidewalk graph instead of a navmesh (the city is far too big for one).
// Every block has a sidewalk ring; walkers go round it, and at corners either turn or cross to the next block on the
// crosswalk, waiting for the signal (pedestrians cross a street only while its traffic has red). The pool follows the
// player: walkers far away are moved to blocks near the player, out of sight. Same npc shape as TownLife, so combat,
// pickpocketing, talking, running over and the wanted system all work on them unchanged.
import * as THREE from 'three';
import { CITY } from '../world/layout.js';

const UP = new THREE.Vector3(0, 1, 0);
const TINTS = [0x3a3f48, 0x5a4a3a, 0x2f3a4a, 0x6a2e2e, 0x40503a, 0x2a2a2e, 0x7a6a4a, 0x4a3a5a, 0x8a5a3a, 0x30484a];
const HAIR = [0x1a1410, 0x3a2a1a, 0x6a4a2a, 0xb89060, 0x1a1a1a, 0x8a3a1a, 0xc8c0b0];
const ROLES = ['worker', 'worker', 'worker', 'clerk', 'clerk', 'vendor', 'drifter', 'worker'];
const lerpAngle = (a, b, t) => { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * t; };

export class CityLife {
  constructor(sys, town, traffic) {
    this.sys = sys; this.town = town; this.traffic = traffic; this.npcs = []; this.ready = true;
    const W = sys.world; this.city = W.city; this.y = W.city.y + 0.17;
    this.walks = W.city.sidewalks; this.N = CITY.n;
    this.byIJ = new Map(this.walks.map(w => [`${w.i},${w.j}`, w]));
    this.max = sys.preset.peds || 30; this.spawnT = 0; this.crossing = [];
  }
  // corner k of a ring: 0 NW, 1 NE, 2 SE, 3 SW
  corner(w, k) { return k === 0 ? [w.x0, w.z0] : k === 1 ? [w.x1, w.z0] : k === 2 ? [w.x1, w.z1] : [w.x0, w.z1]; }
  // crossings from corner k: [di, dj, target corner, street axis being crossed, node i, node j]
  crossOpts(w, k) {
    const i = w.i, j = w.j;
    return ({ 0: [[0, -1, 3, 'EW', i, j], [-1, 0, 1, 'NS', i, j]], 1: [[0, -1, 2, 'EW', i + 1, j], [1, 0, 0, 'NS', i + 1, j]],
      2: [[0, 1, 1, 'EW', i + 1, j + 1], [1, 0, 3, 'NS', i + 1, j + 1]], 3: [[0, 1, 0, 'EW', i, j + 1], [-1, 0, 2, 'NS', i, j + 1]] })[k]
      .map(o => ({ to: this.byIJ.get(`${i + o[0]},${j + o[1]}`), k: o[2], axis: o[3], node: `${o[4]},${o[5]}` })).filter(o => o.to);
  }
  _spawn(w, pp, initial) {
    const S = this.sys, R = Math.random, male = R() < 0.55;
    const role = ROLES[(R() * ROLES.length) | 0];
    const tint = role === 'worker' ? [0x3a4a5a, 0x5a4a32, 0x4a3a2a, 0x2e3a2e][(R() * 4) | 0] : role === 'clerk' ? [0x2a2a30, 0x3a3a44, 0x4a4038][(R() * 3) | 0] : TINTS[(R() * TINTS.length) | 0];
    const human = S.humans.spawn(male ? 'johnny' : 'rook', { tint, hair: HAIR[(R() * HAIR.length) | 0], scale: 0.93 + R() * 0.12 });
    S.scene.add(human.root);
    const n = { role: 'villager', job: role, human, agent: { resetMoveTarget() {}, updateParameters() {} }, state: 'walk', hp: 60, pos: new THREE.Vector3(), yaw: 0,
      dead: false, deadT: 0, city: true, speed: 1.15 + R() * 0.45, wait: 0, male, name: null };
    this._place(n, w, pp, initial);
    this.npcs.push(n);
    return n;
  }
  _place(n, w, pp, initial) {
    const k = (Math.random() * 4) | 0, dir = Math.random() < 0.5 ? 1 : -1;
    n.w = w; n.dir = dir; this._leg(n, k); n.t = Math.random();
    n.mode = 'walk'; n.state = 'walk'; n.panic = false; n.cross = null; n.hp = 60; n.dead = false; n.deadT = 0; n.looted = false; n.pickpocketed = false; n.alerted = false;
    n.pos.set(n.from[0] + (n.to[0] - n.from[0]) * n.t, this.y, n.from[1] + (n.to[1] - n.from[1]) * n.t);
    n.human.root.visible = true;
    if (!initial) { n.human.shot = null; n.human.baseState = ''; }
  }
  _leg(n, k) { n.ka = k; n.kb = n.dir > 0 ? (k + 1) % 4 : (k + 3) % 4; n.from = this.corner(n.w, n.ka); n.to = this.corner(n.w, n.kb); n.t = 0; }
  _ringNear(pp, rmin, rmax) {
    const c = []; for (const w of this.walks) { const d = Math.hypot((w.x0 + w.x1) / 2 - pp.x, (w.z0 + w.z1) / 2 - pp.z); if (d > rmin && d < rmax) c.push(w); }
    return c.length ? c[(Math.random() * c.length) | 0] : null;
  }
  dispose() { for (const n of this.npcs) this.sys.scene.remove(n.human.root); this.npcs = []; }
  update(dt) {
    const S = this.sys, pp = S.playerPos(), cam = S.camPos();
    const inCity = Math.hypot(pp.x - CITY.x, pp.z - CITY.z) < CITY.half + 140;
    // grow the pool gradually (skinned clones are not free), only while the player is around
    this.spawnT -= dt;
    if (inCity && this.npcs.length < this.max && this.spawnT <= 0) {
      const w = this._ringNear(pp, 0, this.npcs.length < this.max * 0.5 ? 90 : 150); if (w) this._spawn(w, pp, true); this.spawnT = 0.12;
    }
    const alarm = S.wanted > 0 && inCity;
    this.crossing.length = 0;
    for (const n of this.npcs) {
      const H = n.human;
      if (n.dead) { n.deadT += dt; H.update(dt); if (n.deadT > 40 && n.pos.distanceTo(pp) > 60) { const w = this._ringNear(pp, 70, 150); if (w) { this._place(n, w, pp, false); H.play('walk', 0); } } continue; }
      const dP = Math.hypot(n.pos.x - pp.x, n.pos.z - pp.z);
      // recycle walkers that fell behind
      if (dP > 175) { const w = this._ringNear(pp, 80, 150); if (w) { const fx = (w.x0 + w.x1) / 2 - cam.x, fz = (w.z0 + w.z1) / 2 - cam.z; void fx; void fz; this._place(n, w, pp, false); } continue; }
      if (n.state === 'chat') { H.play('talk', 0.3); n.yaw = lerpAngle(n.yaw, Math.atan2(pp.x - n.pos.x, pp.z - n.pos.z), Math.min(1, dt * 5)); this._pose(n, dt, cam); continue; }
      // panic: run along the sidewalk graph, crossing without waiting
      if (((alarm && dP < 40) || n.alerted) && !n.panic) { n.panic = true; n.fleeT = 8 + Math.random() * 6; if (Math.random() < 0.35 && dP < 30) S.shout(n, ['Run! Run!', 'Wardens! Somebody call the Wardens!', 'She has got a gun!', 'Get inside!'][(Math.random() * 4) | 0]); }
      if (n.panic) { n.fleeT -= dt; if (n.fleeT <= 0 && !alarm) { n.panic = false; n.alerted = false; } }
      n.state = n.panic ? 'flee' : 'walk';
      const sp = n.panic ? 4.6 : n.speed;
      if (n.mode === 'wait') {
        const st = this.traffic?.signalState(n.cross.node, n.cross.axis) ?? 'R';
        n.wait += dt;
        if (st === 'R' || n.wait > 40 || n.panic) { n.mode = 'cross'; n.from = [n.pos.x, n.pos.z]; n.to = this.corner(n.cross.to, n.cross.k); n.t = 0; }
        else { H.play('idle', 0.3); this._pose(n, dt, cam); continue; }
      }
      const L = Math.hypot(n.to[0] - n.from[0], n.to[1] - n.from[1]) || 1;
      n.t += sp * dt / L;
      if (n.t >= 1) {
        let corner;
        if (n.mode === 'cross') { n.w = n.cross.to; corner = n.cross.k; n.cross = null; n.mode = 'walk'; }
        else {
          corner = n.kb;
          const opts = this.crossOpts(n.w, corner);
          if (opts.length && Math.random() < (n.panic ? 0.6 : 0.4)) {
            n.cross = opts[(Math.random() * opts.length) | 0]; n.mode = 'wait'; n.wait = 0;
            const c = this.corner(n.w, corner); n.pos.set(c[0], this.y, c[1]); n.from = c; n.to = this.corner(n.cross.to, n.cross.k); n.t = 0;
            n.yaw = Math.atan2(n.to[0] - c[0], n.to[1] - c[1]); this._pose(n, dt, cam); continue;
          }
          if (Math.random() < 0.12) n.dir = -n.dir;
        }
        this._leg(n, corner);
      }
      const tt = Math.min(1, n.t), x = n.from[0] + (n.to[0] - n.from[0]) * tt, z = n.from[1] + (n.to[1] - n.from[1]) * tt;
      // a little lateral offset so walkers do not share one line
      const dx = n.to[0] - n.from[0], dz = n.to[1] - n.from[1], dl = Math.hypot(dx, dz) || 1, side = n.mode === 'cross' ? 0.6 : 0.7 * (n.speed - 1.35) * 4;
      n.pos.set(x - dz / dl * side, this.y - (n.mode === 'cross' ? 0.12 : 0), z + dx / dl * side);
      n.yaw = lerpAngle(n.yaw, Math.atan2(dx, dz), Math.min(1, dt * 8));
      if (n.mode === 'cross') this.crossing.push(n.pos);
      if (!H.shot) { if (sp > 2.5) H.play('run', 0.25, sp / 6.2); else H.play('walk', 0.3, sp / 1.4); }
      this._pose(n, dt, cam);
    }
    if (this.traffic) this.traffic.peds = this.crossing.length ? this.crossing : null;
  }
  _pose(n, dt, cam) {
    const H = n.human; H.root.position.copy(n.pos); H.root.quaternion.setFromAxisAngle(UP, n.yaw);
    const dc = cam.distanceTo(n.pos); n.animAcc = (n.animAcc || 0) + dt;
    const every = dc < 30 ? 0 : dc < 70 ? 1 / 20 : 1 / 8;
    if (n.animAcc >= every) { H.update(n.animAcc); n.animAcc = 0; }
    H.root.visible = dc < 200;
  }
}
