// Town life: per-town Recast navmesh + Detour crowd (recast-navigation-js, MIT, built from recastnavigation),
// villagers who wander, gossip, flee and shout; armed guards who patrol, hunt a wanted player and shoot.
import * as THREE from 'three';
import { init as initRecast, NavMeshQuery, Crowd } from '../../lib/recast/core.mjs';
import { generateSoloNavMesh } from '../../lib/recast/generators.mjs';
import { CityLife } from './citylife.js';

let recastReady = null;
const UP = new THREE.Vector3(0, 1, 0);
const TINTS = [0x8a3b2e, 0x2f5a8a, 0x5d7a3a, 0x7a5a2e, 0x6a3a6a, 0x9a8a5a, 0x3a6a6a, 0xa86a3a];
const HAIR = [0x2a1a10, 0x6a4a2a, 0xb89060, 0x1a1a1a, 0x8a3a1a, 0xd8d0c0];
const GUARD = { tint: 0x2a3550, hair: 0x1a1a1a };

function townGeometry(world, town, colliders) {
  const pos = [], idx = [], R = town.r + 35, step = 2;
  const n = Math.ceil(2 * R / step) + 1, x0 = town.x - R, z0 = town.z - R;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = x0 + i * step, z = z0 + j * step; const w = world.water(x, z), y = world.sample(x, z); pos.push(x, w > y + 0.4 ? y - 3 : y, z); }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  const v = new THREE.Vector3(), q = new THREE.Quaternion();
  for (const b of colliders) {
    const [cx, cy, cz, hx, hy, hz, yaw] = b; q.setFromAxisAngle(UP, yaw);
    const base = pos.length / 3;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) { v.set(sx * hx, sy * hy, sz * hz).applyQuaternion(q); pos.push(cx + v.x, cy + v.y, cz + v.z); }
    // 8 corners: index = (sx>0)*4 + (sy>0)*2 + (sz>0)
    const f = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    for (const [a, b2, c, d] of f) idx.push(base + a, base + b2, base + c, base + a, base + c, base + d);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

