// Poly Haven modular_fort_01 (CC0) → models/landmarks/fort_kit.glb: only the pieces the fort generator uses, each node
// kept separate (pivot = piece corner, walls run along local +z), simplified ~50%, 1024² WebP textures.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, prune, textureCompress, reorder, meshopt, dedup } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const KEEP = ['wall_thin_straight_02', 'wall_thin_straight_04', 'wall_thin_gate_01', 'tower_round'];
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read('build/ph/models/modular_fort_01/modular_fort_01_1k.gltf');
const scene = doc.getRoot().listScenes()[0];
for (const n of doc.getRoot().listNodes()) { const k = n.getName().replace('modular_fort_01_', ''); if (!KEEP.includes(k)) n.dispose(); else n.setName(k); }
await doc.transform(prune(), dedup(), weld({ tolerance: 0.0005 }), simplify({ simplifier: MeshoptSimplifier, ratio: 0.5, error: 0.004 }), prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }));
let t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += p.getIndices().getCount() / 3;
await io.write('models/landmarks/fort_kit.glb', doc); console.log('fort_kit tris', t, doc.getRoot().listNodes().map(n => n.getName()));
