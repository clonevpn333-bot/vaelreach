// Serverless multiplayer over the artifact `room` capability. Everyone who opens the game and picks the same room
// name shares one named room: each player publishes their own state as presence (~10 Hz, absolute), everyone else
// draws them as avatars (on foot, in a car, or on a dragon), interpolated 120 ms behind. Moments go on topics:
// `shot` (tracers, sound and PvP damage, decided by the victim's own page), `ko`, `chat`.
// Nothing here is authority: all of it is untrusted input from other viewers, so names and chat are sanitised and
// rendered as text. Without the capability (local file, signed out) the game simply plays solo.
import * as THREE from 'three';

const COLORS = [0xff6b6b, 0x5ad1ff, 0xffd23f, 0x7ee08a, 0xc792ff, 0xff9f43, 0x4ef0c8, 0xff7ac6];
const HEX = (c) => '#' + c.toString(16).padStart(6, '0');
export const cleanName = (s) => String(s || '').replace(/[^\p{L}\p{N} _.'-]/gu, '').trim().slice(0, 16) || 'Traveller';
export const cleanRoom = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 24) || 'open';
const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const vec = (a) => (Array.isArray(a) && a.length >= 3 ? [num(a[0]), num(a[1]), num(a[2])] : null);

export class Multi {
  constructor(game, { name, room }) {
    this.g = game; this.name = cleanName(name); this.roomName = cleanRoom(room);
    this.color = COLORS[(Math.random() * COLORS.length) | 0];
    this.remotes = new Map(); this.R = null; this.myPeer = null; this.t = 0; this.sendT = 0; this.status = 'offline';
    const ui = document.querySelector('.hud') || document.getElementById('ui');
    this.listEl = document.createElement('div'); this.listEl.className = 'mp-list'; ui.appendChild(this.listEl);
    this.chatEl = document.createElement('div'); this.chatEl.className = 'mp-chat'; ui.appendChild(this.chatEl);
    this.input = document.createElement('input'); this.input.className = 'mp-input'; this.input.maxLength = 120; this.input.placeholder = 'Say something · Enter to send · Esc to cancel'; ui.appendChild(this.input);
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { const t = this.input.value.trim(); if (t) this.say(t); this.closeChat(); }
      else if (e.key === 'Escape') this.closeChat();
    });
    this._renderList();
  }
  async connect() {
    let lobby = null;
    try { lobby = window.claude?.use ? await window.claude.use('room') : null; } catch (e) { lobby = null; }
    if (lobby) { try { this.R = await lobby.join('vr-' + this.roomName); } catch (e) { this.R = lobby; } }
    else if (!window.claude) {  // hosted outside Claude: connect peer-to-peer instead
      try { const { joinP2P } = await import('./p2p.js'); this.R = await joinP2P('vr-' + this.roomName); } catch (e) { console.warn('p2p', e); this.R = null; }
    }
    if (!this.R) { this.status = 'solo'; this._renderList(); return false; }
    const R = this.R;
    R.onPeers((ch) => { for (const p of ch.left) this._drop(p.peer); for (const p of [...ch.joined, ...ch.updated]) this._peer(p); this._renderList(); }, () => { this.status = 'solo'; this._renderList(); });
    R.on('shot', (m) => this._onShot(m));
    R.on('ko', (m) => this._onKo(m));
    R.on('chat', (m) => this._onChat(m));
    R.onConnection?.((c) => { this.status = c ? 'online' : 'reconnecting'; this._renderList(); });
    this.status = 'online'; this._renderList();
    return true;
  }
  // ---------------------------------------------------------------- my state out
  _mine() {
    const g = this.g, P = g.player, D = g.dragon, riding = D?.state === 'ridden';
    const r2 = (v) => Math.round(v * 100) / 100;
    const s = { v: 1, n: this.name, c: this.color, h: Math.round(g.state.health), t: Date.now() };
    if (riding) { s.m = 'dragon'; s.p = [r2(D.pos.x), r2(D.pos.y), r2(D.pos.z)]; s.y = r2(D.yaw); s.pt = r2(D.pitch || 0); s.rl = r2(D.roll || 0); }
    else if (g.car) { const c = g.car; s.m = 'car'; s.k = c.model; s.p = [r2(c.pos.x), r2(c.pos.y), r2(c.pos.z)]; s.q = [c.quat.x, c.quat.y, c.quat.z, c.quat.w].map(v => Math.round(v * 1000) / 1000); }
    else { s.m = P.dead ? 'dead' : 'foot'; s.p = [r2(P.position.x), r2(P.position.y), r2(P.position.z)]; s.y = r2(P.yaw); s.ai = g.state.aiming ? 1 : 0; s.cr = P.crouch ? 1 : 0; s.air = P.state === 'air' ? 1 : 0; }
    return s;
  }
  // ---------------------------------------------------------------- others in
  _peer(p) {
    if (p.sameTab) { this.myPeer = p.peer; return; }
    const s = p.presence || {}; const pos = vec(s.p); if (!pos) return;
    let r = this.remotes.get(p.peer);
    if (!r) { r = { peer: p.peer, samples: [], name: 'Traveller', color: 0xffffff, mode: '', pos: new THREE.Vector3(...pos), yaw: 0, remote: true, height: 1.75, radius: 0.45, dead: false }; this.remotes.set(p.peer, r); }
    r.name = cleanName(s.n); r.color = COLORS.includes(s.c) ? s.c : 0xffffff; r.health = num(s.h, 100);
    r.samples.push({ at: performance.now(), p: pos, y: num(s.y), pt: num(s.pt), rl: num(s.rl), q: Array.isArray(s.q) && s.q.length === 4 ? s.q.map(v => num(v)) : null, m: String(s.m || 'foot'), k: String(s.k || ''), ai: !!s.ai, cr: !!s.cr });
    if (r.samples.length > 6) r.samples.shift();
  }
  _drop(peer) { const r = this.remotes.get(peer); if (!r) return; this._clearVisual(r); r.tag && this.g.scene.remove(r.tag); this.remotes.delete(peer); }
  _clearVisual(r) {
    const S = this.g.scene;
    if (r.human) { S.remove(r.human.root); r.human = null; }
    if (r.car) { S.remove(r.car); r.car = null; }
    if (r.dragon) { S.remove(r.dragon.root); r.dragon = null; }
  }
  _visual(r, mode, k) {
    if (r.mode === mode && r.k === k) return;
    const g = this.g; this._clearVisual(r); r.mode = mode; r.k = k;
    if (mode === 'car' && g.vehicles.models[k]) { r.car = g.vehicles.models[k].root.clone(true); g.scene.add(r.car); r.height = 1.4; r.radius = 1.6; }
    else if (mode === 'dragon' && g.dragon) { r.dragon = g.dragon.ghost(); g.scene.add(r.dragon.root); r.height = 4; r.radius = 4; }
    else { r.human = g.humans.spawn('rook', { tint: r.color, hair: 0xd8b070 }); g.attachPistol(r.human); r.human.pistol.visible = false; g.scene.add(r.human.root); r.human.play('idle', 0); r.anim = 'idle'; r.height = 1.75; r.radius = 0.45; }
    if (!r.tag) { r.tag = nameTag(r.name, r.color); g.scene.add(r.tag); r.tagName = r.name; }
  }
  // ---------------------------------------------------------------- per frame
  update(dt) {
    this.t += dt;
    if (this.R && (this.sendT -= dt) <= 0) { this.sendT = 0.1; this.R.presence(this._mine()).catch(() => {}); }
    const now = performance.now() - 120;
    for (const r of this.remotes.values()) {
      const S = r.samples; if (!S.length) continue;
      let a = S[0], b = S[S.length - 1];
      for (let i = 0; i < S.length - 1; i++) if (S[i].at <= now && S[i + 1].at >= now) { a = S[i]; b = S[i + 1]; break; }
      const k = b.at > a.at ? THREE.MathUtils.clamp((now - a.at) / (b.at - a.at), 0, 1.3) : 1;
      const prev = r.pos.clone();
      r.pos.set(a.p[0] + (b.p[0] - a.p[0]) * k, a.p[1] + (b.p[1] - a.p[1]) * k, a.p[2] + (b.p[2] - a.p[2]) * k);
      let dy = b.y - a.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); r.yaw = a.y + dy * Math.min(1, k);
      const sp = prev.distanceTo(r.pos) / Math.max(dt, 1e-3);
      this._visual(r, b.m === 'dead' ? 'foot' : b.m, b.k); r.dead = b.m === 'dead';
      if (r.human) {
        const H = r.human; H.root.position.copy(r.pos); H.root.rotation.y = r.yaw;
        const want = r.dead ? 'death' : b.cr ? (sp > 0.5 ? 'crouchWalk' : 'crouch') : sp < 0.3 ? 'idle' : sp < 2.6 ? 'walk' : sp < 5.8 ? 'jog' : 'run';
        if (want !== r.anim) { if (want === 'death') H.oneShot('death', { fade: 0.1 }); else H.play(want, 0.2); r.anim = want; }
        if (b.ai !== r.aim) { r.aim = b.ai; H.setUpper(b.ai ? 'pistolAim' : null, 0.12); H.pistol.visible = b.ai; }
        H.update(dt);
      }
      if (r.car) { r.car.position.copy(r.pos); if (b.q) r.car.quaternion.set(b.q[0], b.q[1], b.q[2], b.q[3]).normalize(); r.car.position.y -= 0.6; }
      if (r.dragon) { r.dragon.root.position.copy(r.pos); r.dragon.root.rotation.set(-b.pt, r.yaw, b.rl, 'YXZ'); r.dragon.mixer.update(dt); }
      if (r.tag) {
        if (r.tagName !== r.name) { this.g.scene.remove(r.tag); r.tag = nameTag(r.name, r.color); this.g.scene.add(r.tag); r.tagName = r.name; }
        r.tag.position.set(r.pos.x, r.pos.y + (r.mode === 'dragon' ? 6 : r.mode === 'car' ? 2.4 : 2.25), r.pos.z);
        const d = r.tag.position.distanceTo(this.g.camera.position); r.tag.scale.set(1.6, 0.4, 1).multiplyScalar(THREE.MathUtils.clamp(d / 14, 0.8, 6));
      }
    }
    if ((this._lt = (this._lt || 0) + dt) > 0.5) { this._lt = 0; this.g.hud.players = [...this.remotes.values()].map(r => ({ x: r.pos.x, z: r.pos.z, color: HEX(r.color), name: r.name })); }
  }
  // remote avatars as shooting targets (game.fire)
  targets() { return [...this.remotes.values()].filter(r => !r.dead && r.mode !== 'dragon'); }
  shot(from, to, target, dmg) {
    if (!this.R) return;
    const r2 = (v) => Math.round(v * 100) / 100;
    this.R.emit('shot', { f: [r2(from.x), r2(from.y), r2(from.z)], t: [r2(to.x), r2(to.y), r2(to.z)], hit: target ? target.peer : null, d: Math.round(dmg) }).catch(() => {});
  }
  _onShot(m) {
    if (m.sameTab || !m.data) return;
    const f = vec(m.data.f), t = vec(m.data.t); if (!f || !t) return;
    const g = this.g, A = new THREE.Vector3(...f), B = new THREE.Vector3(...t);
    if (A.distanceTo(g.camera.position) > 400) return;
    g.tracer(A, B); g.audio.play('gun', A, 1.2);
    if (m.data.hit && m.data.hit === this.myPeer && g.state.health > 0 && !g.player.dead) {
      const dmg = THREE.MathUtils.clamp(num(m.data.d, 20), 0, 60), who = this.remotes.get(m.peer);
      g.state.health -= dmg; g.hud.hurt(); g.audio.play('hurt'); g.cam.shake = Math.max(g.cam.shake, 0.6);
      if (g.state.health <= 0) { this.R?.emit('ko', { by: m.peer }).catch(() => {}); g.hud.toast(`Taken down by ${who ? who.name : 'a rival'}`, 2.5); }
    }
  }
  _onKo(m) {
    if (!m.data) return;
    const victim = this.remotes.get(m.peer); const name = victim ? victim.name : 'a rival';
    if (m.data.by === this.myPeer) { this.g.state.gold += 50; this.g.hud.toast(`You took down ${name} · +50 gold`, 2.5); this.g.audio.play('coins'); }
  }
  // chat
  openChat() { if (!this.R) return; this.input.classList.add('on'); this.g.input.enabled = false; this.g.input.keys.clear(); document.exitPointerLock?.(); setTimeout(() => this.input.focus(), 0); }
  closeChat() { this.input.value = ''; this.input.classList.remove('on'); this.input.blur(); this.g.input.enabled = true; }
  get chatting() { return this.input.classList.contains('on'); }
  say(text) { this.R?.emit('chat', { t: String(text).slice(0, 120) }).catch(() => {}); }
  _onChat(m) {
    const t = typeof m.data?.t === 'string' ? m.data.t.replace(/[\u0000-\u001f​-‏‪-‮]/g, '').slice(0, 120) : ''; if (!t) return;
    const who = m.sameTab ? { name: this.name, color: this.color } : this.remotes.get(m.peer) || { name: 'Traveller', color: 0xffffff };
    const row = document.createElement('div'), b = document.createElement('b'); b.textContent = who.name; b.style.color = HEX(who.color);
    row.append(b, document.createTextNode(t)); this.chatEl.appendChild(row); while (this.chatEl.children.length > 6) this.chatEl.firstChild.remove();
  }
  _renderList() {
    const el = this.listEl; el.textContent = '';
    const head = document.createElement('b');
    head.textContent = this.status === 'solo' ? 'Exploring solo · multiplayer could not connect' : this.status === 'offline' ? 'Connecting…' : `Room ${this.roomName} · ${this.remotes.size + 1} here`;
    el.appendChild(head);
    const me = document.createElement('span'); me.textContent = `${this.name} (you)`; me.style.color = HEX(this.color); el.appendChild(me);
    for (const r of this.remotes.values()) { const s = document.createElement('span'); s.textContent = r.name; s.style.color = HEX(r.color); el.appendChild(s); }
  }
}

function nameTag(name, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.font = '600 30px "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(10,12,18,.85)'; g.strokeText(name, 128, 32); g.fillStyle = HEX(color); g.fillText(name, 128, 32);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true })); s.renderOrder = 10; return s;
}
