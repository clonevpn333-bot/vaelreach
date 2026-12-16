// Street races: the Canyon Run loop around the Dustgate mesas (world.track) plus point-to-point sprints along the
// roads between towns. Drive into a chequered start beam and press E: three AI rivals line up, 3-2-1-GO, follow the
// beams; gold for a podium. AI rivals are AIDriver pure-pursuit cars (vehicles.js) on Jolt wheeled-vehicle physics.
import * as THREE from 'three';
import { AIDriver, CAR_NAMES } from './vehicles.js';

const resample = (pts, step, loop) => {
  const src = loop ? [...pts, pts[0]] : pts, out = [[src[0][0], src[0][1]]];
  let carry = 0;
  for (let i = 1; i < src.length; i++) {
    const a = src[i - 1], b = src[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = step - carry;
    while (t <= L) { out.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); t += step; }
    carry = L - (t - step);
  }
  if (loop) out.pop();
  return out;
};

const BEAM_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BEAM_F = `uniform vec3 uCol; uniform float uTime; varying vec2 vUv;
void main(){ float a = (1.0 - vUv.y) * (0.35 + 0.15 * sin(vUv.y * 40.0 - uTime * 6.0));
  float chk = step(0.5, fract(vUv.x * 12.0)) == step(0.5, fract(vUv.y * 30.0)) ? 1.0 : 0.6;
  gl_FragColor = vec4(uCol * 2.2 * chk, a * smoothstep(0.0, 0.08, vUv.y + 0.02)); }`;

export function beam(color, r = 6, h = 70) {
  const g = new THREE.Group();
  const m = new THREE.ShaderMaterial({ vertexShader: BEAM_V, fragmentShader: BEAM_F, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uCol: { value: new THREE.Color(color) }, uTime: { value: 0 } } });
  const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 32, 1, true), m); c.position.y = h / 2; c.renderOrder = 9;
  const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.6, r, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.15;
  g.add(c, ring); g.userData.mat = m; return g;
}

