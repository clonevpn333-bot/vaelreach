// Gameplay layer: on-foot player, raiding (doors, chests, loot, witnesses), pickpocketing, wanted level, melee and
// pistol combat, looting bodies, stealing and driving cars, running people over, street races, town NPCs and armed
// guards, damage/death/respawn, HUD and audio hooks.
import * as THREE from 'three';
import { Player, FollowCam } from './player.js';
import { NPCSystem } from './npcs.js';
import { HUD } from '../ui/hud.js';
import { BIOMES } from '../world/layout.js';
import { Races, beam } from './races.js';
import { Monsters } from './monsters.js';
import { Dragon } from './dragon.js';
import { Bandits } from './bandits.js';
import { Dialog } from '../ui/dialog.js';
import { talkTo, identity } from './talk.js';

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Game {
  static async create(o) { const g = new Game(o); await g._init(); return g; }
  constructor({ ctx, world, physics, humans, towns, foliage, input, audio, vehicles, wilds, preset, spawn }) {
    Object.assign(this, { ctx, world, physics, humans, towns, foliage, input, audio, vehicles, wilds, preset });
    this.wctx = { playerPos: null, camera: ctx.camera, car: null, dragon: false, hud: null, audio, reward: (g) => { this.state.gold += g; } };
    this.scene = ctx.scene; this.camera = ctx.camera;
    this.state = { gold: 0, health: 100, stamina: 1, wanted: 0, wantedSeen: false, prompt: '', aiming: false, clip: 12, ammo: 36, car: null, race: '' };
    this.wantedT = 0; this.spotT = 0; this.region = '';
    this.player = new Player({ scene: this.scene, physics, world, human: humans.spawn('rook'), pos: spawn });
    this.cam = new FollowCam(this.camera, world, physics);
    this.cam.yaw = 0;
    this.dialog = new Dialog(this);
    this.hud = new HUD(document.getElementById('ui'), world); this.hud.towns = towns; this.hud.sites = wilds?.sites;
    this.wpBeam = beam(0x5ad1ff, 3, 90); this.wpBeam.visible = false; this.scene.add(this.wpBeam);
    this.prevVel = new THREE.Vector3();
    this.tracers = []; this.car = null; this.reloadT = 0; this.fireT = 0; this.lookIdle = 0;
    this.respawnAt = spawn.clone();
    this.attachPistol(this.player.human); this.player.human.pistol.visible = false;
    this.muzzle = new THREE.PointLight(0xffc070, 0, 9, 2); this.scene.add(this.muzzle);
  }
  async _init() {
    this.hud.buildMap();
    this.npcs = await NPCSystem.create({
      scene: this.scene, world: this.world, towns: this.towns, humans: this.humans, physics: this.physics, preset: this.preset,
      hooks: {
        playerPos: () => this.player.position, camPos: () => this.camera.position, traffic: () => this.traffic,
        attachPistol: (h) => this.attachPistol(h),
        shout: (n, text) => { if (n.pos.distanceTo(this.player.position) < 40) this.hud.say(n.role === 'guard' ? 'Guard' : 'Villager', text, n.role === 'guard' ? '#ff6a6a' : '#cfd8ff', 2.2); },
        lineOfSight: (a, b) => this.lineOfSight(a, b),
        spotted: () => { this.spotT = 0.5; this.wantedT = 0; },
        shoot: (n, target, d) => this.npcShoot(n, target, d),
        onKill: (n) => { this.raiseWanted(3); },
        onHurt: (n) => { this.raiseWanted(2); },
      },
    });
    this.races = new Races(this);
    if (this.wilds) { this.bandits = new Bandits(this, this.wilds.forts); }
    if (this.vehicles) this.vehicles.onRunOver = (c) => this.runOver(c);
    // creatures stream in from their own files; the game runs without them meanwhile
    Monsters.create({ scene: this.scene, world: this.world, towns: this.towns, hooks: this.monsterHooks() }).then(m => {
      this.monsters = m; const dangers = (L) => { this.hud.dangers = L.map(l => ({ x: l.x, z: l.z, boss: !!l.boss, name: l.boss ? 'Grothmaw' : '' })); };
      dangers(m.lairs); m.hooks.moved = dangers;
    }).catch(e => console.warn('monsters', e));
    Dragon.create({ scene: this.scene, world: this.world, audio: this.audio }).then(d => { this.dragon = d; d.unlocked = this.flags?.dragon || false; }).catch(e => console.warn('dragon', e));
  }
  // dragon fire: a cone of damage from the jaw
  burn(o, dir, range) {
    const hitCone = (p, h = 1) => { const dx = p.x - o.x, dy = p.y + h - o.y, dz = p.z - o.z, d = Math.hypot(dx, dy, dz); return d < range && (dx * dir.x + dy * dir.y + dz * dir.z) / Math.max(d, 1e-3) > 0.9 - 6 / Math.max(6, d); };
    let witnessed = false;
    for (const n of this.npcs.all()) if (!n.dead && hitCone(n.pos)) { this.npcs.damage(n, 22, this.player); witnessed = true; }
    if (this.monsters) for (const m of this.monsters.live) if (!m.dead && hitCone(m.pos, m.height * 0.5)) this.monsters.damage(m, m.B ? 26 : 34, this.player);
    if (this.bandits) for (const b of this.bandits.live) if (!b.dead && hitCone(b.pos)) this.bandits.damage(b, 30, this.player);
    for (const b of (this.dragon?.burnables || [])) if (!b.done && hitCone(b.pos, 0)) { b.hp -= 10; b.onHit?.(b); if (b.hp <= 0) { b.done = true; b.onBurn?.(b); } }
    if (witnessed) this.raiseWanted(2, 'Dragon attack!');
  }
  monsterHooks() {
    const S = this.state;
    return {
      playerPos: () => this.player.position, car: () => this.car, alive: () => S.health > 0, crouched: () => this.player.crouch,
      hurt: (dmg, m) => {
        if (this.car) { this.car.hp -= dmg * 0.7; dmg *= 0.3; }
        S.health -= dmg; this.hud.hurt(); this.audio.play('hurt'); this.cam.shake = Math.max(this.cam.shake, m.B ? 1.4 : 0.8); if (this.post) this.post.flash = m.B ? 0.3 : 0.18;
        // heavy blows knock you back
        if (!this.car && (m.B || m.species === 'troll') && !this.player.dead) { const dx = this.player.position.x - m.pos.x, dz = this.player.position.z - m.pos.z, d = Math.hypot(dx, dz) || 1, f = m.B ? 13 : 8; this.player.knock(dx / d * f, m.B ? 6 : 4, dz / d * f); }
      },
      roar: (m) => { this.audio.play(m.species === 'troll' ? 'roar' : 'growl', m.pos, m.B ? 2 : 1.2); if (m.B) { this.hud.announce(m.B.name, m.B.tag + ' — RUN', 4); this.cam.shake = Math.max(this.cam.shake, 1.2); } },
      growl: (m) => this.audio.play('growl', m.pos, 0.8),
      rammed: (m, sp) => { if (this.car) this.car.hp -= m.B ? 40 : m.species === 'troll' ? 18 : 6; this.cam.shake = Math.max(this.cam.shake, 0.9); this.audio.play('punch', m.pos, 1.2); },
      slain: (m) => {
        S.gold += m.bounty; this.hud.feed(`Slain ${m.name} <b>+${m.bounty}</b>`); this.audio.play('coins', m.pos, 0.6); this.hud.hitMarker(true);
        if (m.B) this.hud.announce(`${m.B.name} has fallen`, `Bounty ${m.bounty} gold`, 5);
        else if (Math.random() < 0.5) { const r = 4 + Math.floor(Math.random() * 8); S.ammo += r; this.hud.feed(`+${r} rounds`); }
      },
      threats: (t) => { this.hud.threats = t; },
      bar: (name, frac, tag) => this.hud.boss(name, frac, tag),
    };
  }
  attachPistol(h) {
    const hand = h.model.getObjectByName('J_Bip_R_Hand'); if (!hand) return;
    const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: 0x222226, roughness: 0.4, metalness: 0.7 }), wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.8 });
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.04, 0.2), m); barrel.position.set(0, 0.02, 0.08);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.1, 0.045), wood); grip.position.set(0, -0.035, -0.01); grip.rotation.x = 0.3;
    g.add(barrel, grip); g.name = 'pistol';
    // VRoid hand bones point along +X (left hand) / -X (right hand) in bind pose
    g.rotation.set(0, -Math.PI / 2, 0); g.position.set(-0.08, -0.02, 0.03);
    hand.add(g); h.pistol = g;
  }
  lineOfSight(a, b) {
    tmp.set(a.x, a.y + 1.5, a.z); tmp2.set(b.x - a.x, b.y + 1.2 - (a.y + 1.5), b.z - a.z); const d = tmp2.length(); tmp2.divideScalar(d);
    const hit = this.physics.raycast(tmp, tmp2, d - 0.6);
    return !hit;
  }
  raiseWanted(level, msg) { this.story?.onWanted(level); if (level > this.state.wanted) { this.state.wanted = level; if (level >= 2) this.audio.play('alert'); this.hud.toast(msg || (level >= 3 ? 'The whole town is after you!' : level >= 2 ? 'The guards are coming!' : 'You were seen!')); } this.wantedT = 0; }
  witnesses(p, r = 18) {
    for (const n of this.npcs.all()) { if (n.dead) continue; if (n.pos.distanceTo(p) < r && this.lineOfSight(n.pos, p)) return n; }
    return null;
  }
  npcShoot(n, target, d) {
    const H = n.human; H.oneShot('pistolShoot', { upper: true, fade: 0.04 });
    const from = new THREE.Vector3(); (H.pistol || H.root).getWorldPosition(from); if (!H.pistol) from.y += 1.4;
    this.audio.play('gun', from, 1.4);
    const speed = this.car ? this.car.speed : this.player.speed;
    const p = 0.62 - d * 0.012 - Math.min(0.3, speed * 0.04) - (this.player.crouch ? 0.1 : 0) - (this.car ? 0.15 : 0);
    const hit = Math.random() < p && this.state.health > 0;
    const to = new THREE.Vector3(target.x, target.y + 1.1, target.z);
    if (!hit) to.add(new THREE.Vector3((Math.random() - 0.5) * 2.5, (Math.random() - 0.3) * 1.5, (Math.random() - 0.5) * 2.5));
    this.tracer(from, to);
    if (hit) { const dmg = (7 + Math.random() * 6) * (this.car ? 0.6 : 1); this.state.health -= dmg; this.hud.hurt(); this.audio.play('hurt'); this.cam.shake = Math.max(this.cam.shake, 0.7); if (this.post) this.post.flash = 0.12; if (this.car) this.car.hp -= 4; }
    else if (Math.random() < 0.4) this.audio.play('ricochet', to, 0.6);
  }
  hunterShoot(pos, d) {
    const fake = { human: { oneShot() {}, root: { getWorldPosition: (v) => v.set(pos.x, pos.y + 0.4, pos.z) } } };
    this.npcShoot(fake, this.car ? this.car.pos : this.player.position, d);
  }
  tracer(a, b) {
    const g = new THREE.BufferGeometry().setFromPoints([a, b]);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.9 }));
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffd080 })); flash.position.copy(a);
    this.scene.add(l, flash); this.tracers.push({ l, flash, t: 0.08 });
  }
  // ---------- interaction: one best target, priority by distance
  interact() {
    const p = this.player.position;
    if (!this.car && this.story) { const u = this.story.interact(p); if (u) return u; }
    if (this.dragon?.state === 'ridden') return this.dragon.canDismount() ? { best: this.dragon, kind: 'dismount' } : { best: null, kind: '' };
    if (!this.car && this.dragon?.near(p)) return { best: this.dragon, kind: 'dragon' };
    if (this.car) {
      const r = this.races?.markerAt(this.car.pos);
      return r ? { best: r, kind: 'race' } : { best: this.car, kind: 'exit' };
    }
    let best = null, bd = 2.2, kind = '';
    for (const c of this.towns.chests) { if (c.open) continue; const d = Math.hypot(c.x - p.x, c.z - p.z); if (d < bd && Math.abs(c.y - p.y) < 1.5) { bd = d; best = c; kind = 'chest'; } }
    if (!best) for (const d of this.towns.doors) { const cx = d.x + Math.cos(d.yaw) * 0.6, cz = d.z - Math.sin(d.yaw) * 0.6, dd = Math.hypot(cx - p.x, cz - p.z); if (dd < bd) { bd = dd; best = d; kind = 'door'; } }
    if (!best) for (const n of this.npcs.all()) {
      const d = n.pos.distanceTo(p); if (d > 2.4) continue;
      if (n.dead && !n.looted) { if (d < 1.8) { best = n; kind = 'body'; break; } continue; }
      if (!n.dead && n.role === 'villager' && n.state !== 'flee') {
        // sneaking up from behind: pick their pocket; otherwise strike up a conversation
        const behind = Math.sin(n.yaw) * (p.x - n.pos.x) + Math.cos(n.yaw) * (p.z - n.pos.z) < -0.2;
        if (this.player.crouch && behind && !n.pickpocketed && d < 1.6) { best = n; kind = 'pocket'; break; }
        if (!this.player.crouch && this.state.wanted < 3) { best = n; kind = 'talk'; break; }
      }
    }
    if (!best && this.vehicles) {
      const a = this.vehicles.nearestActive(p, 3.6); if (a) return { best: a, kind: 'car' };
      const tj = this.traffic?.carjackable; if (tj) return { best: tj, kind: 'carjack' };
      const pk = this.vehicles.nearestParked(p, 3.4); if (pk) return { best: pk, kind: 'parked' };
    }
    return { best, kind };
  }
  promptFor(best, kind) {
    if (!best) return '';
    switch (kind) {
      case 'chest': return 'Loot chest'; case 'door': return best.target ? 'Close door' : 'Open door';
      case 'body': return 'Search body'; case 'pocket': return 'Pickpocket';
      case 'talk': { const id = identity(best); return `Talk to ${id.first} (${id.job})`; }
      case 'car': return `Drive ${best.M.name}`;
      case 'parked': return (best.owner === 'none' || best.owner?.startsWith?.('poi') ? 'Take ' : 'Steal ') + this.vehicles.models[best.model].name;
      case 'carjack': return `Carjack ${this.vehicles.models[best.model].name}`;
      case 'exit': return 'Get out';
      case 'story': return best.label;
      case 'dragon': return 'Ride Seren'; case 'dismount': return 'Dismount'; case 'race': return `Start race: ${best.name}`;
    }
    return '';
  }
  use() {
    const { best, kind } = this.interact(); if (!best) return;
    const P = this.player;
    if (kind === 'story') { this.story.use(best); return; }
    if (kind === 'talk') { talkTo(this, best); return; }
    if (kind === 'door') { best.target = best.target ? 0 : 1; this.audio.play('door', best); }
    if (kind === 'chest') {
      best.open = true; this.towns._dirty = true; this.audio.play('chest', best); setTimeout(() => this.audio.play('coins', best), 250);
      if (best.flute) { this.hud.toast('Wyrm Flute piece'); this.story?.onChest(best); } else { this.state.gold += best.loot; this.hud.toast(`+${best.loot} gold`); }
      P.human.oneShot('pickup', { fade: 0.1, timeScale: 1.6 }); P.busy = 0.6;
      const w = this.witnesses(P.position);
      if (w) { w.alerted = true; this.raiseWanted(1); this.hud.say('Villager', 'Thief! THIEF!', '#cfd8ff', 2); }
    }
    if (kind === 'body') {
      best.looted = true; const g = 5 + Math.floor(Math.random() * (best.role === 'guard' ? 40 : 25)); this.state.gold += g;
      let msg = `+${g} gold`; if (best.role === 'guard') { this.state.ammo += 12; msg += ' · +12 rounds'; }
      this.hud.toast(msg); this.audio.play('coins', best.pos); P.human.oneShot('pickup', { fade: 0.1, timeScale: 1.6 }); P.busy = 0.6;
    }
    if (kind === 'pocket') {
      // from behind (the mark faces away) it is clean; face to face they notice
      const f = tmp.set(Math.sin(best.yaw), 0, Math.cos(best.yaw)), to = tmp2.set(P.position.x - best.pos.x, 0, P.position.z - best.pos.z).normalize();
      const behind = f.dot(to) < -0.1, chance = behind ? (P.crouch ? 0.95 : 0.8) : 0.25;
      best.pickpocketed = true; P.human.oneShot('interact', { fade: 0.08, timeScale: 1.8 }); P.busy = 0.5;
      if (Math.random() < chance) { const g = 6 + Math.floor(Math.random() * 30); this.state.gold += g; this.hud.toast(`Lifted ${g} gold`); this.audio.play('coins', best.pos, 0.4); }
      else { best.alerted = true; this.hud.say('Villager', 'Hey! Get your hands off me! Thief!', '#cfd8ff', 2.2); this.raiseWanted(1); }
    }
    if (kind === 'parked') { const c = this.vehicles.activate(best); this._steal(c, best.owner); this.enterCar(c); }
    if (kind === 'car') { this._steal(best, best.owner); this.enterCar(best); }
    if (kind === 'dragon') { this.setAim(false); P.mount = this.dragon; this.dragon.mount(P.human); this.cam.wantDist = 17; this.audio.play('whoosh', P.position); this.onMount?.(); return; }
    if (kind === 'dismount') { const out = this.dragon.dismount(); P.mount = null; P.teleport(out); P.human.play('idle', 0.2); this.cam.wantDist = 4.2; return; }
    if (kind === 'carjack') { const c = this.traffic.toPhysics(best); this.enterCar(c); this.raiseWanted(1, 'Carjacked!'); this.hud.say('Driver', 'Hey! That is my car!', '#cfd8ff', 2); }
    if (kind === 'exit') this.exitCar();
    if (kind === 'race') this.races.start(best);
  }
  _steal(c, owner) {
    if (!owner || owner === 'none' || owner === 'player' || owner === 'race') { c.owner = 'player'; return; }
    c.owner = 'player';
    const w = this.witnesses(this.player.position, 26);
    if (w) { w.alerted = true; this.raiseWanted(1, 'Car thief!'); this.hud.say('Villager', ['My car! Stop!', 'Someone is stealing a car!', 'Guards! A thief!'][(Math.random() * 3) | 0], '#cfd8ff', 2); }
  }
  // ---------- driving
  enterCar(c) {
    const P = this.player, H = P.human;
    this.car = c; c.driver = 'player'; P.mount = c; this.setAim(false);
    c.obj.add(H.root); const S = c.M.size;
    const seat = c.M.seat; H.root.position.set(c.model === 'f1' ? 0 : S.x * 0.2, c.model === 'f1' ? 0.12 : seat.y, c.model === 'f1' ? -0.4 : seat.z); // seat measured from the model: head stays under the roof H.root.quaternion.identity();
    H.root.scale.setScalar(1 / (c.obj.scale.x || 1));
    H.play('drive', 0.2);
    // legs live in the footwell, hidden by the bodywork; collapse them so feet never poke through the floor (open cars keep them)
    if (c.M.seat.roof) for (const n of ['J_Bip_L_UpperLeg', 'J_Bip_R_UpperLeg']) { const b = H.model.getObjectByName(n); if (b) { b.userData.s0 = b.scale.x; b.scale.setScalar(0.001); } }
    this.cam.wantDist = 7.5; this.audio.play('door', c.pos, 0.6);
  }
  exitCar() {
    const c = this.car, P = this.player, H = P.human; if (!c) return;
    if (c.speed > 9) { this.hud.toast('Too fast to bail out'); return; }
    c.driver = null; c.ctl.f = 0; c.ctl.s = 0; this.car = null; P.mount = null;
    c.obj.remove(H.root); this.scene.add(H.root); H.root.scale.setScalar(1);
    for (const n of ['J_Bip_L_UpperLeg', 'J_Bip_R_UpperLeg']) { const b = H.model.getObjectByName(n); if (b?.userData.s0) { b.scale.setScalar(b.userData.s0); b.userData.s0 = 0; } }
    const left = tmp.set(c.fwd.z, 0, -c.fwd.x).normalize().multiplyScalar(-(c.M.size.x * 0.5 + 0.9));
    const out = tmp2.copy(c.pos).add(left); out.y = Math.max(this.world.sample(out.x, out.z), c.pos.y) + 0.3;
    P.teleport(out); P.yaw = c.yaw; this.cam.wantDist = 4.2; this.audio.play('door', c.pos, 0.6);
  }
  drive(dt) {
    const I = this.input, c = this.car;
    let f = (I.down('KeyW', 'ArrowUp') ? 1 : 0) - (I.down('KeyS', 'ArrowDown') ? 1 : 0);
    let s = (I.down('KeyD', 'ArrowRight') ? 1 : 0) - (I.down('KeyA', 'ArrowLeft') ? 1 : 0);
    if (I.padTrig) { f += I.padTrig.rt - I.padTrig.lt; s += I.move.x; }
    let b = 0;
    // S brakes while rolling forward, reverses once nearly stopped (and the reverse for W)
    if (f < 0 && c.fspeed > 1.5) { b = -f; f = 0; } else if (f > 0 && c.fspeed < -1.5) { b = f; f = 0; }
    const steerScale = 1 / (1 + Math.max(0, c.speed - 12) * 0.045);   // calmer steering at speed
    c.ctl.f = THREE.MathUtils.clamp(f, -1, 1); c.ctl.s = THREE.MathUtils.clamp(s, -1, 1) * steerScale; c.ctl.b = b; c.ctl.h = I.down('Space') ? 1 : 0;
    if (I.hit('KeyR')) { const up = tmp.set(0, 1, 0).applyQuaternion(c.quat); if (up.y < 0.5 || c.speed < 2) this.vehicles.flip(c); }
    // engine whine pitch would go here; keep the player in sync with the car for systems that read it
    this.player.pos.copy(c.pos); this.player.yaw = c.yaw; this.player.speed = c.speed;
  }
  runOver(c) {
    if (c.driver !== 'player') return;
    this.bandits?.runOver(c);
    const hw = c.M.size.x * 0.55, hl = c.M.size.z * 0.55;
    for (const n of this.npcs.all()) {
      if (n.dead) continue;
      const dx = n.pos.x - c.pos.x, dz = n.pos.z - c.pos.z; if (dx * dx + dz * dz > 16) continue;
      const lz = dx * c.fwd.x + dz * c.fwd.z, lx = dx * c.fwd.z - dz * c.fwd.x;
      if (Math.abs(lz) < hl + 0.3 && Math.abs(lx) < hw + 0.2) {
        this.npcs.damage(n, c.speed * 12, null); this.audio.play('punch', n.pos, 1.2); this.cam.shake = 0.4;
        if (n.dead) this.raiseWanted(3); else this.raiseWanted(2);
      }
    }
  }
  // ---------- combat
  setAim(on) {
    const P = this.player, H = P.human;
    if (on === this.state.aiming) return;
    this.state.aiming = on; P.lockAim = on;
    if (H.pistol) H.pistol.visible = on;
    H.setUpper(on ? 'pistolAim' : null, 0.12);
    this.cam.wantDist = on ? 2.3 : 4.2; this.cam.side = on ? 0.62 : 0.45;
  }
  fire() {
    const S = this.state, P = this.player;
    if (this.fireT > 0 || this.reloadT > 0) return;
    if (S.clip <= 0) { if (S.ammo > 0) this.reload(); else this.hud.toast('Out of ammo'); return; }
    S.clip--; this.fireT = 0.28;
    P.human.oneShot('pistolShoot', { upper: true, fade: 0.04 });
    const from = new THREE.Vector3(); P.human.pistol.getWorldPosition(from);
    this.audio.play('gun', from, 1.6); this.cam.shake = Math.max(this.cam.shake, 0.35); this.cam.fovKick -= 2.5;
    this.muzzle.position.copy(from); this.muzzle.intensity = 40; this.muzzleT = 0.06;
    // ray from the camera through the crosshair (with a little spread when moving)
    const o = this.camera.position.clone(), d = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const spread = 0.004 + Math.min(0.03, P.speed * 0.004); d.x += (Math.random() - 0.5) * spread; d.y += (Math.random() - 0.5) * spread; d.normalize();
    const wall = this.physics.raycast(o, d, 220); let tMax = wall ? wall.t : 220;
    let hitN = null, hitT = tMax, head = false;
    const targets = this.npcs.all().concat(this.monsters ? this.monsters.targets() : [], this.bandits ? this.bandits.targets() : [], this.multi ? this.multi.targets() : []);
    for (const n of targets) {
      if (n.dead) continue;
      // ray vs vertical capsule (feet at n.pos, height n.height || 1.75)
      const h = n.height || 1.75, rad = n.radius || 0.32;
      const px = n.pos.x - o.x, pz = n.pos.z - o.z, dd = d.x * d.x + d.z * d.z; if (dd < 1e-6) continue;
      const t = (px * d.x + pz * d.z) / dd; if (t < 0.5 || t > hitT) continue;
      const cx = o.x + d.x * t - n.pos.x, cz = o.z + d.z * t - n.pos.z; if (cx * cx + cz * cz > rad * rad * 1.4) continue;
      const y = o.y + d.y * t - n.pos.y; if (y < 0 || y > h) continue;
      hitN = n; hitT = t; head = y > h * 0.86;
    }
    const end = o.clone().addScaledVector(d, hitN ? hitT : tMax);
    this.tracer(from, end);
    this.multi?.shot(from, end, hitN?.remote ? hitN : null, head ? 45 : 22);
    if (hitN?.remote) { this.hud.hitMarker(false); this.audio.play('punch', hitN.pos, 0.7); return; }
    if (hitN) {
      if (hitN.sys) hitN.sys.damage(hitN, head ? 200 : 40, P);
      else if (hitN.monster) this.monsters.damage(hitN, head ? 60 : 30, P);
      else { this.npcs.damage(hitN, head ? 200 : 45, P); if (hitN.dead) this.hud.toast(head ? 'Headshot!' : 'Down!', 0.8); }
      this.hud.hitMarker(hitN.dead);
      this.audio.play('punch', hitN.pos, 0.7);
    } else if (wall) this.audio.play('ricochet', end, 0.5);
    // gunfire is loud: anyone nearby panics
    if (this.bandits) for (const f of this.bandits.forts) if (f.members.length && Math.hypot(f.x - P.position.x, f.z - P.position.z) < 70) this.bandits.alarm(f);
    if (!hitN?.monster && !hitN?.bandit && this.witnesses(P.position, 45)) this.raiseWanted(hitN ? 2 : 1, 'Shots fired!');
  }
  reload() {
    const S = this.state; if (this.reloadT > 0 || S.clip >= 12 || S.ammo <= 0) return;
    this.reloadT = 1.3; this.player.human.oneShot('pistolReload', { upper: true, fade: 0.08 });
    setTimeout(() => { const n = Math.min(12 - S.clip, S.ammo); S.clip += n; S.ammo -= n; }, 1200);
  }
  melee() {
    const P = this.player; if (P.busy > 0 || P.state !== 'ground') return;
    P.human.oneShot(Math.random() < 0.5 ? 'punch' : 'cross', { fade: 0.06, timeScale: 1.3 }); P.busy = 0.45; this.audio.play('whoosh', P.position);
    setTimeout(() => {
      const fwd = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw)), c = P.position.clone().addScaledVector(fwd, 0.9);
      const n = this.npcs.nearestNPC(c, 1.3);
      if (n) { this.npcs.damage(n, 34, P); this.audio.play('punch', n.pos); this.cam.shake = 0.3; this.raiseWanted(2); return; }
      const m = this.monsters?.nearest(c, 2.5); if (m) { this.monsters.damage(m, 12, P); this.audio.play('punch', m.pos); return; }
      const b = this.bandits?.nearest(c, 1.4); if (b) { this.bandits.damage(b, 34, P); this.audio.play('punch', b.pos); this.cam.shake = 0.3; }
    }, 220);
  }
  update(dt) {
    const I = this.input, P = this.player, S = this.state;
    this.fireT -= dt; this.reloadT -= dt;
    if (this.muzzleT > 0 && (this.muzzleT -= dt) <= 0) this.muzzle.intensity = 0;
    { const want = this.state.aiming ? -14 : 0; this.cam.fovKick += (want - this.cam.fovKick) * Math.min(1, dt * 8); }
    if (I.hit('KeyH')) this.hud.toggleHelp();
    if (this.multi && I.hit('KeyT')) this.multi.openChat();
    this.multi?.update(dt);
    if (I.hit('KeyM') || (this.hud.mapOpen && I.hit('Escape'))) this.hud.toggleMap();
    const blocked = this.hud.mapOpen || this.dialog.isOpen;
    if (this.dialog.isOpen) { this.dialog.update(I); const n = this.talkingTo; if (n && (n.dead || n.state === 'flee' || n.pos.distanceTo(P.position) > 5)) this.dialog.close(); }
    const D = this.dragon, riding = D?.state === 'ridden';
    // waypoint beam
    const wp = this.hud.waypoint; this.wpBeam.visible = !!wp;
    if (wp) { this.wpBeam.position.set(wp.x, this.world.sample(wp.x, wp.z), wp.z); this.wpBeam.userData.mat.uniforms.uTime.value += dt; if (Math.hypot(wp.x - P.position.x, wp.z - P.position.z) < 12) { this.hud.waypoint = null; this.hud.toast('Waypoint reached'); } }
    // input
    if (S.health > 0 && !blocked) {
      if (I.hit('KeyE', 'Pad2')) this.use();
      if (this.car) this.drive(dt);
      else if (!riding) {
        const aim = !!(I.buttons & 4) || (I.padTrig?.lt > 0.5);
        this.setAim(aim && P.state === 'ground' && !P.busy);
        if (I.hit('KeyR')) this.reload();
        if (S.aiming) { if ((I.buttons & 1) && I.locked || I.padTrig?.rt > 0.5) this.fire(); }
        else if (I.hit('KeyF', 'Pad1') || (I.clicked & 1 && I.locked)) this.melee();
      }
    }
    if (I.hit('KeyG') && D?.unlocked && !riding && !this.car && S.health > 0) { D.call(P.position, this.cam.yaw); this.hud.toast('You whistle for Seren'); }
    if (riding) {
      D.fly(dt, S.health > 0 && !blocked ? I : null, this.cam);
      this.cam.update(dt, blocked ? null : I, D.pos, { height: 3.2, minDist: 10, maxDist: 34, baseFov: 64 + D.speed * 0.22, vel: D.vel, leadK: 0.06, roll: -D.roll * 0.25 });
      if (D.speed > 50) this.cam.shake = Math.max(this.cam.shake, (D.speed - 50) * 0.01);
      P.pos.copy(D.pos); P.yaw = D.yaw; P.speed = D.speed;
      S.car = { speed: D.speed, name: `Seren · ${Math.round(D.pos.y - this.world.sample(D.pos.x, D.pos.z))} m`, rpm: D.speed / 80 * 7000, maxRPM: 7000 };
    } else if (this.car) {
      P.human.update(dt);
      // chase camera: swing in behind the car unless the player is looking around
      if (Math.abs(I.look.x) + Math.abs(I.look.y) > 0.002) this.lookIdle = 0; else this.lookIdle += dt;
      if (this.lookIdle > 0.9 && this.car.speed > 2) { const want = this.car.yaw + Math.PI * (this.car.fspeed < -1 ? 0 : 1); let d = want - this.cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.cam.yaw += d * Math.min(1, dt * 2.5); this.cam.pitch += (0.16 - this.cam.pitch) * Math.min(1, dt * 2); }
      // lean the camera against lateral acceleration, lead along the velocity
      const c = this.car, vel = c.car.velocity(tmp3), acc = tmp2.copy(vel).sub(this.prevVel).divideScalar(Math.max(dt, 1e-3)); this.prevVel.copy(vel);
      const lat = acc.x * c.fwd.z - acc.z * c.fwd.x;
      this.cam.update(dt, blocked ? null : I, c.pos, { height: 1.5, minDist: 4, maxDist: 16, baseFov: 62 + Math.max(0, c.speed - 12) * 0.45, vel, leadK: 0.12, roll: THREE.MathUtils.clamp(-lat * 0.004, -0.06, 0.06) });
      if (c.speed > 30) this.cam.shake = Math.max(this.cam.shake, (c.speed - 30) * 0.012);
      S.car = { speed: c.speed, name: c.M.name, rpm: c.car.rpm(), maxRPM: c.M.spec.maxRPM };
      if (this.car.hp <= 0) { this.hud.toast('Engine wrecked!'); this.exitCar(); }
    } else {
      P.update(dt, S.health > 0 && !blocked ? I : null, this.cam);
      const moving = P.speed > 2 && !S.aiming;
      this.cam.update(dt, blocked ? null : I, P.position, { baseFov: 60 + Math.max(0, P.speed - 5) * 1.3, vel: P.vel, leadK: 0.18, bob: P.speed > 5.5 && P.state === 'ground' ? 1 : P.speed > 2.5 ? 0.35 : 0, recentre: moving ? P.yaw + Math.PI : null });
      S.car = null;
    }
    S.stamina = P.stamina;
    // wanted decay: out of sight long enough, or far from every town
    this.spotT -= dt; S.wantedSeen = this.spotT > 0;
    if (S.wanted > 0) { this.wantedT += dt; if (this.wantedT > 22) { S.wanted--; this.wantedT = 8; if (!S.wanted) this.hud.toast('You lost them.'); } }
    this.npcs.update(dt, S.wanted);
    this.races?.update(dt); this.story?.update(dt); this.bandits?.update(dt);
    if (this.wilds) { const W = this.wctx; W.playerPos = riding ? D.pos : P.position; W.car = this.car; W.dragon = riding; W.hud = this.hud; this.wilds.update(dt, W); if ((this._wf = (this._wf || 0) + 1) % 10 === 0) this.hud.shards = this.wilds.shardDots(W.playerPos); }
    this.monsters?.update(dt);
    this.dragon?.update(dt, { playerPos: P.position, viewportH: innerHeight, burn: (o, d, r) => this.burn(o, d, r) });
    // screen effects: speed blur in fast cars / sprinting, low-health desaturation
    if (this.post) {
      const sp = riding ? THREE.MathUtils.clamp((D.speed - 30) / 40, 0, 0.7) : this.car ? THREE.MathUtils.clamp((this.car.speed - 16) / 32, 0, 0.85) : (P.speed > 6.5 ? 0.12 : 0);
      this.post.speed = (this.post.speed || 0) + (sp - (this.post.speed || 0)) * Math.min(1, dt * 3);
      this.post.hurt = S.health < 40 && S.health > 0 ? (40 - S.health) / 40 : 0;
    }
    // prompt
    const { best, kind } = this.interact();
    S.prompt = this.promptFor(best, kind);
    // death / respawn
    if (S.health <= 0 && !this.dying) {
      if (this.car) { this.car.speed = 0; this.exitCar(); }
      if (this.dragon?.state === 'ridden') { const out = this.dragon.dismount(); P.mount = null; P.teleport(out); }
      this.dying = 3.2; P.dead = true; this.setAim(false); P.human.oneShot('death', { fade: 0.1 }); this.hud.announce('Wasted', 'Lost a third of your gold'); S.gold = Math.floor(S.gold * 0.66);
      if (this.races?.active) this.races.end('Race lost');
      this.story?.onDeath();
    }
    if (this.dying) { this.dying -= dt; if (this.dying <= 0) { this.dying = 0; S.health = 100; S.wanted = 0; P.dead = false; P.teleport(this.respawnAt); P.human.play('idle', 0.1); } }
    // regen
    if (S.health > 0 && S.health < 100 && !S.wantedSeen) S.health = Math.min(100, S.health + dt * 2.5);
    // tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) { const t = this.tracers[i]; t.t -= dt; if (t.t <= 0) { this.scene.remove(t.l, t.flash); t.l.geometry.dispose(); t.flash.geometry.dispose(); this.tracers.splice(i, 1); } }
    // region name: towns, named points of interest, biomes
    const pp = P.position;
    const town = this.world.towns.find(t => Math.hypot(pp.x - t.x, pp.z - t.z) < t.r);
    const poi = !town && (this.world.pois || []).find(p => p.name && Math.hypot(pp.x - p.x, pp.z - p.z) < p.r + 10);
    const reg = town ? town.name : poi ? poi.name : (BIOMES[this.world.biomeAt(pp.x, pp.z)]?.name || '');
    if (reg && reg !== this.region) { this.region = reg; this.hud.showRegion(reg); }
    this.audio.setListener(this.camera.position, this.cam.yaw + Math.PI);
    const hudS = { ...S, x: pp.x, z: pp.z, yaw: P.yaw, camYaw: this.cam.yaw, spread: 0.004 + Math.min(0.03, P.speed * 0.004) };
    if (S.aiming || this.reloadT > 0) hudS.ammo = S.ammo; else hudS.ammo = null;
    if (this.traffic && (this._tf = (this._tf || 0) + 1) % 6 === 0) this.hud.traffic = this.traffic.dots();
    this.hud.update(dt, hudS);
  }
}
