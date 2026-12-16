// Wild creatures: lairs scattered through the wilds, away from towns, roads and water.
// Three species (CC-BY, see assets/credits.json): Magma Hound and Maw of the Void by Yury Misiyuk (Tim0),
// Troll by SJunior3d. Plus Grothmaw, the troll king, a named boss you mostly run from.
import * as THREE from 'three';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { loader } from './humans.js';
import { unifyMaterials } from '../core/pipeline.js';
import { TOWNS, BIOME } from '../world/layout.js';
import { rng } from '../core/geo.js';

// h: height (m), r: hit radius, hp, spd: walk/run (m/s), reach, dmg, cd: attack cooldown, aggro: sight radius, bounty
const SPECIES = {
  hound: { name: 'Magma Hound', url: 'models/monsters/hound.glb', h: 1.55, r: 0.75, hp: 90, walk: 2.2, run: 9.5, reach: 2.3, dmg: 9, cd: 1.1, aggro: 32, bounty: 35, pack: [2, 3],
    anim: { idle: 'Idle', walk: 'Walk' }, glow: 0xff5a14 },
  maw: { name: 'Maw of the Void', url: 'models/monsters/maw.glb', h: 2.7, r: 1.1, hp: 240, walk: 1.6, run: 6.2, reach: 3.0, dmg: 18, cd: 1.6, aggro: 26, bounty: 90, pack: [1, 2],
    anim: { idle: 'rigAction' } },
  troll: { name: 'Hill Troll', url: 'models/monsters/troll.glb', h: 4.0, r: 1.3, hp: 520, walk: 1.7, run: 6.8, reach: 4.0, dmg: 28, cd: 2.4, aggro: 40, bounty: 260, pack: [1, 1],
    anim: { idle: 'idle', walk: 'walk', run: 'run', attack: ['attack1', 'attack2'], hurt: 'take_damage', death: 'death' } },
};
const BOSS = { species: 'troll', name: 'Grothmaw', tag: 'King under the Hill', scale: 2.3, hp: 4200, run: 10.5, dmg: 45, reach: 8.5, cd: 2.0, aggro: 80, bounty: 2500 };
// which species a biome breeds
const BY_BIOME = {
  [BIOME.COAST]: ['hound', 'maw'], [BIOME.VALLEY]: ['hound', 'hound', 'maw'], [BIOME.DESERT]: ['hound', 'hound', 'troll'],
  [BIOME.FOREST]: ['maw', 'troll', 'hound'], [BIOME.ALPINE]: ['troll', 'troll', 'maw'], [BIOME.ASH]: ['hound', 'maw', 'troll'],
};
const ACTIVE_R = 230, DESPAWN_R = 300, LEASH = 95, RESPAWN = 240;
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);

