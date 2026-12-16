// Unified import pipeline: every third-party asset passes through here so the game reads as one art style.
//  1. scale to real-world metres (fit to a target height/length), ground at y=0, centred on XZ
//  2. material normalisation: albedo brightness/saturation pulled into one target band per kind,
//     light median filter on photographic albedo (subtle "painted" stylisation, removes scan grit),
//     roughness floor/ceiling, emissive limits, no baked lighting
//  3. texel density: per-kind texture budgets, WebP
//  4. geometry: weld, face budget (meshopt simplify), join by material, meshopt compression
// usage: node tools/normalize_asset.mjs <name> [<name>...]   (specs in tools/asset_specs.json)
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, weld, simplify, join, flatten, meshopt, reorder, quantize, resample, getBounds, unpartition, metalRough } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SPECS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/asset_specs.json'), 'utf8'));
// per-kind style profile
const KIND = {
  building: { tex: 1024, faces: 60000, lum: [0.05, 0.55], sat: [0.12, 0.42], satBoost: 1.04, median: 3, rough: [0.5, 1] },
  prop:     { tex: 512,  faces: 8000,  lum: [0.06, 0.32], sat: [0.12, 0.45], satBoost: 1.04, median: 3, rough: [0.4, 1] },
  vehicle:  { tex: 1024, faces: 90000, lum: [0.03, 0.40], sat: [0.0, 0.75], satBoost: 1.0, median: 0, rough: [0.12, 1] },
  creature: { tex: 1024, faces: 45000, lum: [0.05, 0.30], sat: [0.10, 0.55], satBoost: 1.05, median: 0, rough: [0.35, 1] },
  plant:    { tex: 512,  faces: 6000,  lum: [0.04, 0.22], sat: [0.18, 0.60], satBoost: 1.0, median: 0, rough: [0.5, 1] },
  tree:     { tex: 1024, faces: 40000, lum: [0.05, 0.25], sat: [0.15, 0.55], satBoost: 1.0, median: 0, rough: [0.6, 1] },
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

async function albedoStats(buf) {
  const { data, info } = await sharp(buf).resize(128, 128, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let L = 0, S = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = toLin(data[i] / 255), g = toLin(data[i + 1] / 255), b = toLin(data[i + 2] / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    L += 0.2126 * r + 0.7152 * g + 0.0722 * b; S += mx > 1e-4 ? (mx - mn) / mx : 0; n++;
  }
  return n ? { L: L / n, S: S / n } : { L: 0.2, S: 0.3 };
}

const i2a = (i) => 'abcdefghij'[i];
async function run(name, vi = -1) {
  const spec0 = SPECS[name]; if (!spec0) throw new Error('no spec ' + name);
  // variants: one source holding several objects side by side → one model per regex (top-level node names)
  if (spec0.variants && vi < 0) { for (let i = 0; i < spec0.variants.length; i++) await run(name, i); return; }
  const spec = vi < 0 ? spec0 : { ...spec0, out: spec0.out.replace(/\.glb$/, `_${i2a(vi)}.glb`) };
  const K = { ...KIND[spec.kind], ...(spec.profile || {}) };
  await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.read(path.join(ROOT, spec.src));
  const root = doc.getRoot(), scene = root.listScenes()[0];
  if (vi >= 0) { const re = new RegExp(spec0.variants[vi], 'i'); for (const n of scene.listChildren()) if (!re.test(n.getName())) { n.dispose(); } else n.setTranslation([0, n.getTranslation()[1], 0]); }
  const report = { name, kind: spec.kind, before: {}, after: {}, textures: [], dropped: [] };
  await doc.transform(metalRough()); // KHR_materials_pbrSpecularGlossiness is not supported by three r187

  // ---- 0. strip presentation junk (display stands, ground planes, shadow catchers) and, for vehicles,
  //         number plates / badges / logos (trademarks)
  const drop = spec.drop ? new RegExp(spec.drop, 'i') : spec.kind === 'vehicle'
    ? /(^|[^a-z])(plane|ground|floor|stand|platform|backdrop|shadow|turntable|plate|licen[cs]e|logo|badge|emblem|decal)/i : null;
  if (drop) for (const n of root.listNodes()) {
    const me = n.getMesh(); if (!me) continue;
    const nm = `${n.getName()} ${me.getName()} ${me.listPrimitives().map(p => p.getMaterial()?.getName() || '').join(' ')}`;
    if (drop.test(nm)) { n.setMesh(null); report.dropped.push(n.getName() || me.getName()); }
  }
  // geometric check: a near-flat mesh spanning most of the footprint is a shadow catcher / display plane
  if (spec.kind === 'vehicle' || spec.kind === 'building' || spec.kind === 'prop') {
    const all = getBounds(scene), W = all.max[0] - all.min[0], D = all.max[2] - all.min[2], Hh = all.max[1] - all.min[1];
    for (const n of root.listNodes()) {
      const me = n.getMesh(); if (!me) continue;
      const nb = getBounds(n); const w = nb.max[0] - nb.min[0], d = nb.max[2] - nb.min[2], h = nb.max[1] - nb.min[1];
      if (h < Hh * 0.012 && w * d > W * D * 0.6 && nb.min[1] <= all.min[1] + Hh * 0.05) { n.setMesh(null); report.dropped.push('flat:' + (n.getName() || me.getName())); }
    }
  }
  await doc.transform(prune());

  // ---- 1. scale / ground / orient (vehicles: long axis → Z)
  let b = getBounds(scene);
  const size = b.max.map((v, i) => v - b.min[i]);
  let s = 1;
  if (spec.fit?.height) s = spec.fit.height / size[1];
  else if (spec.fit?.length) s = spec.fit.length / Math.max(size[0], size[2]);
  else if (spec.fit?.scale) s = spec.fit.scale;
  const wrap = doc.createNode('normalize').setScale([s, s, s]);
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
  wrap.setTranslation([-cx * s, -b.min[1] * s, -cz * s]);
  let yaw = spec.yaw || 0;
  if (spec.kind === 'vehicle' && size[0] > size[2] * 1.15) yaw += Math.PI / 2;
  const orient = doc.createNode('orient').setRotation([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
  for (const n of scene.listChildren()) { scene.removeChild(n); wrap.addChild(n); }
  orient.addChild(wrap); scene.addChild(orient); report.yaw = +yaw.toFixed(3);
  report.before.size = size.map(v => +v.toFixed(3)); report.scale = +s.toFixed(5);

  // ---- 2. materials
  const done = new Set();
  for (const m of root.listMaterials()) {
    const r = m.getRoughnessFactor(); m.setRoughnessFactor(clamp(r, K.rough[0], K.rough[1]));
    if (spec.kind !== 'vehicle') { m.setEmissiveFactor([0, 0, 0]); m.setEmissiveTexture(null); }
    const tex = m.getBaseColorTexture();
    if (!tex) { // flat colour: normalise the factor
      const f = m.getBaseColorFactor(), lum = 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
      if (spec.kind !== 'vehicle' && lum > 1e-4) { const k = clamp(lum, K.lum[0], K.lum[1]) / lum; m.setBaseColorFactor([f[0] * k, f[1] * k, f[2] * k, f[3]]); }
      continue;
    }
    if (done.has(tex)) continue; done.add(tex);
    const img = tex.getImage(); const st = await albedoStats(img);
    const fac = m.getBaseColorFactor(); const facL = 0.2126 * fac[0] + 0.7152 * fac[1] + 0.0722 * fac[2];
    const L = st.L * facL;
    const kb = clamp(L, K.lum[0], K.lum[1]) / Math.max(L, 1e-4);                // linear brightness gain
    const ks = clamp(clamp(st.S, K.sat[0], K.sat[1]) / Math.max(st.S, 1e-3), 0.75, 1.3) * K.satBoost;
    let p = sharp(img);
    const meta = await p.metadata(); const S0 = Math.max(meta.width, meta.height);
    const S1 = Math.min(K.tex, S0);
    p = p.resize(Math.round(meta.width * S1 / S0), Math.round(meta.height * S1 / S0));
    if (K.median) p = p.median(K.median);
    p = p.modulate({ brightness: Math.pow(kb, 1 / 2.2), saturation: ks });
    tex.setImage(await p.webp({ quality: 86 }).toBuffer()).setMimeType('image/webp');
    report.textures.push({ L: +L.toFixed(3), S: +st.S.toFixed(3), gain: +kb.toFixed(2), sat: +ks.toFixed(2), size: S1 });
  }
  // other textures: resize + webp
  for (const t of root.listTextures()) {
    if (t.getMimeType() === 'image/webp') continue;
    const img = t.getImage(); const meta = await sharp(img).metadata(); const S0 = Math.max(meta.width, meta.height), S1 = Math.min(K.tex, S0);
    t.setImage(await sharp(img).resize(Math.round(meta.width * S1 / S0), Math.round(meta.height * S1 / S0)).webp({ quality: 88 }).toBuffer()).setMimeType('image/webp');
  }

  // ---- 3. geometry
  const faces = () => { let f = 0; for (const me of root.listMeshes()) for (const pr of me.listPrimitives()) f += (pr.getIndices()?.getCount() ?? pr.getAttribute('POSITION').getCount()) / 3; return Math.round(f); };
  report.before.faces = faces();
  const skinned = root.listSkins().length > 0;
  const steps = [dedup(), prune()];
  if (!skinned) steps.push(flatten(), join({ keepNamed: false }));
  steps.push(weld());
  if (report.before.faces > K.faces) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio: K.faces / report.before.faces, error: 0.002, lockBorder: false }));
  if (root.listAnimations().length) steps.push(resample({ tolerance: 2e-4 }));
  steps.push(prune(), unpartition(), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  await doc.transform(...steps);
  report.after.faces = faces();
  // second measurement: source files with odd node transforms can defeat the first fit
  if (!skinned && (spec.fit?.height || spec.fit?.length)) {
    const sc = root.listScenes()[0]; const bb = getBounds(sc), sz = bb.max.map((v, i) => v - bb.min[i]);
    const k = spec.fit.height ? spec.fit.height / sz[1] : spec.fit.length / Math.max(sz[0], sz[2]);
    if (Math.abs(k - 1) > 0.02) {
      const fix = doc.createNode('fit').setScale([k, k, k]).setTranslation([-(bb.min[0] + bb.max[0]) / 2 * k, -bb.min[1] * k, -(bb.min[2] + bb.max[2]) / 2 * k]);
      for (const n of sc.listChildren()) { sc.removeChild(n); fix.addChild(n); }
      sc.addChild(fix); report.refit = +k.toFixed(4);
    }
  }
  b = getBounds(root.listScenes()[0]); report.after.size = b.max.map((v, i) => +(v - b.min[i]).toFixed(2));
  report.anims = root.listAnimations().map(a => a.getName());
  const out = path.join(ROOT, 'models', spec.out || `${name}.glb`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await io.write(out, doc);
  report.bytes = fs.statSync(out).size;
  console.log(JSON.stringify(report));
}
for (const n of process.argv.slice(2)) await run(n);
