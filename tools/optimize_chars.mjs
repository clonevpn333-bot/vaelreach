// glTF-Transform pipeline for the converted Wicked Engine humans:
// resample/prune/dedup, WebP textures, optional simplification (NPC LOD), sparse morphs, quantize + meshopt.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { resample, prune, dedup, textureCompress, weld, simplify, sparse, quantize, meshopt, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
const [src, out, texSize = '1024', ratio = '1'] = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(src);
const steps = [resample({ tolerance: 2e-4 }), prune(), dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [+texSize, +texSize], quality: 88 })];
if (+ratio < 1) steps.push(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: +ratio, error: 0.004 }));
steps.push(sparse({ ratio: 0.2 }), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
await doc.transform(...steps);
await io.write(out, doc);
let v = 0, t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { v += p.getAttribute('POSITION').getCount(); t += p.getIndices().getCount() / 3; }
console.log(out, 'verts(sum per prim)', v, 'tris', t, 'anims', doc.getRoot().listAnimations().length);
