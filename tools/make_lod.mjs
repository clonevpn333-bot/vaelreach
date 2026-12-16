// Far LOD for kit buildings: meshopt-simplified mesh (~target tris) + 256² textures. Usage: node tools/make_lod.mjs in.glb out.glb [tris]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, prune, meshopt, reorder, quantize, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const [inp, out, target = 2500, texSize = 256] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp);
let tris = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += p.getIndices().getCount() / 3;
await doc.transform(weld({ tolerance: 0.0005 }), simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, target / tris), error: +(process.env.LOD_ERR || 0.02), lockBorder: false }), prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [+texSize, +texSize], quality: 80 }), reorder({ encoder: MeshoptEncoder }), quantize(), meshopt({ encoder: MeshoptEncoder }));
let t2 = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t2 += p.getIndices().getCount() / 3;
await io.write(out, doc); console.log(out, tris, '->', t2);
