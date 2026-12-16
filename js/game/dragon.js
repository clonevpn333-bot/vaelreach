// Seren, the wyrm (model: "Animated Dragon Three Motion Loops" by LasquetiSpice, CC-BY; one 'Flying' loop).
// Camera-relative flight: she turns toward where you look, W beats the wings, Shift for a dive-speed boost,
// S slows to a hover, Space climbs, C / Ctrl sinks. LMB / F breathes fire. E near the ground to dismount.
// G whistles for her once she is your mount.
import * as THREE from 'three';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { loader } from './humans.js';
import { unifyMaterials } from '../core/pipeline.js';

const SCALE = 1.5;            // ~21 m wingspan
const BODY_Y = 7.6;           // body height above the model origin in the source animation
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');

class Flames {
  constructor(scene, n = 420) {
    this.n = n; this.i = 0;
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3); this.life = new Float32Array(n); this.max = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3); this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aT = new THREE.BufferAttribute(new Float32Array(n), 1); this.aT.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('t', this.aT);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uH: { value: 720 } },
      vertexShader: `attribute float t; varying float vT; uniform float uH;
        void main() { vT = t; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = t <= 0.0 ? 0.0 : (0.6 + 5.0 * (1.0 - t)) * uH / -mv.z; }`,
      fragmentShader: `varying float vT;
        void main() { if (vT <= 0.0) discard; float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.1, r);
          vec3 hot = vec3(1.0, 0.95, 0.7), mid = vec3(1.0, 0.45, 0.08), smoke = vec3(0.12, 0.08, 0.06);
          vec3 c = vT > 0.6 ? mix(mid, hot, (vT - 0.6) / 0.4) : mix(smoke, mid, smoothstep(0.1, 0.6, vT));
          gl_FragColor = vec4(c * (vT > 0.25 ? 1.25 : 0.5), a * min(1.0, vT * 3.0) * 0.8); }`,
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false; scene.add(this.points);
  }
  emit(p, v, life) { const i = this.i = (this.i + 1) % this.n; this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3); this.life[i] = this.max[i] = life; }
  update(dt, h) {
    this.points.material.uniforms.uH.value = h;
    const P = this.pos, V = this.vel, T = this.aT.array;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { T[i] = 0; continue; }
      this.life[i] -= dt; const k = i * 3, drag = Math.exp(-dt * 2.2);
      V[k] *= drag; V[k + 1] = V[k + 1] * drag + dt * 4; V[k + 2] *= drag;
      P[k] += V[k] * dt; P[k + 1] += V[k + 1] * dt; P[k + 2] += V[k + 2] * dt;
      T[i] = Math.max(0, this.life[i] / this.max[i]);
    }
    this.aPos.needsUpdate = true; this.aT.needsUpdate = true;
  }
}