export class Races {
  constructor(game) {
    this.g = game; const w = game.world; this.list = []; this.active = null; this.cool = 0;
    if (w.track?.length) this.list.push({ id: 'canyon', name: 'Canyon Run', path: resample(w.track.map(p => Array.isArray(p) ? p : [p.x, p.z]), 6, true), loop: true, laps: 2, reward: [400, 200, 100] });
    const byName = Object.fromEntries(w.towns.map(t => [t.id, t]));
    const roads = [...w.roads].map(rd => ({ rd, len: rd.pts.reduce((a, p, i) => i ? a + Math.hypot(p[0] - rd.pts[i - 1][0], p[1] - rd.pts[i - 1][1]) : 0, 0) }))
      .filter(r => r.len > 500 && byName[r.rd.from] && byName[r.rd.to]).sort((a, b) => b.len - a.len).slice(0, 5);
    for (const { rd, len } of roads) {
      const A = byName[rd.from], B = byName[rd.to];
      // start just outside the departure town, finish at the arrival town's edge
      const pts = rd.pts.filter(p => Math.hypot(p[0] - A.x, p[1] - A.z) > A.r * 0.75 && Math.hypot(p[0] - B.x, p[1] - B.z) > B.r * 0.4);
      if (pts.length < 10) continue;
      this.list.push({ id: rd.from + '-' + rd.to, name: `${A.name} → ${B.name}`, path: resample(pts, 6, false), loop: false, laps: 1, reward: [Math.round(len * 0.25), Math.round(len * 0.12), Math.round(len * 0.06)] });
    }
    // off-road rally trials from the wilds: solo, against the clock
    for (const T of (w.trials || [])) this.list.push({ id: 'trial-' + T.name, name: T.name, path: resample(T.path, 6, false), loop: false, laps: 1, solo: true, par: T.par, reward: [600, 300, 150] });
    for (const r of this.list) {
      const p = r.path, a = p[0], b = p[2];
      r.start = { x: a[0], z: a[1], yaw: Math.atan2(b[0] - a[0], b[1] - a[1]) };
      r.marker = beam(r.solo ? 0x3ad8ff : 0xff3b6b, 6, 60); r.marker.position.set(a[0], w.sample(a[0], a[1]), a[1]); game.scene.add(r.marker);
      r.mm = { x: a[0], z: a[1], color: r.solo ? '#3ad8ff' : '#ff3b6b', size: 7, ring: true }; game.hud.markers.push(r.mm);
    }
    this.cpBeam = beam(0xffd23f, 9, 80); this.cpBeam.visible = false; game.scene.add(this.cpBeam);
    this.cpMarker = { x: 0, z: 0, color: '#ffd23f', size: 6 };
  }
  // the race marker the player's car is in (for the E prompt)
  markerAt(p) { if (this.active || this.cool > 0) return null; return this.list.find(r => Math.hypot(r.start.x - p.x, r.start.z - p.z) < 9) || null; }
  _grid(r, slot) {
    const { x, z, yaw } = r.start, fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
    const row = Math.floor(slot / 2), lat = slot % 2 ? -2.8 : 2.8;
    const px = x - fx * (row * 9 + 4) + rx * lat, pz = z - fz * (row * 9 + 4) + rz * lat;
    return { pos: new THREE.Vector3(px, this.g.world.sample(px, pz), pz), yaw };
  }
  start(r) {
    const G = this.g, V = G.vehicles, car = G.car; if (!car) return;
    const s0 = this._grid(r, 0); car.car.reset(s0.pos.clone().setY(s0.pos.y + 1.0), s0.yaw);
    const pool = CAR_NAMES.filter(n => n !== car.model && ['sport', 'hyper', 'gt'].includes(V.models[n].cls));
    const rivals = [];
    for (let k = 1; k <= (r.solo ? 0 : 3); k++) {
      const s = this._grid(r, k), m = pool[(Math.random() * pool.length) | 0];
      // clear parked cars sitting on the grid
      for (const p of [...V.parked]) if (Math.hypot(p.x - s.pos.x, p.z - s.pos.z) < 6) V.activate(p);
      const c = V.spawn(m, s.pos, s.yaw, { keep: true }); c.driver = 'ai';
      rivals.push({ c, ai: new AIDriver(c, r.path, { loop: r.loop, skill: 0.75 + Math.random() * 0.25, lane: (k % 2 ? -1 : 1) * 1.5 }), lap: 0, last: 0, done: 0 });
    }
    const n = r.path.length;
    this.active = { r, rivals, t: -3.5, lap: 0, i: 0, last: 0, cpEvery: Math.max(8, Math.round(90 / 6)), next: Math.max(8, Math.round(90 / 6)), finished: [], n, offT: 0 };
    r.marker.visible = false; this.cpBeam.visible = true; G.hud.markers.push(this.cpMarker);
    G.story?.raceStart(r);
    G.hud.announce(r.name, r.solo ? `Rally · gold ${fmt(r.par[0])} · silver ${fmt(r.par[1])} · bronze ${fmt(r.par[2])}` : r.loop ? `${r.laps} laps · beat three rivals` : 'Sprint · first to the finish');
  }
  _progress(lapObj, pos, path, loop) {
    const n = path.length; let best = lapObj.i, bd = 1e18;
    for (let k = -6; k < 40; k++) { let j = lapObj.i + k; if (loop) j = (j + n) % n; else if (j < 0 || j >= n) continue; const d = (path[j][0] - pos.x) ** 2 + (path[j][1] - pos.z) ** 2; if (d < bd) { bd = d; best = j; } }
    if (loop && lapObj.i > n - 20 && best < 20) lapObj.lap++;
    if (loop && lapObj.i < 20 && best > n - 20 && lapObj.lap > 0) lapObj.lap--;
    lapObj.i = best; return Math.sqrt(bd);
  }
  end(msg, sub, place = 99) {
    const A = this.active, G = this.g; if (!A) return;
    G.story?.raceEnd(A.r, place);
    for (const rv of A.rivals) { rv.c.driver = null; rv.c.keep = false; }
    this.cpBeam.visible = false; A.r.marker.visible = true;
    const i = G.hud.markers.indexOf(this.cpMarker); if (i >= 0) G.hud.markers.splice(i, 1);
    this.active = null; this.cool = 4; G.state.race = '';
    G.hud.announce(msg, sub || '');
  }
  update(dt) {
    this.cool -= dt;
    for (const r of this.list) r.marker.userData.mat.uniforms.uTime.value += dt;
    this.cpBeam.userData.mat.uniforms.uTime.value += dt;
    const A = this.active; if (!A) return;
    const G = this.g, r = A.r, P = r.path, n = A.n, car = G.car;
    A.t += dt;
    // countdown: hold everyone on the brakes
    if (A.t < 0) {
      for (const rv of A.rivals) { rv.c.ctl.f = 0; rv.c.ctl.b = 1; rv.c.ctl.s = 0; }
      if (car) { car.ctl.b = 1; car.ctl.f = 0; }
      const k = Math.ceil(-A.t); if (k !== A.cd) { A.cd = k; G.audio.play('alert'); G.state.race = `<b>${k}</b>`; }
      return;
    }
    if (A.cd !== 0) { A.cd = 0; G.audio.play('alert'); G.hud.announce('GO!', '', 1); }
    for (const rv of A.rivals) {
      if (rv.done) { rv.c.ctl.f = 0; rv.c.ctl.b = 0.6; continue; }
      const wasI = rv.ai.i; rv.ai.update(dt);
      if (r.loop && wasI > n - 20 && rv.ai.i < 20) rv.lap++;
      if ((r.loop && rv.lap >= r.laps) || (!r.loop && rv.ai.i >= n - 3)) { rv.done = A.t; A.finished.push('ai'); }
    }
    // player progress
    const pp = car ? car.pos : G.player.position;
    const off = this._progress(A, pp, P, r.loop);
    const s = A.lap * n + A.i;
    if (s >= A.next && off < 22) A.next += A.cpEvery;
    const ci = r.loop ? A.next % n : Math.min(n - 1, A.next), cp = P[ci];
    this.cpBeam.position.set(cp[0], G.world.sample(cp[0], cp[1]), cp[1]); this.cpMarker.x = cp[0]; this.cpMarker.z = cp[1];
    // ranking by distance travelled along the path
    const mine = s, ahead = A.rivals.filter(rv => rv.done || rv.lap * n + rv.ai.i > mine).length;
    const pos = ahead + 1; A.pos = pos;
    const fin = (r.loop && A.lap >= r.laps) || (!r.loop && A.i >= n - 3 && off < 25);
    if (fin && r.solo) {
      const medal = r.par.findIndex(p => A.t <= p), gold = medal >= 0 ? r.reward[medal] : 25;
      G.state.gold += gold; G.audio.play('coins');
      this.end(medal >= 0 ? ['GOLD', 'SILVER', 'BRONZE'][medal] + ' medal' : 'Finished', `${fmt(A.t)} · +${gold} gold`, medal + 1 || 4);
      return;
    }
    if (fin) {
      const place = A.finished.length + 1, gold = r.reward[place - 1] || 0;
      G.state.gold += gold; if (gold) G.audio.play('coins');
      this.end(place === 1 ? 'You won!' : `Finished ${['1st', '2nd', '3rd', '4th'][place - 1]}`, `${fmt(A.t)}${gold ? ` · +${gold} gold` : ''}`, place);
      return;
    }
    // abandon: out of the car or far off course for too long
    if (!car || off > 140) A.offT += dt; else A.offT = 0;
    if (A.offT > 8) { this.end('Race abandoned'); return; }
    if (r.solo) { const nx = r.par.find(p => A.t <= p); G.state.race = `${r.name}<br><b>${fmt(A.t)}</b>${nx ? ` · ${['gold', 'silver', 'bronze'][r.par.indexOf(nx)]} by ${fmt(nx)}` : ''}`; return; }
    G.state.race = `${r.name}<br><b>${['1st', '2nd', '3rd', '4th'][pos - 1]}</b> / 4${r.loop ? ` · lap ${Math.min(r.laps, A.lap + 1)}/${r.laps}` : ''} · ${fmt(A.t)}`;
  }
}
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t % 1) * 10)}`;
