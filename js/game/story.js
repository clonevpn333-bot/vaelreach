// Story director: runs the chapters in script.js as plain async code. Every spoken line goes through
// audio.line(id) (voice/<id>.mp3 from the voice session; silent if missing) and the subtitle bar.
// Progress is saved per chapter (localStorage, failure-tolerant). ?chapter=c3 jumps to a chapter.
import * as THREE from 'three';
import { SPEAKERS, LINES, CHAPTERS } from './script.js';
import { SITES, TOWNS, CITY } from '../world/layout.js';
import { beam } from './races.js';

const KEY = 'vaelreach.save.v1';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } };
const save = (d) => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* private mode etc. */ } };
const town = (id) => TOWNS.find(t => t.id === id);
const ORDER = CHAPTERS.map(c => c.id);
class Abort extends Error {}

export class Story {
  constructor(game, { chapter = null, enabled = true } = {}) {
    this.g = game; this.t = 0; this.waits = []; this.npcs = {}; this.flags = {}; this.epoch = 0;
    this.beam = beam(0xffc23a, 3.5, 140); this.beam.visible = false; game.scene.add(this.beam);
    this.marker = { x: 0, z: 0, color: '#ffc23a', size: 6, edge: true, ring: false };
    this.pins = [];
    const s = load();
    this.ch = chapter || s?.ch || 'prologue';
    this.enabled = enabled;
  }
  // ---------- tiny coroutine kit (driven by update) ----------
  until(fn) { const ep = this.epoch; return new Promise((res, rej) => this.waits.push({ fn, res, rej, ep })); }
  wait(s) { const t = this.t + s; return this.until(() => this.t >= t); }
  _check() { if (this.aborted) throw new Abort(); }
  update(dt) {
    if (!this.enabled) return;
    this.t += dt;
    for (let i = this.waits.length - 1; i >= 0; i--) {
      const w = this.waits[i];
      if (w.ep !== this.epoch) { this.waits.splice(i, 1); w.rej(new Abort()); continue; }
      let ok = false; try { ok = w.fn(); } catch (e) { ok = false; }
      if (ok) { this.waits.splice(i, 1); w.res(); }
    }
    this.beam.userData.mat.uniforms.uTime.value += dt;
    for (const n of Object.values(this.npcs)) { n.h.update(dt); const p = this.g.player.position, d = Math.hypot(p.x - n.h.root.position.x, p.z - n.h.root.position.z); if (d < 14) { const y = Math.atan2(p.x - n.h.root.position.x, p.z - n.h.root.position.z); n.h.root.rotation.y += Math.atan2(Math.sin(y - n.h.root.rotation.y), Math.cos(y - n.h.root.rotation.y)) * Math.min(1, dt * 3); } }
    this.tick?.(dt);
  }
  // ---------- helpers ----------
  async say(id) {
    const L = LINES[id]; if (!L) return; const S = SPEAKERS[L.who] || { name: L.who, color: '#fff' };
    const est = 1.2 + L.text.split(/\s+/).length * 0.33;
    const npc = Object.values(this.npcs).find(n => n.who === L.who);
    if (npc) npc.h.play('talk', 0.3);
    this.g.hud.say(S.name, L.text, S.color, est + 0.5);
    const v = await this.g.audio.line(id).catch(() => null);
    await this.wait(v?.duration ? v.duration + 0.25 : est);
    if (npc) npc.h.play('idle', 0.4);
  }
  async lines(...ids) { for (const id of ids) await this.say(id); }
  objective(text) { this.g.hud.objective(text); }
  point(x, z, show = true) {
    const H = this.g.hud.markers, i = H.indexOf(this.marker);
    if (!show) { this.beam.visible = false; if (i >= 0) H.splice(i, 1); this.g.hud.waypoint = null; return; }
    this.beam.position.set(x, this.g.world.sample(x, z), z); this.beam.visible = true;
    this.marker.x = x; this.marker.z = z; if (i < 0) H.push(this.marker);
    this.g.hud.waypoint = { x, z };
  }
  // walk/drive to a place
  async goTo(text, x, z, r = 10) {
    this.objective(text); this.point(x, z);
    await this.until(() => Math.hypot(this.g.player.position.x - x, this.g.player.position.z - z) < r);
    this.point(0, 0, false);
  }
  npc(key, who, body, look, x, z, yaw = 0) {
    if (this.npcs[key]) return this.npcs[key];
    const h = this.g.humans.spawn(body, look); h.root.position.set(x, this.g.world.sample(x, z), z); h.root.rotation.y = yaw; h.play('idle', 0);
    this.g.scene.add(h.root); return (this.npcs[key] = { h, who });
  }
  dropNpc(key) { const n = this.npcs[key]; if (!n) return; this.g.scene.remove(n.h.root); delete this.npcs[key]; }
  chapterCard(id) { const c = CHAPTERS.find(c => c.id === id); if (c) this.g.hud.announce(c.title, c.name, 4); }
  setChapter(id) { this.ch = id; save({ ch: id }); this.g.flags = { ...(this.g.flags || {}), dragon: ORDER.indexOf(id) >= ORDER.indexOf('c6') }; if (this.g.dragon) this.g.dragon.unlocked = this.g.flags.dragon; }
  checkpoint(id) {
    const B = town('brightwater');
    return { prologue: [SITES.start.x, SITES.start.z], c1: [B.x + 20, B.z + 30], c2: [B.x + 20, B.z + 30], c3: [B.x + 10, B.z + B.r + 30], c4: [SITES.lair.x - 70, SITES.lair.z + 50], c5: [SITES.shrine.x + 12, SITES.shrine.z + 14], c6: [SITES.shrine.x + 12, SITES.shrine.z + 14], c7: [CITY.x - CITY.half - 160, CITY.z + 20], c8: [CITY.x - CITY.half - 260, CITY.z + 60], epilogue: [SITES.shrine.x + 12, SITES.shrine.z + 14] }[id];
  }
  // ---------- entry ----------
  async begin(teleport) {
    if (!this.enabled) return;
    if (teleport && this.ch !== 'prologue') { const [x, z] = this.checkpoint(this.ch); this.g.player.teleport(new THREE.Vector3(x, this.g.world.sample(x, z) + 0.5, z)); }
    this.run(this.ch);
  }
  async run(id) {
    this.epoch++; this.aborted = false; this.tick = null; this.setChapter(id);
    const [cx, cz] = this.checkpoint(id); this.g.respawnAt = new THREE.Vector3(cx, this.g.world.sample(cx, cz) + 0.5, cz);
    const ep = this.epoch;
    try {
      const next = await this['_' + id]();
      if (ep === this.epoch && next) this.run(next);
    } catch (e) { if (!(e instanceof Abort)) console.warn('story', e); }
  }
  restartChapter() { this.cleanup(); this.run(this.ch); }
  cleanup() {
    this.epoch++; this.point(0, 0, false); this.objective(''); this.tick = null;
    for (const p of this.pins) { const i = this.g.hud.markers.indexOf(p); if (i >= 0) this.g.hud.markers.splice(i, 1); } this.pins = [];
    this._hunters?.forEach(h => { h.c.keep = false; h.c.driver = null; }); this._hunters = null;
    this.usable = null; this.talkHook = null; this.g.weather?.setMode('auto');
  }
  // ---------- hooks from Game ----------
  interact(p) { const u = this.usable; if (u && Math.hypot(p.x - u.x, p.z - u.z) < (u.r || 3)) return { best: u, kind: 'story' }; return null; }
  use(u) { if (u.onUse) { u.onUse(); return; } this.usable = null; u.done = true; }
  talkOptions(n) { return this.talkHook ? this.talkHook(n) : []; }
  onChest(c) { if (c.flute) { c.flute = false; this.flutes = (this.flutes || 0) + 1; const i = this.pins.indexOf(c.pin); if (i >= 0) { this.pins.splice(i, 1); const j = this.g.hud.markers.indexOf(c.pin); if (j >= 0) this.g.hud.markers.splice(j, 1); } } }
  onWanted(level) { this.wantedEvt = level; }
  raceStart(r) { if (this.ch === 'c1' && r.id === 'canyon') { r.laps = 3; this.raceOn = r; } }
  raceEnd(r, place) { if (this.raceOn === r) { this.raceResult = place; this.raceOn = null; } }
  onDeath() { if (['c3', 'c4'].includes(this.ch)) this.restartLater = true; }