export class Monsters {
  static async create(opts) { const m = new Monsters(opts); await m._load(); m._lairs(); return m; }
  constructor({ scene, world, towns, hooks }) {
    Object.assign(this, { scene, world, towns, hooks });
    this.proto = {}; this.live = []; this.lairs = []; this.t = 0; this.boss = null;
  }
  async _load() {
    await Promise.all(Object.entries(SPECIES).map(async ([k, S]) => {
      const g = await loader.loadAsync(S.url); unifyMaterials(g.scene);
      g.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      // measure the posed height once (bind-pose bounds of skinned meshes are meaningless)
      const mx = new THREE.AnimationMixer(g.scene), idle = g.animations.find(a => a.name === S.anim.idle) || g.animations[0];
      if (idle) mx.clipAction(idle).play(); mx.update(0.01); g.scene.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(g.scene, true); mx.stopAllAction();
      this.proto[k] = { scene: g.scene, clips: g.animations, k: S.h / Math.max(0.01, bb.max.y - bb.min.y), off: new THREE.Vector3(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2) };
    }));
  }
  // deterministic lairs across the wilds
  _lairs() {
    const W = this.world, R = rng(9137), half = 1950, pois = this.towns?.pois || [];
    const ok = (x, z) => {
      const y = W.sample(x, z); if (y < 1.5 || W.water(x, z) > y - 0.3) return false;
      if (W.maskAt(x, z, 0) > 0.02 || W.maskAt(x, z, 2) > 0.01) return false;
      for (const t of TOWNS) if (Math.hypot(x - t.x, z - t.z) < t.r + 170) return false;
      for (const p of pois) if (Math.hypot(x - p.x, z - p.z) < (p.r || 20) + 70) return false;
      for (const l of this.lairs) if (Math.hypot(x - l.x, z - l.z) < 190) return false;
      const n = W.normal ? W.normal(x, z, _v) : null; if (n && n.y < 0.82) return false;
      return true;
    };
    for (let i = 0; i < 3000 && this.lairs.length < 70; i++) {
      const x = (R() * 2 - 1) * half, z = (R() * 2 - 1) * half; if (!ok(x, z)) continue;
      const pool = BY_BIOME[W.biomeAt(x, z)] || ['hound']; const sp = pool[Math.floor(R() * pool.length)], S = SPECIES[sp];
      this.lairs.push({ x, z, species: sp, n: S.pack[0] + Math.floor(R() * (S.pack[1] - S.pack[0] + 1)), members: [], deadT: -1e9 });
    }
    // Grothmaw keeps to the high ash-and-rock country; pick the most remote valid lair-like spot there
    let best = null, bd = -1;
    for (let i = 0; i < 1500; i++) {
      const x = (R() * 2 - 1) * half, z = (R() * 2 - 1) * half; if (!ok(x, z)) continue;
      const b = W.biomeAt(x, z); if (b !== BIOME.ASH && b !== BIOME.ALPINE) continue;
      let dn = 1e9; for (const t of TOWNS) dn = Math.min(dn, Math.hypot(x - t.x, z - t.z));
      if (dn > bd) { bd = dn; best = { x, z }; }
    }
    if (best) this.lairs.push({ ...best, species: BOSS.species, boss: true, n: 1, members: [], deadT: -1e9 });
  }
  _spawn(lair, i) {
    const S = SPECIES[lair.species], P = this.proto[lair.species], B = lair.boss ? BOSS : null;
    const root = new THREE.Group(), model = skeletonClone(P.scene);
    const k = P.k * (B ? B.scale : 0.9 + Math.random() * 0.2);
    model.scale.setScalar(k); model.position.copy(P.off).multiplyScalar(k); root.add(model);
    // own materials so hit flashes stay per-creature
    const mats = []; model.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); mats.push(o.material); if (B) o.material.color?.multiplyScalar(0.8); } });
    const a = (i / lair.n) * Math.PI * 2 + Math.random(), d = lair.n > 1 ? 5 + Math.random() * 4 : 0;
    const pos = new THREE.Vector3(lair.x + Math.cos(a) * d, 0, lair.z + Math.sin(a) * d); pos.y = this.world.sample(pos.x, pos.z);
    const mixer = new THREE.AnimationMixer(model), acts = {};
    for (const [key, nm] of Object.entries(S.anim)) for (const n of [].concat(nm)) { const c = P.clips.find(c => c.name === n); if (c) (acts[key] ||= []).push(mixer.clipAction(c)); }
    const m = {
      monster: true, species: lair.species, S, B, lair, root, model, mats, mixer, acts, cur: null,
      pos, yaw: Math.random() * 6.28, hp: B ? B.hp : S.hp, maxHp: B ? B.hp : S.hp, dead: false, deadT: 0,
      height: S.h * (k / P.k), radius: S.r * (k / P.k), state: 'idle', t: Math.random() * 3, target: null, atkT: 0, hitT: 0, flashT: 0, lunge: 0, speed: 0, aggroT: 0, name: B ? B.name : S.name,
      run: B ? B.run : S.run, dmg: B ? B.dmg : S.dmg, reach: B ? B.reach : S.reach, cd: B ? B.cd : S.cd, aggro: B ? B.aggro : S.aggro, bounty: B ? B.bounty : S.bounty,
    };
    root.position.copy(pos); root.rotation.y = m.yaw; this.scene.add(root);
    this._play(m, 'idle'); mixer.update(Math.random() * 2);
    lair.members.push(m); this.live.push(m); if (B) this.boss = m;
    return m;
  }
  _play(m, key, fade = 0.25, once = false) {
    const list = m.acts[key] || (key === 'run' ? m.acts.walk : null) || m.acts.idle; if (!list) return;
    const a = list[Math.floor(Math.random() * list.length)]; if (m.cur === a && !once) return;
    a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat); a.clampWhenFinished = once; a.enabled = true; a.setEffectiveWeight(1).play();
    if (m.cur && m.cur !== a) m.cur.crossFadeTo(a, fade, false); m.cur = a; m.curKey = key;
  }
  _despawn(m) {
    this.scene.remove(m.root); m.mixer.stopAllAction(); for (const mt of m.mats) mt.dispose();
    m.lair.members.splice(m.lair.members.indexOf(m), 1); this.live.splice(this.live.indexOf(m), 1);
    if (m === this.boss) this.boss = null;
  }
  // ---------- API used by Game
  targets() { return this.live; }
  // story control over Grothmaw: relocate his lair, force a relentless chase, or send him home
  moveBoss(x, z) {
    const l = this.lairs.find(l => l.boss); if (!l) return;
    if (Math.hypot(l.x - x, l.z - z) < 1) return;
    for (const m of [...l.members]) this._despawn(m);
    l.x = x; l.z = z; l.deadT = -1e9;
    const H = this.hooks; if (H.moved) H.moved(this.lairs);
  }
  chase(m, { run, leash = true } = {}) { if (!m || m.dead) return; m.state = 'chase'; m.aggroT = leash ? 12 : 1e9; if (run) m.run = run; this.hooks.roar?.(m); }
  calm(m) { if (!m || m.dead) return; m.state = 'home'; m.aggroT = 0; m.run = m.B ? m.B.run : m.S.run; }
  nearest(p, r) { let b = null, bd = r; for (const m of this.live) { if (m.dead) continue; const d = Math.hypot(m.pos.x - p.x, m.pos.z - p.z) - m.radius; if (d < bd) { bd = d; b = m; } } return b; }
  damage(m, amt, from) {
    if (m.dead) return; m.hp -= amt; m.flashT = 0.12; m.aggroT = 25;
    if (m.state === 'idle' || m.state === 'wander' || m.state === 'home') { m.state = 'chase'; this.hooks.roar?.(m); }
    for (const o of m.lair.members) if (!o.dead && o.state !== 'chase') { o.state = 'chase'; o.aggroT = 25; } // the pack answers
    if (m.acts.hurt && Math.random() < 0.35 && m.state !== 'attack') { this._play(m, 'hurt', 0.08, true); m.hitT = 0.5; }
    else m.hitT = 0.12;
    if (m.hp <= 0) this._kill(m);
  }
  _kill(m) {
    m.dead = true; m.deadT = 0; m.state = 'dead';
    if (m.acts.death) this._play(m, 'death', 0.15, true); else m.mixer.timeScale = 0.25;
    m.lair.deadT = this.t; this.hooks.slain?.(m);
  }
  // ---------- per frame
  update(dt) {
    this.t += dt; const H = this.hooks, pp = H.playerPos(), car = H.car?.();
    // stream lairs in/out
    for (const l of this.lairs) {
      const d = Math.hypot(l.x - pp.x, l.z - pp.z);
      if (d < ACTIVE_R && !l.members.length && this.t - l.deadT > RESPAWN && this.proto[l.species]) for (let i = 0; i < l.n; i++) this._spawn(l, i);
      else if (d > DESPAWN_R && l.members.length) for (const m of [...l.members]) this._despawn(m);
    }
    const threats = []; let bossShow = null;
    for (const m of [...this.live]) {
      const toP = _v.set(pp.x - m.pos.x, 0, pp.z - m.pos.z), dP = toP.length();
      if (m.dead) {
        m.deadT += dt; m.mixer.update(dt);
        if (!m.acts.death) { m.root.rotation.z = Math.min(Math.PI / 2, m.deadT * 3); m.root.position.y = m.pos.y - Math.min(0.4, m.deadT * 0.3) * m.height * 0.3; }
        if (m.deadT > 6) { m.root.position.y -= dt * 0.25 * m.height; if (m.deadT > 10) { this._despawn(m); } }
        continue;
      }
      threats.push({ x: m.pos.x, z: m.pos.z, aggro: m.state === 'chase' || m.state === 'attack', boss: !!m.B });
      const dLair = Math.hypot(m.pos.x - m.lair.x, m.pos.z - m.lair.z), alive = H.alive();
      m.t -= dt; m.atkT -= dt; m.hitT -= dt; m.aggroT -= dt;
      // perception: sight radius, shorter if the player is crouched, longer if they are loud (driving)
      const sight = m.aggro * (H.crouched?.() ? 0.55 : 1) * (car ? 1.3 : 1);
      if ((m.state === 'idle' || m.state === 'wander') && alive && dP < sight) { m.state = 'chase'; m.aggroT = 12; H.roar?.(m); for (const o of m.lair.members) if (!o.dead) { o.state = 'chase'; o.aggroT = 12; } }
      if ((m.state === 'chase' || m.state === 'attack') && (!alive || (dLair > LEASH * (m.B ? 2.2 : 1) && m.aggroT < 0) || (dP > sight * 2.2 && m.aggroT < 0))) { m.state = 'home'; }
      let want = 0, face = null;
      if (m.hitT > 0) want = 0;
      else if (m.state === 'idle') { want = 0; if (m.t < 0) { m.state = 'wander'; m.t = 4 + Math.random() * 6; const a = Math.random() * 6.28, r = Math.random() * 18; m.target = new THREE.Vector3(m.lair.x + Math.cos(a) * r, 0, m.lair.z + Math.sin(a) * r); } }
      else if (m.state === 'wander') { const dx = m.target.x - m.pos.x, dz = m.target.z - m.pos.z; if (Math.hypot(dx, dz) < 1.5 || m.t < 0) { m.state = 'idle'; m.t = 2 + Math.random() * 5; } else { want = m.S.walk; face = Math.atan2(dx, dz); } }
      else if (m.state === 'home') { const dx = m.lair.x - m.pos.x, dz = m.lair.z - m.pos.z; if (Math.hypot(dx, dz) < 4) { m.state = 'idle'; m.t = 1; m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.5); } else { want = m.S.walk * 2.2; face = Math.atan2(dx, dz); } }
      else if (m.state === 'chase') {
        face = Math.atan2(toP.x, toP.z);
        const reach = m.reach + (car ? 1.2 : 0);
        if (dP < reach && m.atkT <= 0) { m.state = 'attack'; m.atkT = m.cd; m.strikeT = m.acts.attack ? 0.55 * (m.B ? 1.25 : 1) : 0.28; m.struck = false; this._play(m, 'attack', 0.12, true); if (!m.acts.attack) m.lunge = 0.35; H.growl?.(m); }
        else want = dP < reach * 0.8 ? 0 : m.run;
      } else if (m.state === 'attack') {
        face = Math.atan2(toP.x, toP.z); m.strikeT -= dt;
        if (!m.acts.attack && m.lunge > 0) { m.lunge -= dt; want = m.run * 1.4; }
        if (m.strikeT <= 0 && !m.struck) { m.struck = true; if (dP < m.reach + 1.2 + (car ? 1.5 : 0)) H.hurt(m.dmg * (0.85 + Math.random() * 0.3), m); }
        if (m.strikeT < -(m.acts.attack ? 0.6 : 0.25)) m.state = 'chase';
      }
      // turn + move on the heightfield (creatures never wade into deep water)
      if (face != null) { let da = face - m.yaw; da = Math.atan2(Math.sin(da), Math.cos(da)); m.yaw += da * Math.min(1, dt * (m.state === 'chase' ? 6 : 3)); }
      m.speed += (want - m.speed) * Math.min(1, dt * 4);
      if (m.speed > 0.05) {
        const nx = m.pos.x + Math.sin(m.yaw) * m.speed * dt, nz = m.pos.z + Math.cos(m.yaw) * m.speed * dt, ny = this.world.sample(nx, nz);
        if (this.world.water(nx, nz) < ny - 0.6 || m.state === 'chase') { m.pos.x = nx; m.pos.z = nz; }
      }
      // pushed out of the player (no overlap)
      if (dP < m.radius + 0.4 && dP > 1e-3) { const f = (m.radius + 0.4 - dP) / dP; m.pos.x -= toP.x * f; m.pos.z -= toP.z * f; }
      m.pos.y += (this.world.sample(m.pos.x, m.pos.z) - m.pos.y) * Math.min(1, dt * 12);
      // run over by the player's car
      if (car && car.speed > 7 && Math.hypot(car.pos.x - m.pos.x, car.pos.z - m.pos.z) < m.radius + 2) { const sp = car.speed; this.damage(m, sp * (m.B ? 3 : 9), null); H.rammed?.(m, sp); }
      // animation state from motion
      if (m.state !== 'attack' && m.hitT <= 0) {
        const key = m.speed > m.S.walk * 1.6 ? 'run' : m.speed > 0.3 ? 'walk' : 'idle'; this._play(m, key);
        const base = key === 'run' && !m.acts.run ? m.speed / (m.S.walk * 1.3) : key === 'walk' && m.acts.walk ? m.speed / m.S.walk : key === 'run' ? m.speed / m.S.run * 1.05 : 1;
        m.mixer.timeScale = m.acts.walk || key === 'idle' ? Math.max(0.6, Math.min(2.6, base)) : 1;
      } else m.mixer.timeScale = 1;
      // creatures without walk cycles (Maw) get a procedural lope: bob and lean
      const lope = !m.acts.walk && m.speed > 0.3 ? Math.abs(Math.sin(this.t * (4 + m.speed))) * 0.12 * m.height * Math.min(1, m.speed / 3) : 0;
      m.mixer.update(dt);
      m.root.position.set(m.pos.x, m.pos.y + lope, m.pos.z);
      m.root.quaternion.setFromAxisAngle(UP, m.yaw);
      if (!m.acts.walk) { _q.setFromAxisAngle(_v.set(1, 0, 0), Math.min(0.25, m.speed * 0.03) + (m.lunge > 0 ? 0.18 : 0)); m.root.quaternion.multiply(_q); }
      // hit flash
      if (m.flashT > 0 || m._fl) { m.flashT -= dt; const on = m.flashT > 0; m._fl = on; for (const mt of m.mats) if (mt.emissive) { mt.emissive.setRGB(on ? 0.9 : 0, on ? 0.15 : 0, on ? 0.1 : 0); mt.emissiveIntensity = on ? 1.5 : 1; } }
      // health bar for the creature in a fight with you
      if ((m.state === 'chase' || m.state === 'attack' || m.hp < m.maxHp) && dP < 70 && (!bossShow || m.B || dP < bossShow.d)) bossShow = { m, d: m.B ? -1 : dP };
    }
    H.threats?.(threats);
    if (bossShow) H.bar?.(bossShow.m.name, bossShow.m.hp / bossShow.m.maxHp, bossShow.m.B ? bossShow.m.B.tag : ''); else H.bar?.(null, null);
  }
}