class TownLife {
  constructor(sys, town, colliderBoxes) {
    this.sys = sys; this.town = town; this.npcs = []; this.ready = false;
    const t0 = performance.now();
    const { positions, indices } = townGeometry(sys.world, town, colliderBoxes);
    const cs = 0.35, ch = 0.25;
    const r = generateSoloNavMesh(positions, indices, { cs, ch, walkableSlopeAngle: 42, walkableHeight: Math.ceil(1.8 / ch), walkableClimb: Math.floor(0.55 / ch), walkableRadius: 1, maxEdgeLen: 24, minRegionArea: 12, mergeRegionArea: 40, detailSampleDist: 6, detailSampleMaxError: 0.5 });
    if (!r.success) { console.warn('navmesh failed', town.id, r.error); return; }
    this.navMesh = r.navMesh; this.query = new NavMeshQuery(this.navMesh);
    this.crowd = new Crowd(this.navMesh, { maxAgents: 48, maxAgentRadius: 0.6 });
    this.playerAgent = this.crowd.addAgent(this._snap(sys.playerPos()), { radius: 0.45, height: 1.7, maxSpeed: 0.01, maxAcceleration: 0.01, updateFlags: 0 });
    this.buildMs = performance.now() - t0;
    const low = sys.preset.name === 'low';
    const nVill = Math.min(low ? 6 : 14, Math.round((town.lots?.length || 6) * 0.45) + 2);
    const nGuard = ['market', 'citadel', 'frontier', 'port'].includes(town.kind) ? (low ? 2 : 4) : (town.kind === 'village' ? 1 : 0);
    for (let i = 0; i < nVill; i++) this._spawn('villager');
    for (let i = 0; i < nGuard; i++) this._spawn('guard');
    this.ready = true;
  }
  _snap(p) { const r = this.query.findClosestPoint(p); return r.success ? r.point : p; }
  _randPoint(center, radius) { const r = this.query.findRandomPointAroundCircle(center, radius); return r.success ? new THREE.Vector3(r.randomPoint.x, r.randomPoint.y, r.randomPoint.z) : null; }
  _spawn(role) {
    const S = this.sys, t = this.town, R = Math.random;
    const male = role === 'guard' || R() < 0.55;
    const human = S.humans.spawn(male ? 'johnny' : 'rook', role === 'guard' ? { tint: GUARD.tint, hair: GUARD.hair } : { tint: TINTS[(R() * TINTS.length) | 0], hair: HAIR[(R() * HAIR.length) | 0], scale: 0.94 + R() * 0.1 });
    if (role === 'guard') S.attachPistol(human);
    const p = this._randPoint(new THREE.Vector3(t.x, t.y ?? 0, t.z), t.r * 0.6) || new THREE.Vector3(t.x, t.y, t.z);
    const agent = this.crowd.addAgent(p, { radius: 0.35, height: 1.7, maxAcceleration: 6, maxSpeed: 1.4, collisionQueryRange: 3, pathOptimizationRange: 12, separationWeight: 1.5, updateFlags: 31 });
    S.scene.add(human.root);
    const npc = { role, human, agent, state: role === 'guard' ? 'patrol' : 'wander', wait: R() * 4, hp: role === 'guard' ? 120 : 60, yaw: R() * 6.28, pos: p.clone(), shootT: 1 + R(), seenT: 0, lastSeen: null, shout: 0, dead: false, deadT: 0 };
    human.root.position.copy(p);
    this.npcs.push(npc);
    return npc;
  }
  dispose() {
    for (const n of this.npcs) { this.sys.scene.remove(n.human.root); }
    this.npcs = []; this.crowd?.destroy?.(); this.query?.destroy?.(); this.navMesh?.destroy?.();
  }
  update(dt) {
    if (!this.ready) return;
    const S = this.sys, pp = S.playerPos(), t = this.town;
    this.playerAgent.teleport(this._snap(pp));
    const alarm = S.wanted > 0 && Math.hypot(pp.x - t.x, pp.z - t.z) < t.r + 60;
    for (const n of this.npcs) {
      if (n.dead) { n.deadT += dt; n.human.update(dt); continue; }
      const a = n.agent, ap = a.position(), av = a.velocity();
      n.pos.set(ap.x, ap.y, ap.z);
      const toP = new THREE.Vector3(pp.x - n.pos.x, 0, pp.z - n.pos.z), dP = toP.length();
      if (n.role === 'villager') this._villager(n, dt, alarm, dP, pp);
      else this._guard(n, dt, alarm, dP, pp, toP);
      const sp = Math.hypot(av.x, av.z);
      if (sp > 0.15 && n.state !== 'combat') n.yaw = lerpAngle(n.yaw, Math.atan2(av.x, av.z), Math.min(1, dt * 8));
      const H = n.human;
      if (!H.shot) {
        if (n.state === 'combat' && sp < 0.6) H.play('idle', 0.25);
        else if (sp < 0.12) H.play(n.talk ? 'talk' : 'idle', 0.35);
        else if (sp < 2.2) H.play('walk', 0.3, sp / 1.4);
        else H.play('run', 0.25, sp / 6.2);
      }
      H.root.position.copy(n.pos); H.root.quaternion.setFromAxisAngle(UP, n.yaw);
      // animation LOD: far NPCs update their skeleton less often
      const dc = S.camPos().distanceTo(n.pos);
      n.animAcc = (n.animAcc || 0) + dt;
      const every = dc < 30 ? 0 : dc < 70 ? 1 / 20 : 1 / 8;
      if (n.animAcc >= every) { H.update(n.animAcc); n.animAcc = 0; }
      H.root.visible = dc < 220;
    }
    this.crowd.update(dt);
  }
  _villager(n, dt, alarm, dP, pp) {
    const a = n.agent, t = this.town;
    if (n.state === 'chat' && !alarm) { n.talk = true; a.resetMoveTarget(); n.yaw = lerpAngle(n.yaw, Math.atan2(pp.x - n.pos.x, pp.z - n.pos.z), Math.min(1, dt * 5)); return; }
    if (alarm && n.state !== 'flee' && (dP < 35 || n.alerted)) {
      n.state = 'flee'; n.wait = 0; n.talk = false; a.updateParameters({ maxSpeed: 4.6, maxAcceleration: 12 });
      if (n.shout <= 0 && dP < 30) { n.shout = 6 + Math.random() * 6; this.sys.shout(n, ['Thief!', 'Guards! Guards!', 'Help! Someone stop her!', 'Run!'][Math.floor(Math.random() * 4)]); }
    }
    n.shout -= dt;
    if (n.state === 'flee') {
      n.wait -= dt;
      if (n.wait <= 0) {
        const away = new THREE.Vector3(n.pos.x - pp.x, 0, n.pos.z - pp.z).normalize().multiplyScalar(25).add(n.pos);
        const tgt = this._randPoint(away, 8); if (tgt) a.requestMoveTarget(tgt); n.wait = 2.5;
      }
      if (!alarm) { n.state = 'wander'; a.updateParameters({ maxSpeed: 1.4, maxAcceleration: 6 }); }
      return;
    }
    n.wait -= dt;
    const tgt = n.goal; const d = tgt ? Math.hypot(tgt.x - n.pos.x, tgt.z - n.pos.z) : 0;
    if (d < 0.9 || n.wait < -25) {
      if (n.wait <= 0) {
        if (!n.idleFor) { n.idleFor = 3 + Math.random() * 7; n.talk = Math.random() < 0.4; n.wait = n.idleFor; return; }
        n.idleFor = 0; n.talk = false;
        // next errand: a door, the plaza, a stall
        const h = t.lots?.length ? t.lots[(Math.random() * t.lots.length) | 0] : null;
        const c = h && Math.random() < 0.6 ? new THREE.Vector3(h.x + Math.sin(h.yaw) * (h.d / 2 + 2), t.y, h.z + Math.cos(h.yaw) * (h.d / 2 + 2)) : new THREE.Vector3(t.x, t.y, t.z);
        const p = this._randPoint(c, h ? 2 : 14); if (p) { a.requestMoveTarget(p); n.goal = p; } n.wait = 0;
      }
    }
  }
  _guard(n, dt, alarm, dP, pp, toP) {
    const a = n.agent, S = this.sys, t = this.town;
    const canSee = alarm && dP < 55 && S.lineOfSight(n.pos, pp);
    if (canSee) { n.seenT = 0; n.lastSeen = pp.clone(); S.spotted(); } else n.seenT += dt;
    if (alarm && (canSee || (n.lastSeen && n.seenT < 10))) {
      if (n.state !== 'combat') { n.state = 'combat'; n.human.setUpper('pistolAim'); a.updateParameters({ maxSpeed: 4.8, maxAcceleration: 14 }); if (Math.random() < 0.6) S.shout(n, ['Halt!', 'Stop right there!', 'Drop the loot!'][Math.floor(Math.random() * 3)]); }
      const goal = canSee ? pp : n.lastSeen;
      // keep a shooting distance of ~10-16 m, close in when sight is lost
      n.repath = (n.repath || 0) - dt;
      if (n.repath <= 0) {
        n.repath = 0.6;
        if (canSee && dP < 16 && dP > 7) a.resetMoveTarget();
        else { const p = this._snap(goal); a.requestMoveTarget(p); }
      }
      if (canSee) {
        n.yaw = lerpAngle(n.yaw, Math.atan2(toP.x, toP.z), Math.min(1, dt * 10));
        n.shootT -= dt;
        if (n.shootT <= 0 && dP < 40) { n.shootT = 0.7 + Math.random() * 0.9; S.shoot(n, pp, dP); }
      }
      return;
    }
    if (n.state === 'combat') { n.state = 'patrol'; n.human.setUpper(null); a.updateParameters({ maxSpeed: 1.4, maxAcceleration: 6 }); }
    n.wait -= dt;
    const tgt = n.goal; if (n.wait <= 0 && (!tgt || Math.hypot(tgt.x - n.pos.x, tgt.z - n.pos.z) < 1 || n.wait < -40)) {
      const p = this._randPoint(new THREE.Vector3(t.x, t.y, t.z), t.r * 0.75); if (p) { a.requestMoveTarget(p); n.goal = p; } n.wait = 4 + Math.random() * 6;
    }
  }
}
const lerpAngle = (a, b, t) => { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * t; };