  // ================= chapters =================
  async _prologue() {
    this.chapterCard('prologue');
    this.npc('ilsa', 'ILSA', 'rook', { tint: 0x4a5a3a, hair: 0xc8c8c0, skin: 0xe8c8b0, scale: 0.93 }, SITES.hut.x, SITES.hut.z, Math.PI);
    await this.wait(2.5); await this.say('p_wake1');
    await this.goTo('Climb up to the cliff-top hut', SITES.hut.x, SITES.hut.z, 9);
    await this.lines('p_ilsa1', 'p_ilsa2', 'p_ilsa3', 'p_rook1', 'p_ilsa4');
    return 'c1';
  }
  async _c1() {
    this.chapterCard('c1'); const B = town('brightwater');
    const jx = B.x + 8, jz = B.z + 6;
    this.npc('jax', 'JAX', 'johnny', { tint: 0x2f6fb0, hair: 0x6a4a2a }, jx, jz, 0);
    await this.goTo('Find Jax in Brightwater', jx, jz, 5);
    await this.lines('c1_jax1', 'c1_rook1');
    const race = this.g.races.list.find(r => r.id === 'canyon');
    for (;;) {
      this.raceResult = undefined;
      this.objective('Drive to the Canyon Run start (pink beam) and press E');
      this.point(race.start.x, race.start.z);
      await this.until(() => this.raceOn); this.point(0, 0, false); this.objective('Win the Canyon Run (3 laps)');
      await this.until(() => this.g.races.active && this.g.races.active.t > 0); await this.say('c1_go');
      let saidLead = false, saidBehind = false;
      this.tick = () => {
        const A = this.g.races.active; if (!A || A.t < 25) return;
        if (!saidLead && A.pos > 1) { saidLead = true; this.say('c1_jaxlead'); }
        else if (!saidBehind && A.pos === 1 && A.t > 40) { saidBehind = true; this.say('c1_jaxbehind'); }
      };
      await this.until(() => this.raceResult !== undefined); this.tick = null;
      if (this.raceResult === 1) { await this.say('c1_win'); return 'c2'; }
      await this.say('c1_lose');
    }
  }
  async _c2() {
    this.chapterCard('c2'); const B = town('brightwater'), towns = this.g.towns;
    const mx = B.x - 6, mz = B.z + 4;
    this.npc('mara', 'MARA', 'rook', { tint: 0x6a2a4a, hair: 0x2a1a14 }, mx, mz, 0);
    await this.goTo('Meet Mara by the Brightwater well', mx, mz, 5);
    await this.lines('c2_mara1', 'c2_rook1');
    // three indoor chests in Brightwater, far apart
    const pick = [];
    const cand = towns.chests.filter(c => c.town === 'brightwater').sort((a, b) => Math.hypot(a.x - mx, a.z - mz) - Math.hypot(b.x - mx, b.z - mz));
    for (const c of cand) { if (Math.hypot(c.x - mx, c.z - mz) < 25 || pick.some(o => Math.hypot(o.x - c.x, o.z - c.z) < 45)) continue; pick.push(c); if (pick.length === 3) break; }
    for (const c of cand) { if (pick.length >= 3) break; if (!pick.includes(c)) pick.push(c); }
    for (const c of pick) { c.open = false; c.flute = true; c.pin = { x: c.x, z: c.z, color: '#ff8ab0', size: 5, edge: true }; this.pins.push(c.pin); this.g.hud.markers.push(c.pin); }
    towns._dirty = true; this.flutes = 0; this.wantedEvt = 0; let spotted = false, lost = false, got = 0;
    for (;;) {
      this.objective(`Steal the Wyrm Flute pieces (${this.flutes}/3) · crouch (X) and stay unseen`);
      await this.until(() => this.flutes > got || (this.wantedEvt && !spotted) || (spotted && !lost && this.g.state.wanted === 0));
      if (this.wantedEvt && !spotted) { spotted = true; this.say('c2_spot1'); continue; }
      if (spotted && !lost && this.g.state.wanted === 0) { lost = true; this.say('c2_lost'); continue; }
      got = this.flutes; await this.say(['c2_piece1', 'c2_piece2', 'c2_piece3'][got - 1]);
      if (got >= 3) break;
    }
    this.objective('Get out of Brightwater');
    await this.until(() => Math.hypot(this.g.player.position.x - B.x, this.g.player.position.z - B.z) > B.r + 40);
    return 'c3';
  }
  async _c3() {
    this.chapterCard('c3'); const g = this.g;
    await this.lines('c3_corv1', 'c3_voss1');
    g.raiseWanted(3, 'Ashguard hunters are after you!');
    this.objective('Escape the hunters and reach the ash gorge');
    this.point(SITES.lair.x, SITES.lair.z);
    this._hunters = [];
    let firstShot = false, inRange = false, lostT = 0;
    const spawnHunter = (k) => {
      const p = g.player.position, back = g.car ? g.car.yaw + Math.PI : g.cam.yaw;
      const x = p.x + Math.sin(back) * 110 + k * 8, z = p.z + Math.cos(back) * 110;
      const c = g.vehicles.spawn(['w201', 'rs5'][k % 2], new THREE.Vector3(x, g.world.sample(x, z), z), back + Math.PI, { keep: true, owner: 'hunters' });
      c.driver = 'hunter'; c.hp = 160; return { c, shotT: 1 + k, stuck: 0 };
    };
    this._hunters.push(spawnHunter(0), spawnHunter(1));
    this.tick = (dt) => {
      const p = g.player.position;
      for (const H of this._hunters || []) {
        const c = H.c; if (c.hp <= 0) { c.driver = null; continue; }
        const dx = p.x - c.pos.x, dz = p.z - c.pos.z, d = Math.hypot(dx, dz);
        if (d > 320) { g.vehicles.despawn(c); Object.assign(H, spawnHunter(this._hunters.indexOf(H))); continue; }
        // pursuit steering (car right = (-fz, fx))
        const fx = c.fwd.x, fz = c.fwd.z, rx = -fz, rz = fx;
        const lat = (dx * rx + dz * rz) / Math.max(1, d), ahead = (dx * fx + dz * fz) / Math.max(1, d);
        c.ctl.s = THREE.MathUtils.clamp(lat * 2.2, -1, 1); c.ctl.f = d > 18 ? 1 : 0.2; c.ctl.b = d < 10 && c.speed > 6 ? 1 : 0; c.ctl.h = 0;
        if (ahead < -0.2 && d > 15) c.ctl.s = lat >= 0 ? 1 : -1;
        if (c.speed < 1 && c.ctl.f > 0.5) { H.stuck += dt; if (H.stuck > 3) { c.ctl.f = -1; c.ctl.s *= -1; if (H.stuck > 5) H.stuck = 0; } } else H.stuck = 0;
        // gunmen lean out and fire
        H.shotT -= dt;
        if (d < 55 && H.shotT <= 0 && g.lineOfSight(c.pos, p)) {
          H.shotT = 0.7 + Math.random() * 0.8; g.hunterShoot(c.pos, d);
          if (!firstShot) { firstShot = true; this.say('c3_rook1'); }
          else if (Math.random() < 0.08) this.say('c3_guard2');
        }
        if (d < 60 && !inRange) { inRange = true; this.say('c3_guard1'); }
      }
      const near = (this._hunters || []).some(H => H.c.hp > 0 && H.c.pos.distanceTo(p) < 140);
      if (!near && inRange) { lostT += dt; if (lostT > 6) { inRange = false; lostT = 0; this.say('c3_guard3'); } } else lostT = 0;
    };
    await this.until(() => Math.hypot(g.player.position.x - SITES.lair.x, g.player.position.z - SITES.lair.z) < 70 || this.restartLater);
    if (this.restartLater) { this.restartLater = false; this.cleanup(); return 'c3'; }
    this.tick = null; for (const H of this._hunters) { H.c.driver = null; H.c.keep = false; } this._hunters = null;
    this.point(0, 0, false);
    await this.say('c3_voss2');
    return 'c4';
  }
  async _c4() {
    this.chapterCard('c4'); const g = this.g;
    g.state.wanted = 0;
    await this.until(() => g.monsters); const M = g.monsters;
    M.moveBoss(SITES.lair.x, SITES.lair.z);
    await this.until(() => M.boss); const boss = M.boss;
    await this.say('c4_rook1');
    M.chase(boss, { run: 7.1, leash: false });
    this.say('c4_corv1');
    await this.wait(2.5); this.say('c4_rook2');
    this.objective('RUN! Up the gorge to the Wyrm Shrine'); this.point(SITES.shrine.x, SITES.shrine.z);
    this.tick = () => { const d = boss.pos.distanceTo(g.player.position); if (!boss.dead && d < 45) g.cam.shake = Math.max(g.cam.shake, (45 - d) / 45 * 0.5); };
    await this.until(() => Math.hypot(g.player.position.x - SITES.shrine.x, g.player.position.z - SITES.shrine.z) < 32 || this.restartLater);
    this.tick = null;
    if (this.restartLater) { this.restartLater = false; M.calm(boss); await this.wait(3); return 'c4'; }
    M.calm(boss); this.point(0, 0, false);
    await this.say('c4_rook3');
    return 'c5';
  }
  async _c5() {
    this.chapterCard('c5'); const g = this.g;
    this.usable = { x: SITES.shrine.x, z: SITES.shrine.z, r: 6, label: 'Play the Wyrm Flute' };
    this.objective('Play the Wyrm Flute at the shrine'); this.point(SITES.shrine.x, SITES.shrine.z);
    await this.until(() => this.usable?.done || !this.usable); this.point(0, 0, false);
    g.player.human.oneShot('interact', { fade: 0.1 });
    await this.say('c5_ilsa1');
    await this.until(() => g.dragon);
    g.dragon.call(g.player.position, g.cam.yaw);
    await this.until(() => g.dragon.state === 'waiting');
    await this.lines('c5_seren1', 'c5_rook1', 'c5_seren2');
    g.dragon.unlocked = true;
    this.objective('Climb onto Seren (E)');
    await this.until(() => g.dragon.state === 'ridden');
    return 'c6';
  }
  async _c6() {
    this.chapterCard('c6'); const g = this.g, D = g.dragon;
    if (!D || D.state !== 'ridden') { this.objective('Whistle for Seren (G) and climb on (E)'); await this.until(() => g.dragon?.state === 'ridden'); }
    await this.say('c6_seren1');
    // mist rings over the great falls and the high lake
    const pts = [[140, -860, 55], [150, -930, 75], [160, -1000, 95], [130, -1080, 110], [80, -1170, 120], [60, -1270, 115], [130, -1340, 105], [210, -1260, 95]];
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xbff4ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    const rings = pts.map(([x, z, h], i) => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(10, 0.9, 10, 40), ringMat.clone()); m.position.set(x, g.world.sample(x, z) + h, z);
      const nx = pts[Math.min(pts.length - 1, i + 1)], pv = pts[Math.max(0, i - 1)]; m.rotation.y = Math.atan2(nx[0] - pv[0], nx[1] - pv[1]);
      m.visible = i === 0; g.scene.add(m); return m;
    });
    for (let i = 0; i < rings.length; i++) {
      const R = rings[i]; R.visible = true; R.material.color.set(0xfff2a0); if (rings[i + 1]) rings[i + 1].visible = true;
      this.objective(`Fly through the mist rings (${i}/${rings.length})`); this.point(R.position.x, R.position.z);
      await this.until(() => g.dragon.pos.distanceTo(R.position) < 11);
      g.audio.play('coins', R.position, 0.8); g.scene.remove(R);
    }
    this.point(0, 0, false);
    await this.say('c6_seren2');
    // Ashguard's watchtowers
    const A = town('ashguard'), stone = new THREE.MeshStandardMaterial({ color: 0x7a7266, roughness: 0.9 }), roofM = new THREE.MeshStandardMaterial({ color: 0x5a2a22, roughness: 0.8 });
    const towers = [0, 1, 2, 3].map(k => {
      const a = k * Math.PI / 2 + 0.6, x = A.x + Math.sin(a) * A.r * 0.8, z = A.z + Math.cos(a) * A.r * 0.8, y = g.world.sample(x, z);
      const grp = new THREE.Group(); const body = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.4, 22, 14), stone); body.position.y = 11; body.castShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(5, 6, 14), roofM); roof.position.y = 25; roof.castShadow = true; grp.add(body, roof); grp.position.set(x, y, z); g.scene.add(grp);
      const pin = { x, z, color: '#ff6a3a', size: 6, edge: true }; this.pins.push(pin); g.hud.markers.push(pin);
      return { pos: new THREE.Vector3(x, y + 14, z), grp, roof, hp: 60, pin, done: false };
    });
    let burnt = 0, warned = false;
    for (const t of towers) {
      t.onBurn = () => {
        burnt++; t.roof.material = t.roof.material.clone(); t.roof.material.color.set(0x111111); t.roof.scale.set(0.8, 0.5, 0.8);
        const i = g.hud.markers.indexOf(t.pin); if (i >= 0) g.hud.markers.splice(i, 1);
        t.fire = true; g.hud.toast('Watchtower ablaze!'); g.audio.play('roar', t.pos, 1);
      };
      D.burnables.push(t);
    }
    this.tick = (dt) => {
      for (const t of towers) if (t.fire && Math.random() < 0.5) D.flames.emit(t.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 5, 8 + Math.random() * 4, (Math.random() - 0.5) * 5)), new THREE.Vector3((Math.random() - 0.5) * 3, 6 + Math.random() * 5, (Math.random() - 0.5) * 3), 1.2 + Math.random());
      if (!warned && g.dragon.pos.distanceTo(new THREE.Vector3(A.x, g.dragon.pos.y, A.z)) < 420) { warned = true; this.say('c6_voss1'); g.raiseWanted(3); }
    };
    for (;;) { this.objective(`Burn Ashguard's watchtowers (${burnt}/4) · hold F or LMB to breathe fire`); const b = burnt; await this.until(() => burnt > b); if (burnt >= 4) break; }
    await this.say('c6_seren3');
    // the giant wakes in the citadel, heart-stone ablaze
    await this.until(() => g.monsters); const M = g.monsters; M.moveBoss(A.x, A.z);
    this.objective('Grothmaw stirs in the Ashguard citadel'); this.point(A.x, A.z);
    await this.until(() => M.boss); this.point(0, 0, false); const boss = M.boss; M.chase(boss, { leash: false });
    // the heart-stone: a pulsing ember in his chest; fire on it bites much harder
    const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(boss.height * 0.07, 1), new THREE.MeshBasicMaterial({ color: 0xff7a2a, toneMapped: false }));
    const hl = new THREE.PointLight(0xff6a20, 300, boss.height * 2.5, 2); heart.add(hl); g.scene.add(heart);
    const towerTick = this.tick, hp0 = boss.hp; let last = boss.hp;
    D.burnables.push({ pos: heart.position, hp: 1e9, done: false, onHit: () => M.damage(boss, 40, g.player) });
    this.tick = (dt) => {
      towerTick(dt);
      const f = boss.radius * 0.55;
      heart.position.set(boss.pos.x + Math.sin(boss.yaw) * f, boss.pos.y + boss.height * 0.62, boss.pos.z + Math.cos(boss.yaw) * f);
      const pulse = 0.75 + 0.25 * Math.sin(this.t * 6); heart.scale.setScalar(pulse * (1 + (1 - boss.hp / hp0)));
      hl.intensity = (200 + 500 * pulse) * (boss.hp < last ? 2 : 1); last = boss.hp; heart.visible = !boss.dead;
    };
    this.objective('Strike the glowing heart-stone in Grothmaw\'s chest · breathe fire on it');
    let saidCorv = false;
    await this.until(() => { if (!saidCorv && boss.hp < boss.maxHp * 0.5) { saidCorv = true; this.say('c6_corv1'); } return boss.dead; });
    this.tick = null; g.state.wanted = 0; g.scene.remove(heart);
    await this.wait(2); await this.say('c6_win');
    return 'c7';
  }
  // pursuit cars with gunmen (shared by the Ironhaven escape)
  _hunt(models, onFirst) {
    const g = this.g; let first = false;
    const spawn = (k) => {
      const p = g.player.position, back = g.car ? g.car.yaw + Math.PI : g.cam.yaw;
      const x = p.x + Math.sin(back) * 110 + k * 8, z = p.z + Math.cos(back) * 110;
      const c = g.vehicles.spawn(models[k % models.length], new THREE.Vector3(x, g.world.sample(x, z), z), back + Math.PI, { keep: true, owner: 'hunters' });
      c.driver = 'hunter'; c.hp = 160; return { c, shotT: 1 + k, stuck: 0 };
    };
    this._hunters = [spawn(0), spawn(1)];
    return (dt) => {
      const p = g.player.position;
      for (const H of this._hunters || []) {
        const c = H.c; if (c.hp <= 0) { c.driver = null; continue; }
        const dx = p.x - c.pos.x, dz = p.z - c.pos.z, d = Math.hypot(dx, dz);
        if (d > 320) { g.vehicles.despawn(c); Object.assign(H, spawn(this._hunters.indexOf(H))); continue; }
        const fx = c.fwd.x, fz = c.fwd.z, rx = -fz, rz = fx;
        const lat = (dx * rx + dz * rz) / Math.max(1, d), ahead = (dx * fx + dz * fz) / Math.max(1, d);
        c.ctl.s = THREE.MathUtils.clamp(lat * 2.2, -1, 1); c.ctl.f = d > 18 ? 1 : 0.2; c.ctl.b = d < 10 && c.speed > 6 ? 1 : 0; c.ctl.h = 0;
        if (ahead < -0.2 && d > 15) c.ctl.s = lat >= 0 ? 1 : -1;
        if (c.speed < 1 && c.ctl.f > 0.5) { H.stuck += dt; if (H.stuck > 3) { c.ctl.f = -1; c.ctl.s *= -1; if (H.stuck > 5) H.stuck = 0; } } else H.stuck = 0;
        H.shotT -= dt;
        if (d < 55 && H.shotT <= 0 && g.lineOfSight(c.pos, p)) { H.shotT = 0.7 + Math.random() * 0.8; g.hunterShoot(c.pos, d); if (!first) { first = true; onFirst?.(); } }
      }
    };
  }
  _endHunt() { for (const H of this._hunters || []) { H.c.driver = null; H.c.keep = false; } this._hunters = null; }
  async _c7() {
    this.chapterCard('c7'); const g = this.g, W = g.world, C = CITY;
    g.weather?.setMode('rain');
    await this.lines('c7_seren1', 'c7_rook1', 'c7_seren2');
    // into the city: on foot or by car (Seren will not fly over the guns)
    const gate = C.gates.ironhaven;
    this.objective('Get to Ironhaven · Seren will not fly over the city\'s guns'); this.point(gate.x, gate.z);
    let warned = false;
    await this.until(() => {
      const p = g.player.position, d = Math.hypot(p.x - C.x, p.z - C.z);
      if (g.dragon?.state === 'ridden' && d < C.half + 260 && !warned) { warned = true; this.objective('Land outside the city and go in on foot or by car'); }
      return d < C.half + 20 && g.dragon?.state !== 'ridden';
    });
    this.point(0, 0, false); await this.say('c7_arrive');
    // Tamsin at the anvil monument in the Guild Hall square
    const plaza = W.city.blocks.find(b => b.type === 'plaza'), tx = (plaza.x0 + plaza.x1) / 2 + 5, tz = (plaza.z0 + plaza.z1) / 2 + 14;
    this.npc('tamsin', 'TAMSIN', 'rook', { tint: 0x5a3a2a, hair: 0x8a2a1a, skin: 0xe0b89a }, tx, tz, Math.PI);
    await this.goTo('Meet Tamsin Reyes by the anvil monument, Guild Hall square', tx, tz, 5);
    await this.lines('c7_tam1', 'c7_rook2', 'c7_tam2', 'c7_tam3', 'c7_rook3', 'c7_tam4', 'c7_rook4', 'c7_tam5');
    // Foreman Brask walks his rounds on the avenue sidewalks
    const y = W.city.y + 0.17, a = C.avenue + 1.7, route = [[C.x - a, C.z - 150], [C.x - a, C.z + 150], [C.x + a, C.z + 150], [C.x + a, C.z - 150]];
    const B = this.npc('brask', 'BRASK', 'johnny', { tint: 0x3a2e24, hair: 0x2a2a2a, scale: 1.06 }, route[0][0], route[0][1], 0);
    let leg = 0, tt = 0, sealed = false;
    const pin = { x: route[0][0], z: route[0][1], color: '#ffd23a', size: 5, edge: true }; this.pins.push(pin); g.hud.markers.push(pin);
    const brask = { x: 0, z: 0, r: 2.6, label: 'Talk to Foreman Brask', pos: B.h.root.position, male: true, job: 'clerk' };
    const giveSeal = (how) => { sealed = true; this.usable = null; const i = g.hud.markers.indexOf(pin); if (i >= 0) g.hud.markers.splice(i, 1); g.hud.toast('Guild seal acquired'); this.sealHow = how; };
    brask.onUse = () => g.dialog.show({ name: 'Foreman Brask', role: 'Guild foreman', color: '#c8b48a', text: 'Keep walking, sparrow. Guild business only on this avenue.', options: [
      { label: 'Forty gold says you lost your seal today.', disabled: g.state.gold < 40, note: g.state.gold < 40 ? 'not enough gold' : '40 gold', run: () => { g.state.gold -= 40; g.audio.play('coins', B.h.root.position, 0.5); giveSeal('bribe'); this.say('c7_brask2'); return null; } },
      { label: 'Hand it over, or you will not see your next shift.', note: 'threaten', run: () => { giveSeal('threat'); this.say('c7_brask3'); g.raiseWanted(1, 'Brask is calling the Wardens'); return null; } },
      { label: 'Never mind.', run: () => null },
    ] });
    this.usable = brask;
    this.tick = (dt) => {
      const h = B.h, p0 = route[leg], p1 = route[(leg + 1) % 4], L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const talking = g.dialog.isOpen && g.talkingTo === brask;
      if (!sealed || Math.hypot(g.player.position.x - h.root.position.x, g.player.position.z - h.root.position.z) > 3) {
        if (!talking) { tt += dt * 1.3 / L; if (tt >= 1) { tt = 0; leg = (leg + 1) % 4; } }
      }
      const x = p0[0] + (p1[0] - p0[0]) * tt, z = p0[1] + (p1[1] - p0[1]) * tt;
      h.root.position.set(x, y, z); if (!talking) h.root.rotation.y = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
      h.play(talking ? 'talk' : 'walk', 0.3);
      brask.x = x; brask.z = z; pin.x = x; pin.z = z;
      if (!sealed && g.dialog.isOpen) g.talkingTo = brask;
      // a crouched approach from behind lifts the seal without a word
      const P = g.player, dx = P.position.x - x, dz = P.position.z - z, behind = Math.sin(h.root.rotation.y) * dx + Math.cos(h.root.rotation.y) * dz < -0.2;
      brask.label = P.crouch && behind ? 'Lift the Guild seal' : 'Talk to Foreman Brask';
      if (P.crouch && behind) brask.onUseSneak = true; else brask.onUseSneak = false;
    };
    const talk = brask.onUse;
    brask.onUse = () => {
      if (brask.onUseSneak) { if (Math.random() < 0.8) { giveSeal('stealth'); g.audio.play('coins', B.h.root.position, 0.3); } else { giveSeal('caught'); this.say('c7_brask4'); g.raiseWanted(2, 'Brask saw you'); } return; }
      g.talkingTo = { pos: B.h.root.position, dead: false, state: 'chat' }; talk();
    };
    this.objective('Get Foreman Brask\'s Guild seal · talk to him (E), or crouch (X) and lift it from behind');
    await this.until(() => sealed);
    await this.wait(1.2); await this.say('c7_rook5');
    this.tick = null; const bh = B.h;
    setTimeout(() => { if (this.npcs.brask?.h === bh) this.dropNpc('brask'); }, 20000);
    // the night gate of Foundry Seven
    const F = W.city.blocks.find(b => b.i === 5 && b.j === 2) || W.city.blocks.find(b => b.type === 'foundry');
    const gx = F.x0 + 26, gz = F.z0 - 1.4;
    this.usable = { x: gx, z: gz, r: 3, label: 'Open the night gate with the Guild seal' };
    this.objective('Get into Foundry Seven through the night gate'); this.point(gx, gz);
    await this.until(() => this.usable?.done || !this.usable); this.point(0, 0, false);
    g.player.human.oneShot('interact', { fade: 0.1 }); g.audio.play('door', { x: gx, y: W.city.y, z: gz });
    await this.say('c7_gate');
    // the ledger: a lockbox in the yard
    const cx = F.x0 + 35.5, cz = F.z0 + 6.5, box = { x: cx, y: W.city.y + 0.17, z: cz, yaw: Math.PI, town: 'story', open: false, loot: 0, ledger: true };
    g.towns.chests.push(box); g.towns.rebuildDynamic?.();
    const lp = { x: cx, z: cz, color: '#ff8ab0', size: 5, edge: true }; this.pins.push(lp); g.hud.markers.push(lp);
    this.objective('Find the quarry ledger in the foundry yard');
    await this.until(() => box.open);
    const li = g.hud.markers.indexOf(lp); if (li >= 0) g.hud.markers.splice(li, 1);
    await this.say('c7_rook6');
    // alarm
    g.audio.play('alert', null, 1); this.say('c7_warden1');
    g.raiseWanted(3, 'The Ironwardens are hunting you!');
    this.tick = this._hunt(['w201', 'rs5', 'bmw_m3'], () => this.say('c7_rook7'));
    await this.wait(4); await this.say('c7_thorne1');
    this.objective('Escape Ironhaven with the ledger · get well clear of the city');
    const out = CITY.gates.ironhaven; this.point(out.x - 260, out.z);
    await this.until(() => Math.hypot(g.player.position.x - C.x, g.player.position.z - C.z) > C.half + 330 || this.restartLater);
    if (this.restartLater) { this.restartLater = false; this._endHunt(); this.cleanup(); return 'c7'; }
    this.tick = null; this._endHunt(); this.point(0, 0, false); g.state.wanted = 0;
    this.dropNpc('tamsin');
    await this.wait(2); await this.say('c7_tam6');
    return 'c8';
  }
  async _c8() {
    this.chapterCard('c8'); const g = this.g, C = CITY;
    g.weather?.setMode('storm');
    this.objective('Whistle for Seren (G) and show her the ledger');
    await this.until(() => g.dragon && (g.dragon.state === 'waiting' || g.dragon.state === 'ridden'));
    await this.lines('c8_seren1', 'c8_rook1', 'c8_seren2', 'c8_rook2', 'c8_seren3');
    if (g.dragon.state !== 'ridden') { this.objective('Climb onto Seren (E)'); await this.until(() => g.dragon.state === 'ridden'); }
    const D = g.dragon, city = g.city, stacks = (city?.stacks || []).slice(0, 4);
    let burnt = 0, warned = false;
    const fires = [];
    for (const s of stacks) {
      const pin = { x: s.x, z: s.z, color: '#ff6a3a', size: 6, edge: true }; this.pins.push(pin); g.hud.markers.push(pin);
      const t = { pos: new THREE.Vector3(s.x, s.y - 4, s.z), hp: 70, done: false, pin };
      t.onBurn = () => { burnt++; const i = g.hud.markers.indexOf(pin); if (i >= 0) g.hud.markers.splice(i, 1); city.killSmoke?.(s.i); fires.push(t.pos); g.audio.play('roar', t.pos, 1); g.hud.toast('Stack down!'); if (burnt < 4) this.say('c8_stack'); };
      D.burnables.push(t);
    }
    this.tick = () => {
      for (const p of fires) if (Math.random() < 0.6) D.flames.emit(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6)), new THREE.Vector3((Math.random() - 0.5) * 3, 7 + Math.random() * 6, (Math.random() - 0.5) * 3), 1.6 + Math.random());
      if (!warned && D.pos.distanceTo(new THREE.Vector3(C.x, D.pos.y, C.z)) < C.half + 300) { warned = true; this.say('c8_thorne1'); g.raiseWanted(3); }
    };
    for (;;) { this.objective(`Bring down the power station stacks (${burnt}/4) · breathe fire on their tops`); const b = burnt; await this.until(() => burnt > b); if (burnt >= 4) break; }
    city?.blackout?.();
    g.state.wanted = 0;
    await this.wait(2.5);
    await this.lines('c8_thorne2', 'c8_tam1', 'c8_seren4', 'c8_rook3');
    this.tick = null; g.weather?.setMode('auto');
    return 'epilogue';
  }
  async _epilogue() {
    this.chapterCard('epilogue');
    await this.wait(1.5);
    await this.lines('e_ilsa1', 'e_jax1', 'e_rook1');
    this.g.hud.announce('VAELREACH', 'Free roam · G calls Seren · races, bounties and the open road await', 6);
    this.objective('');
    return null;
  }
}
