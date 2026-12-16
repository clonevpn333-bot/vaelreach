// Bandit garrisons in the wild forts. Gunmen stand watch in the yard; when one sees you (or gets shot) the whole fort
// turns on you: they close to pistol range, strafe, and fire. Clear a fort for its bounty; it is retaken after a while.
import * as THREE from 'three';

const LOOKS = [{ tint: 0x3a2a22, hair: 0x1a1a1a }, { tint: 0x4a3a2a, hair: 0x3a2414 }, { tint: 0x2a2c30, hair: 0x111111 }, { tint: 0x5a2a20, hair: 0x2a1a10 }];
const SPAWN_R = 230, DESPAWN_R = 330, RETAKE = 600;
const SHOUTS = ['Intruder!', 'Over there! Shoot!', 'Nobody leaves!', 'Get them!', 'Behind the wall!'];

export class Bandits {
  constructor(game, forts) {
    this.g = game; this.forts = forts; this.live = []; this.t = 0;
    for (const f of forts) { f.members = []; f.alert = false; f.clearT = -1e9; }
  }
  targets() { return this.live; }
  _spawn(f) {
    const g = this.g, n0 = 5 + (f.name.length % 2);
    for (let i = 0; i < n0; i++) {
      const p = f.posts[i % f.posts.length].clone(); p.x += (Math.random() - 0.5) * 2; p.z += (Math.random() - 0.5) * 2;
      const h = g.humans.spawn('johnny', { ...LOOKS[i % LOOKS.length], scale: 0.97 + Math.random() * 0.08 }); g.attachPistol(h);
      h.root.position.copy(p); g.scene.add(h.root); h.play('idle', 0);
      const b = { bandit: true, sys: this, human: h, fort: f, pos: p, yaw: Math.random() * 6.28, hp: 90, height: 1.75, radius: 0.34, dead: false, deadT: 0, state: 'watch', shootT: 1 + Math.random() * 2, strafe: Math.random() < 0.5 ? -1 : 1, strafeT: 0, shoutT: 0, moving: '' };
      f.members.push(b); this.live.push(b);
    }
  }
  _despawn(b) { this.g.scene.remove(b.human.root); const i = this.live.indexOf(b); if (i >= 0) this.live.splice(i, 1); const j = b.fort.members.indexOf(b); if (j >= 0) b.fort.members.splice(j, 1); }
  alarm(f) { if (f.alert) return; f.alert = true; for (const m of f.members) if (!m.dead) { m.state = 'fight'; m.human.setUpper('pistolAim', 0.15); } }
  damage(b, amt, from) {
    if (b.dead) return; b.hp -= amt; this.alarm(b.fort);
    if (b.hp <= 0) {
      b.dead = true; b.human.setUpper(null); b.human.oneShot('death', { fade: 0.1 }); if (b.human.pistol) b.human.pistol.visible = false;
      const g = this.g, gold = 12 + Math.floor(Math.random() * 25); g.state.gold += gold; g.state.ammo += 6; g.hud.toast(`Bandit down · +${gold} gold · +6 rounds`, 1.4);
      const f = b.fort;
      if (f.members.every(m => m.dead) && !f.cleared) {
        f.cleared = true; f.clearT = this.t; const bounty = 350; g.state.gold += bounty; g.audio.play('coins');
        g.hud.announce(`${f.name} cleared`, `Bounty +${bounty} gold · the fort's strongboxes are yours`, 4);
      }
      return;
    }
    b.human.oneShot(Math.random() < 0.5 ? 'hitChest' : 'hitHead', { upper: false, fade: 0.06 });
  }
  update(dt) {
    this.t += dt; const g = this.g, pp = g.car ? g.car.pos : g.player.position, alive = !g.player.dead;
    for (const f of this.forts) {
      const d = Math.hypot(pp.x - f.x, pp.z - f.z);
      if (d < SPAWN_R && !f.members.length && (!f.cleared || (this.t - f.clearT > RETAKE))) { f.cleared = false; f.alert = false; this._spawn(f); }
      else if (d > DESPAWN_R && f.members.length) { for (const m of [...f.members]) this._despawn(m); f.alert = false; }
    }
    for (const b of this.live) {
      const H = b.human;
      if (b.dead) { b.deadT += dt; H.update(dt); continue; }
      const f = b.fort, dx = pp.x - b.pos.x, dz = pp.z - b.pos.z, dP = Math.hypot(dx, dz);
      b.shootT -= dt; b.strafeT -= dt; b.shoutT -= dt;
      // perception: line of sight within 55 m (shorter if crouched); gunfire nearby alerts everyone
      if (b.state === 'watch' && alive && dP < (g.player.crouch ? 28 : 55) && g.lineOfSight(b.pos, pp)) { this.alarm(f); if (dP < 60) g.hud.say('Bandit', SHOUTS[(Math.random() * SHOUTS.length) | 0], '#ff8a6a', 1.8); }
      let want = 0, face = b.yaw, anim = 'idle';
      if (b.state === 'fight' && alive) {
        face = Math.atan2(dx, dz);
        const fx = dx / (dP || 1), fz = dz / (dP || 1), home = Math.hypot(b.pos.x - f.x, b.pos.z - f.z);
        let mx = 0, mz = 0;
        if (dP > 24 && home < 60) { mx = fx; mz = fz; want = 4.2; anim = 'jog_m'; }
        else if (dP < 9) { mx = -fx; mz = -fz; want = 2.2; anim = 'walk_m'; }
        else { if (b.strafeT < 0) { b.strafe = -b.strafe; b.strafeT = 1.5 + Math.random() * 2; } mx = -fz * b.strafe; mz = fx * b.strafe; want = 1.6; anim = 'walk_m'; }
        b.pos.x += mx * want * dt; b.pos.z += mz * want * dt;
        if (b.shootT <= 0 && dP < 48) { b.shootT = 0.9 + Math.random() * 0.9; if (g.lineOfSight(b.pos, pp)) g.npcShoot(b, pp, dP); }
        if (b.shoutT < 0 && dP < 40 && Math.random() < 0.004) { b.shoutT = 6; g.hud.say('Bandit', SHOUTS[(Math.random() * SHOUTS.length) | 0], '#ff8a6a', 1.6); }
      } else if (b.state === 'fight') { b.state = 'watch'; H.setUpper(null, 0.3); f.alert = false; }
      else { // idle watch: turn now and then
        if (Math.random() < dt * 0.15) b.yaw += (Math.random() - 0.5) * 2;
        face = b.yaw;
      }
      let da = face - b.yaw; da = Math.atan2(Math.sin(da), Math.cos(da)); b.yaw += da * Math.min(1, dt * 7);
      b.pos.y = Math.max(f.y, g.world.sample(b.pos.x, b.pos.z));
      if (anim !== b.moving) { b.moving = anim; H.play(anim, 0.2); }
      H.root.position.copy(b.pos); H.root.rotation.y = b.yaw; H.update(dt);
    }
    // forget long-dead bodies of a cleared fort only when despawned (above); cap corpses
  }
  // run over by the player's car
  runOver(c) {
    for (const b of this.live) {
      if (b.dead) continue; const dx = b.pos.x - c.pos.x, dz = b.pos.z - c.pos.z; if (dx * dx + dz * dz > 9) continue;
      if (c.speed > 6) { this.damage(b, c.speed * 10, null); this.g.audio.play('punch', b.pos, 1.2); this.g.cam.shake = 0.4; }
    }
  }
  nearest(p, r) { let best = null, bd = r; for (const b of this.live) { if (b.dead) continue; const d = b.pos.distanceTo(p); if (d < bd) { bd = d; best = b; } } return best; }
}
