// Conversation panel: speaker, line, numbered choices (keys 1–6, mouse, or gamepad d-pad + A). While it is open the
// player stands still, the pointer is released so choices can be clicked, and Esc / moving away closes it.
export class Dialog {
  constructor(game) {
    this.g = game; this.open_ = false; this.sel = 0;
    const el = this.el = document.createElement('div'); el.className = 'dlg hidden';
    el.innerHTML = '<div class="dlg-who"><b></b><span></span></div><p class="dlg-text"></p><ol class="dlg-opts"></ol><div class="dlg-hint">1–6 choose · Esc leave</div>';
    document.body.appendChild(el);
    this.$who = el.querySelector('.dlg-who b'); this.$role = el.querySelector('.dlg-who span'); this.$text = el.querySelector('.dlg-text'); this.$opts = el.querySelector('.dlg-opts');
    addEventListener('keydown', (e) => {
      if (!this.open_) return;
      const k = e.code; let i = -1;
      if (/^Digit[1-6]$/.test(k)) i = +k.slice(5) - 1; else if (/^Numpad[1-6]$/.test(k)) i = +k.slice(6) - 1;
      if (k === 'ArrowDown' || k === 'KeyS') { this.sel = (this.sel + 1) % this.opts.length; this._mark(); e.preventDefault(); }
      if (k === 'ArrowUp' || k === 'KeyW') { this.sel = (this.sel + this.opts.length - 1) % this.opts.length; this._mark(); e.preventDefault(); }
      if (k === 'Enter' || k === 'Space') i = this.sel;
      if (k === 'Escape' || k === 'Tab') { this.close(); e.preventDefault(); return; }
      if (i >= 0 && i < this.opts.length) { e.preventDefault(); e.stopPropagation(); this.choose(i); }
    }, true);
  }
  get isOpen() { return this.open_; }
  // page: { name, role, color, text, options: [{ label, run, disabled, note }] , onClose }
  show(page) {
    this.page = page; this.opts = page.options || []; this.sel = 0;
    this.$who.textContent = page.name || ''; this.$who.style.color = page.color || '#ffe2a8'; this.$role.textContent = page.role ? ' · ' + page.role : '';
    this.$text.textContent = page.text || '';
    this.$opts.innerHTML = '';
    this.opts.forEach((o, i) => {
      const li = document.createElement('li'); li.className = o.disabled ? 'off' : ''; li.innerHTML = `<kbd>${i + 1}</kbd><span></span>${o.note ? `<em>${o.note}</em>` : ''}`;
      li.querySelector('span').textContent = o.label; li.addEventListener('click', () => this.choose(i)); li.addEventListener('mouseenter', () => { this.sel = i; this._mark(); });
      this.$opts.appendChild(li);
    });
    this._mark();
    if (!this.open_) {
      this.open_ = true; this.el.classList.remove('hidden');
      const I = this.g.input; I.keys.clear(); I.enabled = false; this.g.player.busy = 1e9;
      try { document.exitPointerLock?.(); } catch (e) { /* not locked */ }
    }
  }
  _mark() { [...this.$opts.children].forEach((li, i) => li.classList.toggle('sel', i === this.sel)); }
  choose(i) { const o = this.opts[i]; if (!o || o.disabled) return; const r = o.run?.(); if (r === undefined || r === null || r === false) this.close(); else if (typeof r === 'object') this.show(r); }
  close() {
    if (!this.open_) return; this.open_ = false; this.el.classList.add('hidden');
    const I = this.g.input; I.enabled = true; this.g.player.busy = 0.2;
    const cb = this.page?.onClose; this.page = null; cb?.();
  }
  update(input) {
    // gamepad: d-pad to move, A to choose, B to leave
    const p = input.pad; if (!this.open_ || !p) return;
    const b = (i) => p.buttons[i]?.pressed, prev = this._pb || [];
    const hit = (i) => b(i) && !prev[i];
    if (hit(13)) { this.sel = (this.sel + 1) % this.opts.length; this._mark(); }
    if (hit(12)) { this.sel = (this.sel + this.opts.length - 1) % this.opts.length; this._mark(); }
    if (hit(0)) this.choose(this.sel);
    if (hit(1)) this.close();
    this._pb = p.buttons.map(x => x.pressed);
  }
}
