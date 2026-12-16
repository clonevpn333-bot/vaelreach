// Sample every Quaternius .ozz animation with the ozz WASM runtime and dump model-space joint matrices (30 fps).
import fs from 'fs';
import Factory from '../../lib/ozz/ozz.mjs';
const dir = process.argv[2], out = process.argv[3];
const M = await Factory();
const load = (fn, file) => { const b = fs.readFileSync(file); const p = M._ozz_alloc(b.length); M.HEAPU8.set(b, p); const r = fn(p, b.length); M._ozz_free(p); return r; };
load(M._ozz_load_skeleton, dir + '/skeleton.ozz');
const nj = M._ozz_num_joints();
const names = [], parents = [];
for (let i = 0; i < nj; i++) { names.push(M.UTF8ToString(M._ozz_joint_name(i))); parents.push(M._ozz_joint_parent(i)); }
const inst = M._ozz_create_instance();
const lp = M._ozz_alloc(16 * 4);
const sample = (anim, ratio, w) => { M.HEAPF32.set([anim, ratio, w, 0], lp >> 2); M._ozz_update(inst, 1, lp); const p = M._ozz_models_ptr(inst) >> 2; return M.HEAPF32.slice(p, p + nj * 16); };
const files = fs.readdirSync(dir).filter(f => f.startsWith('Rig_')).sort();
const anims = []; const chunks = [];
let first = -1;
for (const f of files) {
  const id = load(M._ozz_load_animation, dir + '/' + f); if (first < 0) first = id;
  const dur = M._ozz_anim_duration(id); const nf = Math.max(2, Math.round(dur * 30) + 1);
  for (let k = 0; k < nf; k++) chunks.push(sample(id, k / (nf - 1), 1));
  anims.push({ name: f.replace(/^Rig_|\.ozz$/g, ''), duration: dur, frames: nf });
}
const rest = sample(first, 0, 0);
const all = new Float32Array(rest.length + chunks.reduce((a, c) => a + c.length, 0));
all.set(rest, 0); let o = rest.length; for (const c of chunks) { all.set(c, o); o += c.length; }
fs.writeFileSync(out + '.bin', Buffer.from(all.buffer));
fs.writeFileSync(out + '.json', JSON.stringify({ names, parents, anims }));
console.log(nj, 'joints', anims.length, 'anims', (all.byteLength / 1048576).toFixed(1), 'MB');
console.log(names.join(' '));