export class NPCSystem {
  constructor({ scene, world, towns, humans, physics, preset, hooks }) {
    this.scene = scene; this.world = world; this.towns = towns; this.humans = humans; this.physics = physics; this.preset = preset;
    Object.assign(this, hooks);
    this.lives = new Map(); this.pending = null; this.wanted = 0;
  }
  static async create(opts) { if (!recastReady) recastReady = initRecast(); await recastReady; return new NPCSystem(opts); }
  all() { const out = []; for (const l of this.lives.values()) out.push(...l.npcs); return out; }
  update(dt, wanted) {
    this.wanted = wanted;
    const pp = this.playerPos();
    for (const t of this.world.towns) {
      const d = Math.hypot(pp.x - t.x, pp.z - t.z), has = this.lives.has(t.id);
      if (!has && t.city && d < t.r + 220) { this.lives.set(t.id, new CityLife(this, t, this.traffic?.())); continue; }
      if (!has && d < t.r + 220 && !this.pending) {
        // build one navmesh per frame at most (the heavy step)
        const col = this.towns.colliders.find(c => c.id === t.id);
        this.pending = t.id;
        setTimeout(() => { try { this.lives.set(t.id, new TownLife(this, t, col ? col.boxes : [])); } catch (e) { console.warn('town life', t.id, e); this.lives.set(t.id, { update() {}, npcs: [], dispose() {} }); } this.pending = null; }, 0);
      } else if (has && d > t.r + 420) { this.lives.get(t.id).dispose(); this.lives.delete(t.id); }
    }
    for (const l of this.lives.values()) l.update(dt);
  }
  nearestNPC(p, r) { let b = null, bd = r; for (const n of this.all()) { if (n.dead) continue; const d = n.pos.distanceTo(p); if (d < bd) { bd = d; b = n; } } return b; }
  damage(n, amount, from) {
    if (n.dead) return;
    n.hp -= amount;
    if (n.hp <= 0) { n.dead = true; n.human.setUpper(null); n.human.oneShot('death', { fade: 0.1 }); n.agent.resetMoveTarget(); n.agent.updateParameters({ maxSpeed: 0 }); this.onKill?.(n); return; }
    n.human.oneShot(Math.random() < 0.5 ? 'hitChest' : 'hitHead', { fade: 0.06 });
    n.alerted = true;
    this.onHurt?.(n);
  }
}
