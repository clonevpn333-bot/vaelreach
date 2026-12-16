// Third-person on-foot controller: Jolt CharacterVirtual + Wicked Engine human + follow camera.
// States: ground (walk/jog/sprint/crouch), air (jump/fall), swim. Vehicles/dragon take over via `mount`.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), vq = new THREE.Quaternion();

export class FollowCam {
  constructor(camera, world, physics) {
    this.cam = camera; this.world = world; this.physics = physics;
    this.yaw = Math.PI; this.pitch = 0.18; this.dist = 4.2; this.wantDist = 4.2; this.height = 1.55;
    this.target = new THREE.Vector3(); this.lead = new THREE.Vector3(); this.shake = 0; this.fovKick = 0; this.side = 0.45;
    this.roll = 0; this.dip = 0; this.dipV = 0; this.t = 0; this.idle = 0; this.bob = 0;
  }
  // opts: vel (focus velocity, for look-ahead), leadK, roll (target roll rad), bob (0..1), recentre (yaw to ease toward, or null)
  update(dt, input, focus, { minDist = 1.2, maxDist = 14, height = this.height, baseFov = 60, vel = null, leadK = 0.22, roll = 0, bob = 0, recentre = null } = {}) {
    this.t += dt;
    const looking = input && Math.abs(input.look.x) + Math.abs(input.look.y) > 0.0015;
    if (input) {
      this.yaw -= input.look.x; this.pitch = THREE.MathUtils.clamp(this.pitch + input.look.y, -0.9, 1.25);
      this.wantDist = THREE.MathUtils.clamp(this.wantDist + input.wheel * 0.6, minDist, maxDist);
    }
    this.idle = looking ? 0 : this.idle + dt;
    if (recentre != null && this.idle > 2.2) { let d = recentre - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yaw += d * Math.min(1, dt * 0.9); }
    // look-ahead: the frame leads the motion a little so fast movement is not stuck to the screen centre
    if (vel) this.lead.lerp(v3.set(vel.x * leadK, 0, vel.z * leadK).clampLength(0, 6), 1 - Math.pow(0.08, dt)); else this.lead.multiplyScalar(Math.pow(0.05, dt));
    // landing dip (critically damped spring)
    this.dipV += (-this.dip * 90 - this.dipV * 16) * dt; this.dip += this.dipV * dt;
    const bobY = bob * Math.sin(this.t * 13) * 0.035, bobX = bob * Math.sin(this.t * 6.5) * 0.03;
    if (!this.init) { this.target.set(focus.x, focus.y + height, focus.z); this.init = true; }
    this.target.lerp(v1.set(focus.x + this.lead.x, focus.y + height + this.dip + bobY, focus.z + this.lead.z), 1 - Math.pow(0.0005, dt));
    const cp = Math.cos(this.pitch), dir = v2.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    // shoulder offset
    const side = v3.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(this.side * Math.min(1, this.dist / 4) + bobX);
    let d = this.wantDist;
    const hit = this.physics?.raycast(this.target, dir, d + 0.3);
    if (hit) d = Math.max(0.6, hit.t - 0.3);
    this.dist += (d - this.dist) * (d < this.dist ? 1 : 1 - Math.pow(0.05, dt));
    const p = this.cam.position.copy(this.target).addScaledVector(dir, this.dist).add(side);
    const gy = this.world.sample(p.x, p.z) + 0.4; if (p.y < gy) p.y = gy;
    const wy = this.world.water(p.x, p.z); if (p.y < wy + 0.25 && p.y > wy - 0.6) p.y = wy + 0.25;
    this.cam.lookAt(v1.copy(this.target).add(side));
    // roll (car lean) and trauma shake (smooth, squared falloff)
    this.roll += (roll - this.roll) * Math.min(1, dt * 4);
    const tr = Math.min(1, this.shake), k = tr * tr, t = this.t * 24;
    this.cam.rotateZ(this.roll + k * 0.04 * (Math.sin(t * 1.1) + Math.sin(t * 2.3) * 0.5));
    this.cam.rotateX(k * 0.03 * (Math.sin(t * 1.7 + 1.3) + Math.sin(t * 3.1) * 0.5));
    this.cam.rotateY(k * 0.03 * (Math.sin(t * 1.3 + 2.1) + Math.sin(t * 2.9) * 0.5));
    this.shake = Math.max(0, this.shake - dt * 1.8);
    const fov = baseFov + this.fovKick; if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov += (fov - this.cam.fov) * Math.min(1, dt * 5); this.cam.updateProjectionMatrix(); }
  }
  land(strength) { this.dipV -= Math.min(4, strength * 1.6); }
  forward(out) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
}

