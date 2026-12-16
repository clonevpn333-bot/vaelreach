import { Tree } from './eztree/index.js';
for (const name of ['Oak Medium', 'Oak Large', 'Ash Medium', 'Aspen Medium', 'Pine Medium', 'Pine Large', 'Bush 1', 'Bush 2', 'Bush 3']) {
  const t = new Tree(); t.loadPreset(name);
  const out = [];
  for (const d of [{}, { sectionStride: 3, segmentFactor: 0.75, leafStride: 2, leafScale: 1.25 }, { sectionStride: 6, segmentFactor: 0.4, leafStride: 4, leafScale: 1.6, billboard: 'single' }]) {
    const g = t.createGeometry(d);
    const tri = (x) => (x.index ? x.index.count : x.attributes.position.count) / 3;
    g.branches.computeBoundingBox(); g.leaves.computeBoundingBox();
    out.push(`${tri(g.branches)}/${tri(g.leaves)}`);
    if (!Object.keys(d).length) out.push('h=' + g.leaves.boundingBox.max.y.toFixed(1) + ' w=' + (g.leaves.boundingBox.max.x - g.leaves.boundingBox.min.x).toFixed(1) + ' attrs=' + Object.keys(g.leaves.attributes).join(','));
  }
  console.log(name.padEnd(13), out.join('  '));
}
