// HUD: slim health bar with damage trail, stamina wheel, coin counter, wanted stars, compass minimap with icons and
// waypoint, pickup feed, interaction prompt, subtitles, banners, race panel, speed/RPM gauge, ammo, dynamic crosshair,
// and a full-screen painted world map (M) with names, pan/zoom and click-to-set waypoint.
const el = (tag, cls, parent, html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; e.innerHTML = html; parent.appendChild(e); return e; };
const ICON = {
  coin: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#f6c94c" stroke="#8a5a12" stroke-width="1.6"/><circle cx="12" cy="12" r="5.2" fill="none" stroke="#b07a1c" stroke-width="1.2"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 2.6l2.8 6 6.5.7-4.9 4.4 1.4 6.4L12 16.8 6.2 20.1l1.4-6.4L2.7 9.3l6.5-.7z"/></svg>',
  bullet: '<svg viewBox="0 0 12 24"><path d="M6 1c2.2 2 3 4.6 3 7v13H3V8c0-2.4.8-5 3-7z" fill="#e8c46a"/><rect x="3" y="18" width="6" height="4" fill="#9a6a2a"/></svg>',
};
const SPEED_MAX = 300; // km/h on the gauge

// map glyphs for the wilds
const SITE_ICON = { fort: 1, shrine: 1, camp: 1, jump: 1 };
function glyph(g, type, X, Y, k = 1) {
  g.save(); g.translate(X, Y); g.scale(k, k); g.lineWidth = 2; g.strokeStyle = '#1a1410';
  if (type === 'fort') { g.fillStyle = '#d8483a'; g.beginPath(); g.moveTo(-7, 6); g.lineTo(-7, -6); g.lineTo(-4, -6); g.lineTo(-4, -3); g.lineTo(-1.5, -3); g.lineTo(-1.5, -6); g.lineTo(1.5, -6); g.lineTo(1.5, -3); g.lineTo(4, -3); g.lineTo(4, -6); g.lineTo(7, -6); g.lineTo(7, 6); g.closePath(); g.fill(); g.stroke(); }
  else if (type === 'shrine') { g.fillStyle = '#7ff0ff'; g.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, r = i % 2 ? 2.6 : 7; g.lineTo(Math.sin(a) * r, -Math.cos(a) * r); } g.closePath(); g.fill(); g.stroke(); }
  else if (type === 'camp') { g.fillStyle = '#f0a040'; g.beginPath(); g.moveTo(0, -6); g.lineTo(6.5, 5); g.lineTo(-6.5, 5); g.closePath(); g.fill(); g.stroke(); }
  else if (type === 'jump') { g.fillStyle = '#ff7a1a'; g.beginPath(); g.moveTo(-7, 5); g.lineTo(6, -5); g.lineTo(6, 5); g.closePath(); g.fill(); g.stroke(); }
  g.restore();
}
export class HUD {
  constructor(root, world) {
    this.world = world; this.root = el('div', 'hud', root);
    // vitals
    const v = el('div', 'vitals', this.root);
    this.hpNum = el('span', 'hpnum', v, '100');
    const bar = el('div', 'hpbar', v); this.hpTrail = el('i', 'trail', bar); this.hp = el('i', 'fill', bar);
    this.stWheel = el('div', 'stwheel', this.root, '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" class="bg"/><circle cx="20" cy="20" r="16" class="fg"/></svg>');
    this.stArc = this.stWheel.querySelector('.fg');
    // top right: currency + wanted
    const tr = el('div', 'topright', this.root);
    this.gold = el('div', 'gold', tr, `${ICON.coin}<b>0</b>`);
    this.wanted = el('div', 'wanted', tr, ICON.star.repeat(3));
    this.obj = el('div', 'obj', this.root);
    this.bossEl = el('div', 'boss', this.root, '<span></span><div class="bar"><i class="tr"></i><i class="fg"></i></div>'); this._bossTr = 1; this.threats = [];
    this.prompt = el('div', 'prompt', this.root);
    this.subs = el('div', 'subs', this.root);
    this.banner = el('div', 'banner', this.root);
    this.region = el('div', 'region', this.root);
    this.wx = el('div', 'wx', this.root, '<i></i><span>Clear</span>');
    this.cross = el('div', 'cross', this.root, '<i></i><i></i><i></i><i></i><b></b>');
    this.hit = el('div', 'hit', this.root);
    this.feedEl = el('div', 'feed', this.root);
    this.toastEl = el('div', 'toast', this.root);
    this.ammo = el('div', 'ammo', this.root);
    this.speedo = el('div', 'speedo', this.root, `<svg viewBox="0 0 120 120"><path class="trk" d="M22 92 A46 46 0 1 1 98 92"/><path class="rpm" d="M22 92 A46 46 0 1 1 98 92"/><path class="spd" d="M28 86 A38 38 0 1 1 92 86"/></svg><b>0</b><small>KM/H</small><i></i>`);
    this.spdArc = this.speedo.querySelector('.spd'); this.rpmArc = this.speedo.querySelector('.rpm');
    this.race = el('div', 'race', this.root);
    this.help = el('div', 'help', this.root, '<kbd>H</kbd> Controls  <kbd>M</kbd> Map');
    this.helpOpen = false;
    const mini = el('div', 'mini', this.root);
    this.mini = el('canvas', '', mini); this.mini.width = this.mini.height = 320;
    this.compass = el('div', 'compass', mini, ['N', 'E', 'S', 'W'].map(c => `<span>${c}</span>`).join(''));
    // full map
    this.mapEl = el('div', 'bigmap', root); this.mapCv = el('canvas', '', this.mapEl);
    el('div', 'maplegend', this.mapEl, '<b>WORLD MAP</b> drag to pan · wheel to zoom · click to set a waypoint · right-click clears · <kbd>M</kbd> close');
    this.mapOpen = false; this.mapView = { x: 0, z: 0, scale: 0.35 }; this.waypoint = null;
    this._mapInput();
    this._map = null; this._subT = 0; this._banT = 0; this._toastT = 0; this.markers = []; this._hpTrail = 100; this._hpT = 0; this._feed = [];
    this.towns = null; this.player = { x: 0, z: 0, yaw: 0 };
  }
  // ---------- painted map
  buildMap() {
    const w = this.world, N = 1024, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'), img = g.createImageData(N, N);
    const half = w.size ? w.size / 2 : 2048, size = half * 2, px = size / N, bw = new Float32Array(8);
    // biome palette: valley, forest, coast, desert, alpine, volcanic (order of BIOME)
    const PAL = [[150, 186, 110], [96, 146, 86], [176, 196, 128], [222, 196, 142], [176, 180, 170], [120, 104, 96]];
    const H = new Float32Array(N * N), WL = new Float32Array(N * N);
    for (let r = 0; r < N; r++) for (let q = 0; q < N; q++) { const x = (q + 0.5) * px - half, z = (r + 0.5) * px - half; H[r * N + q] = w.sample(x, z); WL[r * N + q] = w.water(x, z); }
    for (let r = 0; r < N; r++) for (let q = 0; q < N; q++) {
      const i = r * N + q, x = (q + 0.5) * px - half, z = (r + 0.5) * px - half, y = H[i], wl = WL[i], o = i * 4;
      let col;
      if (wl > y + 0.15) {
        const d = Math.min(1, (wl - y) / 9); col = [104 - 40 * d, 176 - 50 * d, 206 - 30 * d];
      } else {
        w.biomeWeights(x, z, bw); col = [0, 0, 0];
        for (let k = 0; k < 6; k++) for (let j = 0; j < 3; j++) col[j] += PAL[k][j] * bw[k];
        const s = bw.reduce((a, b, k) => k < 6 ? a + b : a, 0) || 1; col = col.map(v => v / s);
        if (y < 3.2) col = [232, 218, 176];                              // beach
        const snow = Math.max(0, Math.min(1, (y - 190) / 40)); col = col.map((v, j) => v + ([246, 248, 252][j] - v) * snow);
        // hillshade from the north-west + gentle height tint
        const yl = H[i - (q > 0 ? 1 : 0)], yu = H[i - (r > 0 ? N : 0)], sh = Math.max(-1, Math.min(1, ((yl - y) + (yu - y)) * 0.22));
        const lift = 1 + sh * 0.28 + Math.min(0.12, y / 1600);
        col = col.map(v => v * lift);
        // shoreline ring
        const nearW = WL[Math.min(N * N - 1, i + 2)] > H[Math.min(N * N - 1, i + 2)] + 0.15 || WL[Math.max(0, i - 2)] > H[Math.max(0, i - 2)] + 0.15 || WL[Math.min(N * N - 1, i + 2 * N)] > H[Math.min(N * N - 1, i + 2 * N)] + 0.15;
        if (nearW) col = col.map((v, j) => v * 0.75 + [236, 226, 190][j] * 0.25);
        // contour lines every 25 m
        if (Math.floor(y / 25) !== Math.floor(H[i - (q > 0 ? 1 : 0)] / 25) || Math.floor(y / 25) !== Math.floor(yu / 25)) col = col.map(v => v * 0.9);
      }
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const P = (x, z) => [(x + half) / px, (z + half) / px];
    // roads: casing + fill
    for (const [lw, st] of [[5, 'rgba(90,64,40,.55)'], [2.6, '#f3e3bd']]) {
      g.strokeStyle = st; g.lineWidth = lw; g.lineCap = 'round'; g.lineJoin = 'round';
      for (const rd of w.roads) { if (rd.type === 'highway') continue; g.beginPath(); rd.pts.forEach((p, k) => { const [X, Y] = P(p[0], p[1]); k ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.stroke(); }
    }
    // highways: wider, amber, drawn over the country roads
    for (const [lw, st] of [[8, 'rgba(70,40,18,.7)'], [4.6, '#f5b54a'], [1, 'rgba(255,250,230,.8)']]) {
      g.strokeStyle = st; g.lineWidth = lw; g.lineCap = 'round'; g.lineJoin = 'round';
      for (const rd of w.roads) { if (rd.type !== 'highway') continue; g.beginPath(); rd.pts.forEach((p, k) => { const [X, Y] = P(p[0], p[1]); k ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.stroke(); }
    }
    // race loop
    if (w.track?.length) { g.strokeStyle = 'rgba(255,70,110,.8)'; g.setLineDash([6, 4]); g.lineWidth = 2; g.beginPath(); w.track.forEach((p, k) => { const [X, Y] = P(p[0], p[1]); k ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.closePath(); g.stroke(); g.setLineDash([]); }
    // Ironhaven: block slabs and building mass
    if (w.city?.blocks) {
      for (const b of w.city.blocks) {
        const [X0, Y0] = P(b.x0 - 3.4, b.z0 - 3.4), [X1, Y1] = P(b.x1 + 3.4, b.z1 + 3.4), [x0, y0] = P(b.x0, b.z0), [x1, y1] = P(b.x1, b.z1);
        g.fillStyle = '#b9b3a6'; g.fillRect(X0, Y0, X1 - X0, Y1 - Y0);
        g.fillStyle = b.type === 'park' ? '#7ea65a' : b.type === 'plaza' ? '#d8cdb4' : ['foundry', 'warehouse', 'tanks', 'yard'].includes(b.type) ? '#6a5a50' : b.type === 'tower' ? '#4a5260' : '#8a5a44';
        g.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
    // building footprints
    if (this.towns) {
      g.fillStyle = '#7a4a34'; g.strokeStyle = 'rgba(40,20,10,.6)'; g.lineWidth = 0.6;
      for (const h of this.towns.houses) {
        g.save(); const [X, Y] = P(h.x, h.z); g.translate(X, Y); g.rotate(-h.yaw); g.fillRect(-h.w / px / 2, -h.d / px / 2, h.w / px, h.d / px); g.strokeRect(-h.w / px / 2, -h.d / px / 2, h.w / px, h.d / px); g.restore();
      }
    }
    this._map = c; this._half = half; this._size = size; this._px = px;
    this.mapView.x = 0; this.mapView.z = 0;
  }
  // ---------- per-frame
  update(dt, s) {
    this.player = s;
    // health with a delayed white trail
    const hp = Math.max(0, s.health);
    if (hp < this._lastHp) this._hpT = 0.6; this._lastHp = hp;
    this._hpT -= dt; if (this._hpT <= 0) this._hpTrail += (hp - this._hpTrail) * Math.min(1, dt * 4); if (this._hpTrail < hp) this._hpTrail = hp;
    this.hp.style.transform = `scaleX(${hp / 100})`; this.hpTrail.style.transform = `scaleX(${this._hpTrail / 100})`;
    this.hp.classList.toggle('low', hp < 30);
    const hn = String(Math.ceil(hp)); if (this.hpNum.textContent !== hn) this.hpNum.textContent = hn;
    // stamina wheel near the character, only while recovering
    const st = Math.max(0, s.stamina); this.stArc.style.strokeDashoffset = String(100.5 * (1 - st));
    this.stWheel.classList.toggle('on', st < 0.995 && !s.car); this.stWheel.classList.toggle('low', st < 0.25);
    if (this._gold !== s.gold) { if (this._gold != null && s.gold > this._gold) this.gold.classList.remove('pop'), void this.gold.offsetWidth, this.gold.classList.add('pop'); this._gold = s.gold; this.gold.querySelector('b').textContent = s.gold.toLocaleString(); }
    if (this._want !== s.wanted) { this._want = s.wanted; [...this.wanted.children].forEach((e, i) => e.classList.toggle('on', i < s.wanted)); this.wanted.classList.toggle('show', s.wanted > 0); }
    this.wanted.classList.toggle('flash', !!s.wantedSeen);
    this.prompt.classList.toggle('on', !!s.prompt);
    if (s.prompt && this._prompt !== s.prompt) { this._prompt = s.prompt; this.prompt.innerHTML = `<kbd>E</kbd><span>${s.prompt}</span>`; }
    if (this._subT > 0 && (this._subT -= dt) <= 0) this.subs.classList.remove('on');
    if (this._banT > 0 && (this._banT -= dt) <= 0) this.banner.classList.remove('on');
    if (this._regT > 0 && (this._regT -= dt) <= 0) this.region.classList.remove('on');
    if (this._toastT > 0 && (this._toastT -= dt) <= 0) this.toastEl.classList.remove('on');
    this.hit.style.opacity = Math.max(0, (+this.hit.style.opacity || 0) - dt * 1.4);
    // crosshair spread
    this.cross.style.display = s.aiming ? 'block' : 'none';
    if (s.aiming) this.cross.style.setProperty('--sp', `${8 + Math.min(18, (s.spread || 0) * 600)}px`);
    // feed
    for (let i = this._feed.length - 1; i >= 0; i--) { const f = this._feed[i]; f.t -= dt; if (f.t < 0.4) f.e.classList.add('out'); if (f.t <= 0) { f.e.remove(); this._feed.splice(i, 1); } }
    // ammo
    const am = s.ammo != null ? `${ICON.bullet}<b>${s.clip}</b><small>/ ${s.ammo}</small>` : '';
    if (this._am !== am) { this._am = am; this.ammo.innerHTML = am; this.ammo.classList.toggle('on', !!am); }
    // speedometer
    this.speedo.classList.toggle('on', !!s.car);
    if (s.car) {
      const kmh = Math.round(s.car.speed * 3.6), k = Math.min(1, kmh / SPEED_MAX), r = Math.min(1, (s.car.rpm || 0) / (s.car.maxRPM || 7000));
      this.spdArc.style.strokeDashoffset = String(200 * (1 - k)); this.rpmArc.style.strokeDashoffset = String(240 * (1 - r));
      this.rpmArc.classList.toggle('red', r > 0.88);
      const b = this.speedo.querySelector('b'); if (b.textContent !== String(kmh)) b.textContent = kmh;
      const nm = this.speedo.querySelector('i'); if (nm.textContent !== s.car.name) nm.textContent = s.car.name;
    }
    const rc = s.race || '';
    if (this._rc !== rc) { this._rc = rc; this.race.innerHTML = rc; this.race.classList.toggle('on', !!rc); }
    this.root.classList.toggle('driving', !!s.car);
    this._drawMini(s);
    if (this.mapOpen) this._drawBig();
  }
  _drawMini(s) {
    if (!this._map) return;
    const g = this.mini.getContext('2d'), N = 320, scale = 1 / this._px, view = s.car ? Math.min(620, 300 + s.car.speed * 6) : 300; // metres across
    this._miniView = this._miniView ? this._miniView + (view - this._miniView) * 0.05 : view;
    const px = (s.x + this._half) * scale, pz = (s.z + this._half) * scale, k = N / (this._miniView * scale), rot = -s.camYaw + Math.PI;
    g.save(); g.fillStyle = '#6aa9c9'; g.fillRect(0, 0, N, N);
    g.translate(N / 2, N / 2); g.rotate(rot); g.scale(k, k); g.translate(-px, -pz);
    g.imageSmoothingEnabled = true; g.drawImage(this._map, 0, 0);
    g.restore();
    // markers (clamped to the rim when off the map)
    const toMini = (x, z) => { const dx = (x - s.x) * scale * k, dz = (z - s.z) * scale * k, c = Math.cos(rot), sn = Math.sin(rot); return [N / 2 + dx * c - dz * sn, N / 2 + dx * sn + dz * c]; };
    const pin = (x, z, color, size, edge, shape) => {
      let [X, Y] = toMini(x, z); const dx = X - N / 2, dy = Y - N / 2, d = Math.hypot(dx, dy), R = N / 2 - 14;
      if (d > R) { if (!edge) return; X = N / 2 + dx / d * R; Y = N / 2 + dy / d * R; }
      g.save(); g.translate(X, Y); g.fillStyle = color; g.strokeStyle = '#1a1410'; g.lineWidth = 2.5;
      if (shape === 'flag') { g.beginPath(); g.moveTo(-1, 9); g.lineTo(-1, -9); g.lineTo(9, -5); g.lineTo(-1, -1); g.stroke(); g.fill(); }
      else if (shape === 'pin') { g.beginPath(); g.arc(0, -6, 6, Math.PI, 0); g.lineTo(0, 7); g.closePath(); g.stroke(); g.fill(); }
      else { g.beginPath(); g.arc(0, 0, size, 0, 7); g.stroke(); g.fill(); }
      g.restore();
    };
    for (const m of this.markers) pin(m.x, m.z, m.color || '#ffd23f', (m.size || 5) * 0.9, m.edge, m.ring ? 'flag' : null);
    g.fillStyle = 'rgba(255,255,255,.85)'; for (const t of (this.traffic || [])) { const [X, Y] = toMini(t.x, t.z); if (Math.hypot(X - N / 2, Y - N / 2) > N / 2 - 8) continue; g.fillRect(X - 2, Y - 2, 4, 4); }
    for (const p of (this.sites || [])) { if (!SITE_ICON[p.type] || Math.abs(p.x - s.x) > 400 || Math.abs(p.z - s.z) > 400) continue; const [X, Y] = toMini(p.x, p.z); if (Math.hypot(X - N / 2, Y - N / 2) > N / 2 - 10) continue; glyph(g, p.type, X, Y, 0.85); }
    g.fillStyle = '#6ff0ff'; for (const p of (this.shards || [])) { const [X, Y] = toMini(p.x, p.z); if (Math.hypot(X - N / 2, Y - N / 2) > N / 2 - 8) continue; g.save(); g.translate(X, Y); g.rotate(Math.PI / 4); g.fillRect(-2.6, -2.6, 5.2, 5.2); g.restore(); }
    for (const t of this.threats) { const [X, Y] = toMini(t.x, t.z); if (Math.hypot(X - N / 2, Y - N / 2) > N / 2 - 10) continue; g.save(); g.translate(X, Y); g.rotate(Math.PI / 4); g.fillStyle = t.boss ? '#ff2a4a' : t.aggro ? '#ff5a3a' : '#c2463a'; g.strokeStyle = '#1a1410'; g.lineWidth = 2; const sz = t.boss ? 7 : 4.5; g.fillRect(-sz, -sz, sz * 2, sz * 2); g.strokeRect(-sz, -sz, sz * 2, sz * 2); g.restore(); }
    if (this.waypoint) pin(this.waypoint.x, this.waypoint.z, '#5ad1ff', 6, true, 'pin');
    for (const p of (this.players || [])) pin(p.x, p.z, p.color, 5.5, true, null);
    // player arrow
    g.save(); g.translate(N / 2, N / 2); g.rotate(-(s.yaw - s.camYaw)); g.fillStyle = '#fff'; g.strokeStyle = '#1a1410'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.stroke(); g.fill(); g.restore();
    // view cone
    const gr = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, 90); gr.addColorStop(0, 'rgba(255,255,255,.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(N / 2, N / 2); g.arc(N / 2, N / 2, 90, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); g.closePath(); g.fill();
    // compass letters ride the rim
    const L = this.compass.children, R = this.mini.clientWidth * 0.43 || 86;
    [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((a, i) => { const ang = a + rot - Math.PI / 2; L[i].style.transform = `translate(${Math.cos(ang) * R}px, ${Math.sin(ang) * R}px)`; });
  }
  // ---------- full map
  _mapInput() {
    const M = this.mapEl, V = this.mapView; let drag = null;
    M.addEventListener('wheel', e => { e.preventDefault(); const f = Math.exp(-Math.sign(e.deltaY) * 0.15); const [wx, wz] = this._toWorld(e.offsetX, e.offsetY); V.scale = Math.min(3, Math.max(0.12, V.scale * f)); const [nx, nz] = this._toWorld(e.offsetX, e.offsetY); V.x += wx - nx; V.z += wz - nz; }, { passive: false });
    M.addEventListener('mousedown', e => { drag = { x: e.clientX, y: e.clientY, vx: V.x, vz: V.z, moved: false, b: e.button }; });
    addEventListener('mousemove', e => { if (!drag || !this.mapOpen) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true; V.x = drag.vx - dx / V.scale; V.z = drag.vz - dy / V.scale; });
    addEventListener('mouseup', e => {
      if (!drag || !this.mapOpen) { drag = null; return; }
      if (!drag.moved) { if (drag.b === 2) this.waypoint = null; else { const [x, z] = this._toWorld(e.offsetX, e.offsetY); this.waypoint = { x, z }; } }
      drag = null;
    });
    M.addEventListener('contextmenu', e => e.preventDefault());
  }
  _toWorld(sx, sy) { const V = this.mapView, c = this.mapCv; return [V.x + (sx - c.width / 2) / V.scale, V.z + (sy - c.height / 2) / V.scale]; }
  toggleMap(force) {
    this.mapOpen = force ?? !this.mapOpen; this.mapEl.classList.toggle('on', this.mapOpen);
    if (this.mapOpen) { this.mapView.x = this.player.x; this.mapView.z = this.player.z; if (document.pointerLockElement) document.exitPointerLock(); }
    return this.mapOpen;
  }
  _drawBig() {
    const c = this.mapCv, W = c.clientWidth, H = c.clientHeight; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d'), V = this.mapView, w = this.world, s = this.player;
    const S = (x, z) => [W / 2 + (x - V.x) * V.scale, H / 2 + (z - V.z) * V.scale];
    g.fillStyle = '#5e98b8'; g.fillRect(0, 0, W, H);
    const [x0, y0] = S(-this._half, -this._half); g.imageSmoothingEnabled = true; g.drawImage(this._map, x0, y0, this._size * V.scale, this._size * V.scale);
    // grid
    g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 1;
    for (let k = -this._half; k <= this._half; k += 512) { let [a, b] = S(k, -this._half), [c2, d] = S(k, this._half); g.beginPath(); g.moveTo(a, b); g.lineTo(c2, d); g.stroke(); [a, b] = S(-this._half, k); [c2, d] = S(this._half, k); g.beginPath(); g.moveTo(a, b); g.lineTo(c2, d); g.stroke(); }
    const label = (text, x, z, size, color = '#fff', italic = false) => {
      const [X, Y] = S(x, z); if (X < -200 || Y < -50 || X > W + 200 || Y > H + 50) return;
      g.font = `${italic ? 'italic ' : ''}${size}px Georgia, 'Times New Roman', serif`; g.textAlign = 'center'; g.lineJoin = 'round';
      g.strokeStyle = 'rgba(20,14,8,.8)'; g.lineWidth = Math.max(3, size * 0.22); g.strokeText(text, X, Y); g.fillStyle = color; g.fillText(text, X, Y);
    };
    for (const p of (w.pois || [])) {
      if (p.type === 'cache' || p.type === 'trial') continue; const [X, Y] = S(p.x, p.z);
      if (SITE_ICON[p.type]) { glyph(g, p.type, X, Y, 1.15); if (p.name && V.scale > 0.22) label(p.name, p.x, p.z - 14 / V.scale, 13, p.type === 'fort' ? '#ffb0a0' : '#bff4ff', true); continue; }
      g.fillStyle = '#f2e6c8'; g.strokeStyle = '#2a1a10'; g.lineWidth = 2; g.beginPath(); g.arc(X, Y, 4, 0, 7); g.fill(); g.stroke();
      if (V.scale > 0.28) label(p.name, p.x, p.z - 10 / V.scale, 13, '#f5ecd4', true);
    }
    for (const p of (this.players || [])) { const [X, Y] = S(p.x, p.z); g.fillStyle = p.color; g.strokeStyle = '#1a1410'; g.lineWidth = 2.5; g.beginPath(); g.arc(X, Y, 6, 0, 7); g.fill(); g.stroke(); label(p.name, p.x, p.z - 14 / V.scale, 13, p.color); }
    for (const d of (this.dangers || [])) { const [X, Y] = S(d.x, d.z); g.save(); g.translate(X, Y); g.fillStyle = d.boss ? '#ff2a4a' : 'rgba(200,60,50,.85)'; g.strokeStyle = '#1a0a08'; g.lineWidth = 2; g.rotate(Math.PI / 4); const z = d.boss ? 8 : 3.5; g.fillRect(-z, -z, z * 2, z * 2); g.strokeRect(-z, -z, z * 2, z * 2); g.restore(); if (d.boss) label(d.name, d.x, d.z - 16 / V.scale, 15, '#ff9a9a', true); }
    for (const t of w.towns) { const [X, Y] = S(t.x, t.z); g.strokeStyle = 'rgba(255,240,200,.5)'; g.lineWidth = 1.5; g.setLineDash([4, 4]); g.beginPath(); g.arc(X, Y, t.r * V.scale, 0, 7); g.stroke(); g.setLineDash([]); label(t.name, t.x, t.z - t.r * 0.3, t.kind === 'hamlet' ? 16 : 22, '#fff8e6'); }
    for (const m of this.markers) { const [X, Y] = S(m.x, m.z); g.fillStyle = m.color || '#ffd23f'; g.strokeStyle = '#1a1410'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(X - 1, Y + 10); g.lineTo(X - 1, Y - 10); g.lineTo(X + 11, Y - 5); g.lineTo(X - 1, Y); g.stroke(); g.fill(); if (m.label && V.scale > 0.2) label(m.label, m.x, m.z + 22 / V.scale, 12, '#ffd0dc'); }
    if (this.waypoint) { const [X, Y] = S(this.waypoint.x, this.waypoint.z); g.fillStyle = '#5ad1ff'; g.strokeStyle = '#0b1a24'; g.lineWidth = 3; g.beginPath(); g.arc(X, Y - 12, 9, Math.PI, 0); g.lineTo(X, Y + 4); g.closePath(); g.stroke(); g.fill(); label(`${Math.round(Math.hypot(this.waypoint.x - s.x, this.waypoint.z - s.z))} m`, this.waypoint.x, this.waypoint.z + 22 / V.scale, 12, '#bfefff'); }
    const [PX, PY] = S(s.x, s.z); g.save(); g.translate(PX, PY); g.rotate(Math.PI - s.yaw); g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -14); g.lineTo(10, 11); g.lineTo(0, 5); g.lineTo(-10, 11); g.closePath(); g.stroke(); g.fill(); g.restore();
  }
  // ---------- messages
  say(who, text, color = '#ffd23f', secs = 4) { this.subs.innerHTML = `<span class="who" style="color:${color}">${who}</span>${text}`; this.subs.classList.add('on'); this._subT = secs; }
  announce(title, sub = '', secs = 3.5) { this.banner.innerHTML = `<span class="t">${title}</span>${sub ? `<small>${sub}</small>` : ''}`; this.banner.classList.remove('on'); void this.banner.offsetWidth; this.banner.classList.add('on'); this._banT = secs; }
  showRegion(name) { this.region.innerHTML = `<small>Now entering</small>${name}`; this.region.classList.add('on'); this._regT = 4; }
  // big-enemy health bar (top centre); frac null hides it
  boss(name, frac, tag = '') {
    const B = this.bossEl; if (frac == null) { B.classList.remove('on'); this._boss = null; return; }
    if (this._boss !== name) { this._boss = name; B.querySelector('span').innerHTML = `${name}${tag ? `<small>${tag}</small>` : ''}`; this._bossTr = frac; }
    B.classList.add('on'); B.querySelector('.fg').style.transform = `scaleX(${Math.max(0, frac)})`;
    this._bossTr = Math.max(frac, this._bossTr - 0.006); B.querySelector('.tr').style.transform = `scaleX(${Math.max(0, this._bossTr)})`;
  }
  weather(label) { if (label === this._wxl) return; this._wxl = label; this.wx.querySelector('span').textContent = label; this.wx.className = 'wx' + (/storm/i.test(label) ? ' storm' : /rain|overcast/i.test(label) ? ' rain' : ''); }
  objective(text) { this.obj.innerHTML = text ? `<b>OBJECTIVE</b>${text}` : ''; }
  // short pickups go to the feed; alerts to the centre toast
  toast(text, secs = 1.8) {
    if (/^\+|^Lifted|gold|rounds/i.test(text)) return this.feed(text);
    this.toastEl.innerHTML = text; this.toastEl.classList.remove('on'); void this.toastEl.offsetWidth; this.toastEl.classList.add('on'); this._toastT = secs;
  }
  feed(text) {
    const e = el('div', 'item', this.feedEl, `${/gold/i.test(text) ? ICON.coin : /round/i.test(text) ? ICON.bullet : ''}<span>${text}</span>`);
    this._feed.push({ e, t: 3.2 }); if (this._feed.length > 5) { const f = this._feed.shift(); f.e.remove(); }
  }
  hurt() { this.hit.style.opacity = 1; }
  hitMarker(kill) { this.cross.classList.remove('hm', 'kill'); void this.cross.offsetWidth; this.cross.classList.add(kill ? 'kill' : 'hm'); }
  toggleHelp() {
    this.helpOpen = !this.helpOpen;
    this.help.innerHTML = this.helpOpen ? `<b>On foot</b> <kbd>WASD</kbd> move <kbd>Shift</kbd> sprint <kbd>Space</kbd> jump <kbd>X</kbd> crouch <kbd>E</kbd> use · loot · steal · pickpocket · enter car
      <br><kbd>LMB</kbd> punch <kbd>RMB</kbd> aim + <kbd>LMB</kbd> shoot <kbd>R</kbd> reload
      <br><b>Driving</b> <kbd>W</kbd><kbd>S</kbd> throttle / brake / reverse <kbd>A</kbd><kbd>D</kbd> steer <kbd>Space</kbd> handbrake <kbd>R</kbd> flip <kbd>E</kbd> get out
      <br><b>Races</b> drive into a pink start beam and press <kbd>E</kbd> · <kbd>M</kbd> map · <kbd>H</kbd> close<div class="cred"></div>` : '<kbd>H</kbd> Controls  <kbd>M</kbd> Map';
    this.help.classList.toggle('open', this.helpOpen);
    if (this.helpOpen) {
      // attribution for every third-party asset (CC-BY requires it), read from the shipped credits file
      const fill = () => { const c = this.help.querySelector('.cred'); if (c && this._cred) c.innerHTML = this._cred; };
      if (this._cred) fill();
      else fetch('assets/credits.json').then(r => r.json()).then(d => {
        const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
        this._cred = '<b>Credits</b> ' + Object.values(d).filter(v => !v.rejected).map(v => `<span>“${esc(v.title)}” by ${esc(v.author)} (${esc(v.license)})</span>`).join(' · ') + ' · Characters: Wicked Engine (MIT) · Physics: Jolt (MIT) · Rendering: three.js, postprocessing, N8AO (MIT)';
        fill();
      }).catch(() => {});
    }
  }
}