export class Player {
  constructor({ scene, physics, world, human, pos }) {
    this.physics = physics; this.world = world; this.human = human;
    scene.add(human.root);
    this.char = physics.createCharacter(pos, { radius: 0.3, height: 1.05 });
    this.pos = new THREE.Vector3().copy(pos); this.vel = new THREE.Vector3(); this.yaw = 0;
    this.state = 'ground'; this.air = 0; this.speed = 0; this.mount = null; this.crouch = false;
    this.stamina = 1; this.health = 100; this.lockAim = false; this.dead = false; this.busy = 0;
    this.jumpBuffer = 0; this.coyote = 0; this.swimDepth = 1.25;
  }
  get position() { return this.pos; }
  knock(x, y, z) { this._knock = { x, y, z }; }
  update(dt, input, cam) {
    const H = this.human;
    if (this.mount) { H.update(dt); return; }
    if (this.dead) { H.update(dt); return; }
    const mv = input && !this.busy ? input.move : { x: 0, z: 0 };
    const fwd = cam.forward(v1), right = v2.set(-fwd.z, 0, fwd.x);
    const want = new THREE.Vector3().addScaledVector(fwd, mv.z).addScaledVector(right, mv.x);
    const mag = Math.min(1, want.length());
    const sprint = input && (input.down('ShiftLeft', 'ShiftRight') || input.padTrig?.ls) && this.stamina > 0.05 && mag > 0.5;
    const walk = input && input.down('AltLeft', 'KeyC') && !sprint;
    if (input?.hit('ControlLeft', 'KeyX')) this.crouch = !this.crouch;
    this.busy = Math.max(0, this.busy - dt);

    const water = this.world.water(this.pos.x, this.pos.z), ground = this.world.sample(this.pos.x, this.pos.z);
    const depth = water - this.pos.y;
    if (this.state !== 'swim' && depth > this.swimDepth && water - ground > this.swimDepth + 0.2) this.state = 'swim';
    if (this.state === 'swim' && (depth < this.swimDepth - 0.25 || water - ground < this.swimDepth)) this.state = 'ground';

    const top = this.state === 'swim' ? (sprint ? 3.2 : 2.0) : this.crouch ? 1.6 : sprint ? 7.4 : walk ? 1.7 : 4.3;
    const target = want.normalize().multiplyScalar(top * mag);
    this.char.velocity(this.vel);
    const onGround = this.char.onGround;
    const accel = this.state === 'swim' ? 3 : onGround ? 14 : 3;
    const hv = v1.set(this.vel.x, 0, this.vel.z);
    hv.lerp(target, 1 - Math.exp(-accel * dt));
    let vy = this.vel.y;
    if (onGround) { this.coyote = 0.12; } else this.coyote -= dt;
    if (input?.hit('Space', 'Pad0')) this.jumpBuffer = 0.15; else this.jumpBuffer -= dt;
    if (this.state === 'swim') {
      vy += (water - 0.55 - this.pos.y) * 6 * dt - vy * 2.5 * dt; // buoyancy toward the surface
    } else if (this.jumpBuffer > 0 && this.coyote > 0 && !this.crouch) {
      vy = 5.4; this.jumpBuffer = 0; this.coyote = 0; this.state = 'air'; H.oneShot('jumpStart', { fade: 0.08, timeScale: 1.4 });
    } else if (onGround && vy < 0.1) vy = -0.5; // keep contact (CharacterVirtual does not integrate gravity itself)
    else vy -= 9.81 * dt * (vy < 0 ? 1.5 : 1);
    if (this._knock) { hv.x += this._knock.x; hv.z += this._knock.z; vy = Math.max(vy, this._knock.y); this.state = 'air'; this._knock = null; }
    this.vel.set(hv.x, vy, hv.z);
    this.char.setVelocity(this.vel);
    this.char.update(dt, this.state === 'swim' ? 0 : 1);
    this.char.position(this.pos);
    // fell through the world? snap back onto the heightfield
    const gy = this.world.sample(this.pos.x, this.pos.z);
    if (this.pos.y < gy - 2) { this.pos.y = gy + 0.5; this.char.setPosition(this.pos); }

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    this.stamina = THREE.MathUtils.clamp(this.stamina + (sprint && this.speed > 3 ? -0.12 : 0.18) * dt, 0, 1);
    if (this.speed > 0.4 && !this.lockAim) {
      const ty = Math.atan2(this.vel.x, this.vel.z); let d = ty - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * (this.state === 'swim' ? 4 : 10));
    } else if (this.lockAim) { const ty = cam.yaw + Math.PI; let d = ty - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.yaw += d * Math.min(1, dt * 14); }
    // animation state
    if (this.state !== 'swim') {
      if (!this.char.onGround) { this.air += dt; if (this.air > 0.25) this.state = 'air'; }
      else { if (this.state === 'air' && this.air > 0.45) { H.oneShot('land', { fade: 0.06, timeScale: 1.6 }); cam.land?.(this.air); } this.air = 0; this.state = 'ground'; }
    }
    if (!H.shot) {
      const s = this.speed;
      if (this.state === 'swim') H.play(s > 0.4 ? 'swim' : 'swimIdle', 0.4, s > 0.4 ? 0.6 + s * 0.25 : 1);
      else if (this.state === 'air') H.play('fall', 0.25);
      else if (this.crouch) H.play(s > 0.3 ? 'crouchWalk' : 'crouch', 0.25, s > 0.3 ? s / 1.4 : 1);
      else if (s < 0.25) H.play('idle', 0.3);
      else if (s < 2.4) H.play('walk', 0.25, s / 1.45);
      else if (s < 5.6) H.play('jog', 0.25, s / 3.9);
      else H.play('run', 0.2, s / 6.6);
    }
    H.root.position.copy(this.pos);
    if (this.state === 'swim') H.root.position.y = water - 1.35;
    H.root.quaternion.setFromAxisAngle(UP, this.yaw);
    H.update(dt);
  }
  teleport(p) { this.pos.copy(p); this.char.setPosition(p); this.char.setVelocity(this.vel.set(0, 0, 0)); }
}
