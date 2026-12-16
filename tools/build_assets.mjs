// Downloads CC0 Poly Haven textures/HDRI and packs them for the game.
//  - terrain layers: <i>_a.webp = albedo.rgb + height.a, <i>_n.webp = normal(GL).rgb + roughness.a   (1024²)
//  - surface materials (buildings/props): <name>_d.webp (sRGB albedo), <name>_n.webp (normal GL), <name>_m.webp (AO,rough,metal = arm)
//  - sky: HDR (1k, lighting) + LDR upper-hemisphere JPEG (background clouds)
// Real-world tile size (metres) comes from Poly Haven's "dimensions" metadata and is written to assets/manifest.json.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CACHE = path.join(ROOT, 'build/ph'); const OUT = path.join(ROOT, 'assets');
fs.mkdirSync(CACHE, { recursive: true }); fs.mkdirSync(path.join(OUT, 'terrain'), { recursive: true }); fs.mkdirSync(path.join(OUT, 'tex'), { recursive: true });

// terrain layer order must match js/world/terrain.js layer ids
const TERRAIN = [
  // optional 3rd entry: brightness multiplier, or a target mean sRGB colour (gains applied in linear, detail kept)
  ['grass', 'leafy_grass', [64, 86, 32]], ['rock', 'rock_face_03'], ['path', 'dirt_floor', [134, 116, 90]], ['sand', 'sand_01'],
  ['moss', 'forest_leaves_02', [76, 92, 44]], ['snow', 'snow_02'], ['cobble', 'cobblestone_floor_08'], ['pebbles', 'ganges_river_pebbles'],
  ['mesa', 'rock_wall_02'], ['ash', 'rocks_ground_02', 0.42], ['drygrass', 'grass_path_2', [128, 120, 78]], ['forest', 'forest_floor', [98, 88, 58]],
];
const SURFACES = [
  ['plaster', 'plaster_grey_04'], ['beam', 'rough_wood'], ['planks', 'weathered_planks'], ['tiles', 'clay_roof_tiles_02'],
  ['slate', 'roof_slates_02'], ['thatch', 'thatch_roof_angled'], ['rubble', 'stone_wall'], ['ashlar', 'stone_wall_04'],
  ['floor', 'wood_planks_grey'], ['cobble', 'cobblestone_floor_08'],
];
const HDRI = 'kloofendal_48d_partly_cloudy_puresky';

const sh = (c) => execSync(c, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const json = (u) => JSON.parse(sh(`curl -sf --retry 3 "${u}"`));
function get(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return file;
  sh(`curl -sfL --retry 3 -o "${file}" "${url}"`); return file;
}
const meta = json('https://api.polyhaven.com/assets?t=textures');

async function maps(id, res = '1k', withDisp = false) {
  const f = json(`https://api.polyhaven.com/files/${id}`), dir = path.join(CACHE, id); fs.mkdirSync(dir, { recursive: true });
  const pick = (k, fmt = 'jpg') => { const e = f[k]?.[res]?.[fmt] || f[k]?.[res]?.png; if (!e) throw new Error(`${id} has no ${k} ${res}`); return get(e.url, path.join(dir, `${k}_${res}.${e.url.split('.').pop()}`)); };
  return { diff: pick('Diffuse'), nor: pick('nor_gl'), arm: pick('arm'), disp: withDisp ? pick('Displacement', 'png') : null, size: (meta[id]?.dimensions?.[0] || 2000) / 1000 };
}
const raw = (f, S) => sharp(f).resize(S, S).removeAlpha().raw().toBuffer();
async function rgbaWebp(rgbFile, aFile, aChan, out, S, q, mul = 1) {
  const rgb = await raw(rgbFile, S), A = await sharp(aFile).resize(S, S).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const ch = A.info.channels, px = Buffer.alloc(S * S * 4);
  const lin = (v) => Math.pow(v / 255, 2.2), enc = (v) => Math.min(255, Math.round(Math.pow(Math.max(v, 0), 1 / 2.2) * 255));
  let gain = [mul, mul, mul].map(m => Math.pow(m, 2.2));
  if (Array.isArray(mul)) { const mean = [0, 0, 0]; for (let i = 0; i < S * S; i++) for (let c = 0; c < 3; c++) mean[c] += lin(rgb[i * 3 + c]); gain = mean.map((m, c) => lin(mul[c]) / (m / (S * S))); }
  for (let i = 0; i < S * S; i++) { for (let c = 0; c < 3; c++) px[i * 4 + c] = enc(lin(rgb[i * 3 + c]) * gain[c]); px[i * 4 + 3] = A.data[i * ch + Math.min(aChan, ch - 1)]; }
  await sharp(px, { raw: { width: S, height: S, channels: 4 } }).webp({ quality: q, alphaQuality: 90, effort: 5 }).toFile(out);
}

const manifest = { terrain: [], surfaces: {}, sky: {}, credits: 'Textures and HDRI: Poly Haven (polyhaven.com), CC0.' };
for (const [i, [name, id, mul]] of TERRAIN.entries()) {
  const m = await maps(id, '1k', true);
  await rgbaWebp(m.diff, m.disp, 0, path.join(OUT, 'terrain', `${i}_a.webp`), 512, 86, mul || 1);
  await rgbaWebp(m.nor, m.arm, 1, path.join(OUT, 'terrain', `${i}_n.webp`), 512, 88);
  manifest.terrain.push({ name, id, size: +m.size.toFixed(3) });
  console.log('terrain', i, name, id, m.size);
}
for (const [name, id] of SURFACES) {
  const m = await maps(id, '1k');
  await sharp(m.diff).resize(1024, 1024).webp({ quality: 84 }).toFile(path.join(OUT, 'tex', `${name}_d.webp`));
  await sharp(m.nor).resize(1024, 1024).webp({ quality: 90 }).toFile(path.join(OUT, 'tex', `${name}_n.webp`));
  await sharp(m.arm).resize(512, 512).webp({ quality: 88 }).toFile(path.join(OUT, 'tex', `${name}_m.webp`));
  manifest.surfaces[name] = { id, size: +m.size.toFixed(3) };
  console.log('surface', name, id, m.size);
}
// sky
const hf = json(`https://api.polyhaven.com/files/${HDRI}`);
get(hf.hdri['1k'].hdr.url, path.join(OUT, 'sky_1k.hdr'));
const big = get(hf.hdri['4k'].hdr.url, path.join(CACHE, `${HDRI}_4k.hdr`));
manifest.sky = { id: HDRI, hdr: 'assets/sky_1k.hdr', ldr: 'assets/sky_4k.jpg' };
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log('now run: python3 tools/sky_ldr.py', big);
