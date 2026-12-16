// Dev tool: top-down map of the generated world -> PNG (hillshade + biomes + water + roads + towns)
import { World, W, configureWorld } from '/home/user/game/js/world/heightmap.js';
import { writeFileSync } from 'fs';
import zlib from 'zlib';
const preset = process.argv[2] || 'low', out = process.argv[3] || 'map.png', N = +(process.argv[4] || 1024);
configureWorld(preset);
const w = new World(7); await w.generate(() => {});
const img = Buffer.alloc(N * N * 3), n = { x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; }, normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; } };
const BC = [[214, 200, 150], [110, 160, 70], [205, 150, 90], [50, 100, 50], [170, 170, 175], [90, 80, 80]];
for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
  const x = (c + 0.5) / N * W.size - W.half, z = (r + 0.5) / N * W.size - W.half;
  const y = w.sample(x, z), wl = w.water(x, z);
  w.normal(x, z, n);
  const shade = Math.max(0.25, Math.min(1.3, 0.55 + (-n.x * 0.6 - n.z * 0.4 + n.y * 0.5)));
  let col;
  if (y < 0 && wl <= 0.01) col = [30, 70, 120];
  else if (wl > y + 0.05) col = [60, 130, 200];
  else {
    const bw = w.biomeWeights(x, z); col = [0, 0, 0];
    for (let k = 0; k < 6; k++) for (let j = 0; j < 3; j++) col[j] += BC[k][j] * bw[k];
    if (y > 200) col = col.map(v => v * 0.6 + 255 * 0.4);
    col = col.map(v => v * shade);
    if (w.maskAt(x, z, 0) > 0.5) col = [140, 100, 60];
  }
  const i = (r * N + c) * 3; img[i] = Math.min(255, col[0]); img[i + 1] = Math.min(255, col[1]); img[i + 2] = Math.min(255, col[2]);
}
const dot = (x, z, rad, colr) => { const c0 = (x + W.half) / W.size * N, r0 = (z + W.half) / W.size * N;
  for (let r = -rad; r <= rad; r++) for (let c = -rad; c <= rad; c++) { if (r * r + c * c > rad * rad) continue; const cc = Math.round(c0 + c), rr = Math.round(r0 + r); if (cc < 0 || rr < 0 || cc >= N || rr >= N) continue; const i = (rr * N + cc) * 3; img[i] = colr[0]; img[i + 1] = colr[1]; img[i + 2] = colr[2]; } };
for (const t of w.towns) dot(t.x, t.z, 6, [255, 40, 40]);
for (const f of w.waterfalls) dot(f.top.x, f.top.z, 2, [255, 255, 255]);
// PNG encode
const raw = Buffer.alloc((N * 3 + 1) * N); for (let r = 0; r < N; r++) { raw[r * (N * 3 + 1)] = 0; img.copy(raw, r * (N * 3 + 1) + 1, r * N * 3, (r + 1) * N * 3); }
const crcT = []; for (let k = 0; k < 256; k++) { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[k] = c >>> 0; }
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cr]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(JSON.stringify(w.stats)); console.log("lakes", w.lakes.length, 'water cells %', (w.waterLevel.filter((v, i) => v > w.h[i] + 0.05 && v > 0.01).length / w.h.length * 100).toFixed(1), 'biggest', w.lakes.slice().sort((a, b) => b.areaM2 - a.areaM2).slice(0, 4).map(l => `${(l.areaM2 / 1e6).toFixed(2)}km2@(${l.x | 0},${l.z | 0})`).join(' '));
