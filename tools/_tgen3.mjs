import { World, W, configureWorld, SITES } from '/home/user/game/js/world/heightmap.js';
const preset = process.argv[2] || 'high';
configureWorld(preset);
const t0 = performance.now();
const w = new World(7);
await w.generate(() => {});
console.log(preset, 'total', Math.round(performance.now() - t0), 'ms', JSON.stringify(w.stats));
let mn = 1e9, mx = -1e9, land = 0; for (const v of w.h) { mn = Math.min(mn, v); mx = Math.max(mx, v); if (v > 0) land++; }
console.log('h range', mn.toFixed(1), mx.toFixed(1), 'land %', (land / w.h.length * 100).toFixed(1));
console.log('lakes', w.lakes.length, 'biggest', w.lakes.sort((a, b) => b.areaM2 - a.areaM2).slice(0, 5).map(l => `${Math.round(l.areaM2)}m2@(${l.x|0},${l.z|0}) lvl ${l.level.toFixed(1)}`).join(' | '));
console.log('ponds (<2000m2)', w.lakes.filter(l => l.areaM2 < 2000).length);
console.log('falls', w.waterfalls.length, w.waterfalls.slice(0, 6).map(f => `${f.drop.toFixed(0)}m@(${f.top.x|0},${f.top.z|0})`).join(' '));
console.log('greatFalls', w.greatFalls && JSON.stringify({ top: w.greatFalls.top, drop: w.greatFalls.drop }));
console.log('roads', w.roads.length, 'bridges', w.bridges.length, 'towns', w.towns.map(t => t.id + ':' + t.y.toFixed(1)).join(' '));
console.log('shrine y', SITES.shrine.y, 'plateau sample', w.sample(140, -1260).toFixed(1), 'pool', w.sample(140, -880).toFixed(1), 'water at pool', w.water(140, -880).toFixed(1));
// ascii map 64x64
const N = 72, chars = [];
for (let r = 0; r < N; r++) { let line = ''; for (let c = 0; c < N; c++) {
  const x = (c + 0.5) / N * W.size - W.half, z = (r + 0.5) / N * W.size - W.half;
  const y = w.sample(x, z), wl = w.water(x, z), road = w.maskAt(x, z, 0);
  let ch = y < 0 ? '~' : wl > y + 0.2 && wl > 0.3 ? 'w' : road > 0.5 ? '=' : y < 20 ? '.' : y < 60 ? ':' : y < 120 ? '+' : y < 200 ? '#' : '^';
  for (const t of w.towns) if (Math.hypot(x - t.x, z - t.z) < 40) ch = 'T';
  line += ch; } chars.push(line); }
console.log(chars.join('\n'));
