// ez-tree (github.com/dgreenheck/ez-tree, MIT; bark textures ambientCG CC0) -> models/trees.glb
// One mesh per foliage kind and LOD (0, 1), each with a bark and a leaf primitive. LOD2 stays procedural.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { textureCompress, quantize, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
import { Tree } from './eztree/index.js';
const TEX = '/home/user/dl/eztex/bled/';
const SPECS = [
  { kind: 'OAK', preset: 'Oak Medium', h: 9.5, seed: 11, leafMul: 1.4 },
  { kind: 'BIRCH', preset: 'Aspen Medium', h: 9.0, seed: 5, leafType: 'ash', leafTint: [0.85, 0.95, 0.8, 1], leafMul: 1.3 },
  { kind: 'PINE', preset: 'Pine Medium', h: 11, seed: 3 },
  { kind: 'FIR', preset: 'Pine Large', h: 13, seed: 8 },
  { kind: 'BUSH', preset: 'Bush 2', h: 1.7, seed: 2 },
];
const LODS = [
  { sectionStride: 2, segmentFactor: 0.6, leafStride: 1, leafScale: 1.3 },
  { sectionStride: 3, segmentFactor: 0.5, leafStride: 4, leafScale: 1.75, billboard: 'single' },
];
await MeshoptEncoder.ready;
const doc = new Document(); const buf = doc.createBuffer();
const scene = doc.createScene();
const texCache = new Map();
const tex = async (file, png) => {
  if (texCache.has(file)) return texCache.get(file);
  let img;
  if (png) {
    // edge padding: transparent texels take their opaque neighbours' colour, so mip levels do not bleed a pale fringe
    const { data, info } = await sharp(TEX + file).resize(512, 512, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = info.width, H = info.height, ok = new Uint8Array(W * H); let mr = 0, mg = 0, mb = 0, mn = 0;
    for (let i = 0; i < W * H; i++) if (data[i * 4 + 3] > 127) { ok[i] = 1; mr += data[i * 4]; mg += data[i * 4 + 1]; mb += data[i * 4 + 2]; mn++; }
    for (let pass = 0; pass < 24; pass++) {
      const nxt = ok.slice();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x; if (ok[i]) continue; let r = 0, g = 0, b = 0, n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const j = yy * W + xx; if (ok[j]) { r += data[j * 4]; g += data[j * 4 + 1]; b += data[j * 4 + 2]; n++; } }
        if (n) { data[i * 4] = r / n; data[i * 4 + 1] = g / n; data[i * 4 + 2] = b / n; nxt[i] = 1; }
      }
      ok.set(nxt);
    }
    for (let i = 0; i < W * H; i++) if (!ok[i]) { data[i * 4] = mr / mn; data[i * 4 + 1] = mg / mn; data[i * 4 + 2] = mb / mn; }
    img = await sharp(data, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  } else img = await sharp(TEX + file).resize(512, 512, { fit: 'fill' }).jpeg({ quality: 88 }).toBuffer();
  const t = doc.createTexture(file).setImage(img).setMimeType(png ? 'image/png' : 'image/jpeg');
  texCache.set(file, t); return t;
};
const hex = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255, 1];
const srgb2lin = (v) => v.map((x, i) => i < 3 ? Math.pow(x, 2.2) : x);
const prim = (g, mat) => {
  const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array;
  const p = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(P)).setBuffer(buf))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)).setBuffer(buf))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(U)).setBuffer(buf));
  if (g.index) p.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(g.index.array)).setBuffer(buf));
  return p;
};
for (const s of SPECS) {
  const t = new Tree(); t.loadPreset(s.preset); t.options.seed = s.seed;
  if (s.leafType) t.options.leaves.type = s.leafType;
  if (s.leafMul) t.options.leaves.count = Math.round(t.options.leaves.count * s.leafMul);
  const o = t.options;
  const bark = doc.createMaterial(s.kind + '_bark').setBaseColorFactor(srgb2lin(hex(o.bark.tint))).setRoughnessFactor(0.95).setMetallicFactor(0)
    .setBaseColorTexture(await tex(`${o.bark.type[0].toUpperCase()}${o.bark.type.slice(1)}_Color.jpg`.replace(/^b/, 'B'), false));
  const leaf = doc.createMaterial(s.kind + '_leaf').setBaseColorFactor(s.leafTint || srgb2lin(hex(o.leaves.tint))).setRoughnessFactor(1).setMetallicFactor(0)
    .setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true).setBaseColorTexture(await tex(`leaf_${o.leaves.type}.png`, true));
  let scale = 1;
  LODS.forEach((d, li) => {
    const g = t.createGeometry(d);
    if (li === 0) { g.leaves.computeBoundingBox(); g.branches.computeBoundingBox(); scale = s.h / Math.max(g.leaves.boundingBox.max.y, g.branches.boundingBox.max.y); }
    for (const x of [g.branches, g.leaves]) x.scale(scale, scale, scale);
    // canopy-shaped leaf normals: blend the card normal toward the direction from the canopy centre
    g.leaves.computeBoundingBox(); const bb = g.leaves.boundingBox, c = [(bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, (bb.min.z + bb.max.z) / 2];
    const P = g.leaves.attributes.position.array, N = g.leaves.attributes.normal.array;
    for (let i = 0; i < P.length; i += 3) {
      let x = P[i] - c[0], y = (P[i + 1] - c[1]) * 0.8 + 0.25 * s.h * 0.1, z = P[i + 2] - c[2]; const l = Math.hypot(x, y, z) || 1;
      let nx = N[i] * 0.25 + x / l, ny = N[i + 1] * 0.25 + y / l + 0.15, nz = N[i + 2] * 0.25 + z / l; const m = Math.hypot(nx, ny, nz);
      N[i] = nx / m; N[i + 1] = ny / m; N[i + 2] = nz / m;
    }
    const mesh = doc.createMesh(`${s.kind}_${li}`).addPrimitive(prim(g.branches, bark)).addPrimitive(prim(g.leaves, leaf));
    scene.addChild(doc.createNode(`${s.kind}_${li}`).setMesh(mesh));
    const tri = (x) => (x.index ? x.index.count : x.attributes.position.count) / 3;
    console.log(s.kind, 'lod', li, 'tris', tri(g.branches), '+', tri(g.leaves), 'scale', scale.toFixed(3));
  });
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await doc.transform(weld(), prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 86 }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
await io.write('../models/trees.glb', doc);
console.log('trees.glb', (fs.statSync('../models/trees.glb').size / 1024) | 0, 'KB');
