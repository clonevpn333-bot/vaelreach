import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f); const root = doc.getRoot();
  const b = getBounds(root.listScenes()[0]);
  const size = b.max.map((v, i) => +(v - b.min[i]).toFixed(2));
  const tex = root.listTextures().map(t => `${t.getImage()?.byteLength >> 10}K:${(t.getSize() || []).join('x')}`);
  const mats = root.listMaterials().map(m => m.getName());
  let tris = 0, prims = 0; for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { prims++; tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; }
  console.log(f.split('/').slice(-1)[0], 'tris', tris, 'prims', prims, 'skins', root.listSkins().length, 'size', size, 'min', b.min.map(v => +v.toFixed(2)), 'meshes', root.listMeshes().length, 'mats', mats.length, 'tex', tex.slice(0, 6).join(' '));
}
