// Keyboard + mouse (pointer lock) + gamepad. Pointer lock may only be requested from a click.
export class Input {
  constructor(el) {
    this.el = el; this.keys = new Set(); this.pressed = new Set(); this.mdx = 0; this.mdy = 0; this.wheel = 0;
    this.buttons = 0; this.clicked = 0; this.locked = false; this.enabled = true; this.pad = null;
    addEventListener('keydown', e => { if (!this.enabled) return; if (!this.keys.has(e.code)) this.pressed.add(e.code); this.keys.add(e.code); if (['Space', 'Tab'].includes(e.code)) e.preventDefault(); });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    el.addEventListener('mousedown', e => { if (!this.enabled) return; this.buttons |= 1 << e.button; this.clicked |= 1 << e.button; if (!this.locked && this.wantLock) el.requestPointerLock?.()?.catch?.(() => {}); });
    addEventListener('mouseup', e => { this.buttons &= ~(1 << e.button); });
    el.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => { if (this.locked || this.buttons & 4) { this.mdx += e.movementX; this.mdy += e.movementY; } });
    el.addEventListener('wheel', e => { this.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === el; });
    this.wantLock = true;
  }
  down(...codes) { return codes.some(c => this.keys.has(c)); }
  hit(...codes) { return codes.some(c => this.pressed.has(c)); }
  poll() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    this.pad = null;
    for (const p of pads) if (p && p.connected) { this.pad = p; break; }
    const p = this.pad, dz = v => Math.abs(v) < 0.15 ? 0 : v;
    let mx = (this.down('KeyD', 'ArrowRight') ? 1 : 0) - (this.down('KeyA', 'ArrowLeft') ? 1 : 0);
    let mz = (this.down('KeyW', 'ArrowUp') ? 1 : 0) - (this.down('KeyS', 'ArrowDown') ? 1 : 0);
    let lx = this.mdx * 0.0024, ly = this.mdy * 0.0024;
    if (p) {
      mx += dz(p.axes[0]); mz -= dz(p.axes[1]); lx += dz(p.axes[2] || 0) * 0.05; ly += dz(p.axes[3] || 0) * 0.04;
      const b = i => p.buttons[i]?.pressed, prev = this._pb || [];
      p.buttons.forEach((x, i) => { if (x.pressed && !prev[i]) this.pressed.add('Pad' + i); });
      this._pb = p.buttons.map(x => x.pressed);
      this.padTrig = { lt: p.buttons[6]?.value || 0, rt: p.buttons[7]?.value || 0, a: b(0), b: b(1), x: b(2), y: b(3), lb: b(4), rb: b(5), ls: b(10) };
    } else this.padTrig = null;
    const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    this.move = { x: mx, z: mz }; this.look = { x: lx, y: ly };
    this.mdx = 0; this.mdy = 0;
  }
  endFrame() { this.pressed.clear(); this.clicked = 0; this.wheel = 0; }
}