export class Dragon {
  static async create(opts) { const d = new Dragon(opts); await d._load(); return d; }
  constructor({ scene, world, audio }) {
    Object.assign(this, { scene, world, audio });
    this.state = 'away'; this.pos = new THREE.Vector3(0, -1000, 0); this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0; this.roll = 0; this.speed = 0; this.rider = null; this.fireOn = false; this.fireT = 0;
    this.burnables = []; this.unlocked = false; this.hp = 100;
  }
  async _load() {
    const g = await loader.loadAsync('models/lineup/dragon_ls.glb');
    this.src = g; this.root = new THREE.Group(); this.model = skeletonClone(g.scene); unifyMaterials(this.model);
    this.model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.model.scale.setScalar(SCALE); this.model.position.set(0, -BODY_Y * SCALE, 0);
    this.root.add(this.model); this.root.visible = false; this.scene.add(this.root);
    this.mixer = new THREE.AnimationMixer(this.model); this.act = this.mixer.clipAction(g.animations[0]); this.act.play();
    const find = (re) => { let r = null; this.model.traverse(n => { if (!r && n.isBone && re.test(n.name)) r = n; }); return r; };
    this.head = find(/^head/); this.jaw = find(/^jaw_01/) || this.head; this.saddle = find(/^spine_07/) || find(/^spine/);
    this.flames = new Flames(this.scene);
    this.light = new THREE.PointLight(0xff7a2a, 0, 40, 2); this.scene.add(this.light);
  }
  ground(x, z) { return Math.max(this.world.sample(x, z), this.world.water(x, z)); }
  // fly in from the sky and hover beside p
  call(p, camYaw = 0) {
    if (!this.root || this.state === 'ridden') return;
    const a = camYaw + Math.PI * 0.75;
    this.target = new THREE.Vector3(p.x + Math.sin(a) * 11, 0, p.z + Math.cos(a) * 11); this.target.y = this.ground(this.target.x, this.target.z) + 4.5;
    if (this.state === 'away') { this.pos.set(this.target.x - Math.sin(a) * 260, this.target.y + 140, this.target.z - Math.cos(a) * 260); this.speed = 40; }
    this.state = 'arriving'; this.root.visible = true; this.audio?.play('roar', this.pos, 2);
  }
  // a visual-only copy for other players' dragons (multiplayer)
  ghost() {
    const root = new THREE.Group(), m = skeletonClone(this.src.scene); unifyMaterials(m);
    m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    m.scale.setScalar(SCALE); m.position.set(0, -BODY_Y * SCALE, 0); root.add(m);
    const mixer = new THREE.AnimationMixer(m); mixer.clipAction(this.src.animations[0]).play();
    return { root, mixer };
  }
  near(p, r = 18) { return this.state === 'waiting' && Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < r && Math.abs(p.y - this.pos.y) < 9; }
  mount(human) {
    this.rider = human; this.state = 'ridden'; human.play('drive', 0.2);
    this.speed = Math.max(this.speed, 6);
  }
  canDismount() { return this.state === 'ridden' && this.pos.y - this.ground(this.pos.x, this.pos.z) < 12 && this.speed < 16; }
  dismount() {
    const h = this.rider; if (!h) return null; this.rider = null; this.state = 'waiting'; this.speed = 0;
    const r = _v.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(6);
    const out = new THREE.Vector3(this.pos.x + r.x, 0, this.pos.z + r.z); out.y = this.world.sample(out.x, out.z) + 0.3;
    return out;
  }
  // ---- flight (ridden): input I, camera cam (FollowCam)
  fly(dt, I, cam) {
    const fwdIn = I ? I.move.z : 0, boost = I?.down('ShiftLeft', 'ShiftRight'), up = I?.down('Space') ? 1 : 0, down = I?.down('KeyC', 'ControlLeft') ? 1 : 0;
    // target heading = camera heading; target pitch from where the camera looks (below the horizon = dive)
    const wantYaw = cam.yaw + Math.PI, wantPitch = THREE.MathUtils.clamp(-(cam.pitch - 0.2) * 1.3 + (up - down) * 0.55, -1.0, 0.9);
    let dy = Math.atan2(Math.sin(wantYaw - this.yaw), Math.cos(wantYaw - this.yaw));
    const turn = THREE.MathUtils.clamp(dy, -1, 1) * (this.speed < 12 ? 2.4 : 1.5);
    this.yaw += turn * dt; this.pitch += (wantPitch - this.pitch) * Math.min(1, dt * 2.2);
    this.roll += (THREE.MathUtils.clamp(-turn * 0.55 * Math.min(1, this.speed / 20), -0.85, 0.85) - this.roll) * Math.min(1, dt * 3);
    // speed: wingbeats, gravity along the flight path, drag
    const want = fwdIn < -0.2 ? 0 : fwdIn > 0.2 ? (boost ? 64 : 38) : 24;
    this.speed += (want - this.speed) * Math.min(1, dt * (want > this.speed ? 0.7 : 1.4)) - Math.sin(this.pitch) * 9.81 * dt * 0.6;
    this.speed = THREE.MathUtils.clamp(this.speed, 0, 80);
    const hover = this.speed < 10;
    const cp = Math.cos(this.pitch);
    this.vel.set(Math.sin(this.yaw) * cp * this.speed, Math.sin(this.pitch) * this.speed, Math.cos(this.yaw) * cp * this.speed);
    if (hover) this.vel.y = (up - down) * 7;
    this.pos.addScaledVector(this.vel, dt);
    // never into the ground or the sea; level out instead
    const floor = this.ground(this.pos.x, this.pos.z) + 3.2;
    if (this.pos.y < floor) { this.pos.y += (floor - this.pos.y) * Math.min(1, dt * 8); if (this.pitch < 0) this.pitch *= 0.8; }
    this.pos.y = Math.min(this.pos.y, 720);
    this.fireOn = !!I && ((I.buttons & 1) && I.locked || I.down('KeyF') || (I.padTrig?.rt > 0.5));
  }
  _hoverTo(dt, target) {
    const d = _v.subVectors(target, this.pos), dist = d.length();
    const want = Math.min(42, dist * 0.6); this.speed += (want - this.speed) * Math.min(1, dt * 1.5);
    if (dist > 0.5) { d.divideScalar(dist); this.pos.addScaledVector(d, Math.min(dist, this.speed * dt)); const y = Math.atan2(d.x, d.z); this.yaw += Math.atan2(Math.sin(y - this.yaw), Math.cos(y - this.yaw)) * Math.min(1, dt * 2); this.pitch += (Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) * 0.5 - this.pitch) * Math.min(1, dt * 2); }
    this.roll *= 1 - Math.min(1, dt * 2);
    return dist;
  }
  update(dt, ctx) {
    if (!this.root) return;
    if (this.state === 'arriving') { if (this._hoverTo(dt, this.target) < 1.5) { this.state = 'waiting'; this.onArrive?.(); } }
    else if (this.state === 'waiting') { this.pitch *= 0.95; this.speed *= 0.9; this.pos.y += (this.ground(this.pos.x, this.pos.z) + 4.5 - this.pos.y) * Math.min(1, dt); if (ctx.playerPos.distanceTo(this.pos) > 400) this.leave(); }
    else if (this.state === 'leaving') { this.pos.y += dt * 30; this.pos.x += Math.sin(this.yaw) * 40 * dt; this.pos.z += Math.cos(this.yaw) * 40 * dt; if ((this.leaveT -= dt) <= 0) { this.state = 'away'; this.root.visible = false; } }
    if (this.state === 'away') return;
    // pose
    this.root.position.copy(this.pos);
    this.root.quaternion.setFromEuler(_e.set(-this.pitch, this.yaw, this.roll));
    const flap = this.state === 'ridden' ? (this.speed < 10 ? 1.5 : 0.7 + (this.speed > 40 ? 0.2 : 0.6) * (1 - this.speed / 80)) : 1.2;
    this.mixer.timeScale = flap; this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    // rider on the shoulders
    if (this.rider && this.saddle) {
      this.saddle.getWorldPosition(_w); const R = this.rider.root;
      R.position.copy(_w).addScaledVector(_v.set(0, 1, 0).applyQuaternion(this.root.quaternion), 0.55 * SCALE);
      R.quaternion.copy(this.root.quaternion); this.rider.update(dt);
    }
    // fire
    this.fireT -= dt;
    if (this.fireOn && this.state === 'ridden') {
      (this.jaw || this.head).getWorldPosition(_w);
      const f = _v.set(0, 0, 1).applyQuaternion(this.root.quaternion);
      for (let k = 0; k < 10; k++) {
        const sp = 34 + Math.random() * 14, j = 0.13;
        this.flames.emit(_w.clone().addScaledVector(f, 1.5), new THREE.Vector3(f.x + (Math.random() - 0.5) * j, f.y + (Math.random() - 0.5) * j - 0.08, f.z + (Math.random() - 0.5) * j).multiplyScalar(sp).add(this.vel), 0.7 + Math.random() * 0.5);
      }
      this.light.position.copy(_w).addScaledVector(f, 8); this.light.intensity = 500 + Math.random() * 250;
      if (this.fireT <= 0) { this.fireT = 0.12; ctx.burn?.(_w.clone(), f.clone(), 52, 0.3); this.audio?.play('whoosh', this.pos, 0.7); }
    } else this.light.intensity *= 0.8;
    this.flames.update(dt, ctx.viewportH || 720);
  }
  leave() { if (this.state === 'ridden') return; this.state = 'leaving'; this.leaveT = 6; }
}
