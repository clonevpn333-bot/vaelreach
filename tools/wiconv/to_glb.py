# Convert a Wicked Engine humanoid character (.wiscene) to a glTF 2.0 binary, with:
#  - skinned meshes (one primitive per subset, shared vertex buffers), embedded PNG textures
#  - VRM expressions baked into named morph targets (sparse accessors)
#  - humanoid animations from other .wiscene files, retargeted the same way Wicked Engine's
#    Scene::RetargetAnimation(bake_data=true) does, then converted to glTF space.
# Wicked Engine is left-handed; its glTF importer mirrors Z (FlipZAxis). We apply the same mirror back.
# Usage: python3 to_glb.py character.wiscene out.glb anims.wiscene[:prefix] ...
import sys, json, struct
import numpy as np
from wiscene import read_scene, HUMAN_BONES, PRESETS

# ---------- math (DirectX row-vector convention: v' = v @ M, local = S @ R @ T) ----------
def q2m(q):
    x, y, z, w = q
    c = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                  [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                  [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
    return c.T  # row-vector form
def m2q(r):
    c = r.T; t = np.trace(c)
    if t > 0:
        s = np.sqrt(t+1)*2; w = .25*s; x = (c[2,1]-c[1,2])/s; y = (c[0,2]-c[2,0])/s; z = (c[1,0]-c[0,1])/s
    elif c[0,0] > c[1,1] and c[0,0] > c[2,2]:
        s = np.sqrt(1+c[0,0]-c[1,1]-c[2,2])*2; w = (c[2,1]-c[1,2])/s; x = .25*s; y = (c[0,1]+c[1,0])/s; z = (c[0,2]+c[2,0])/s
    elif c[1,1] > c[2,2]:
        s = np.sqrt(1+c[1,1]-c[0,0]-c[2,2])*2; w = (c[0,2]-c[2,0])/s; x = (c[0,1]+c[1,0])/s; y = .25*s; z = (c[1,2]+c[2,1])/s
    else:
        s = np.sqrt(1+c[2,2]-c[0,0]-c[1,1])*2; w = (c[1,0]-c[0,1])/s; x = (c[0,2]+c[2,0])/s; y = (c[1,2]+c[2,1])/s; z = .25*s
    q = np.array([x, y, z, w]); return q/np.linalg.norm(q)
def trs(s, r, t):
    M = np.eye(4); M[:3,:3] = np.diag(s) @ q2m(np.asarray(r, float)); M[3,:3] = t; return M
def decompose(M):
    R = M[:3,:3].copy(); s = np.linalg.norm(R, axis=1); R /= s[:,None]
    if np.linalg.det(R) < 0: s[0] *= -1; R[0] *= -1
    return s, m2q(R), M[3,:3].copy()

def local_m(S, e): t = S['transforms'][e]; return trs(t['s'], t['r'], t['t'])
def parent_m(S, e):
    M = np.eye(4); H = S['hierarchy']
    while e in H:
        e = H[e]
        if e in S['transforms']: M = M @ local_m(S, e)
    return M

# ---------- handedness flip (same as WE FlipZAxis, which is its own inverse) ----------
SGN = np.array([1, 1, -1, 1.])
def flipM(M): return M * np.outer(SGN, SGN)
def flipT(t): return np.array([t[0], t[1], -t[2]])
def flipQ(q): return np.array([-q[0], -q[1], q[2], q[3]])

# ---------- glTF builder ----------
class G:
    def __init__(s):
        s.j = {'asset': {'version': '2.0', 'generator': 'vaelreach wiconv (Wicked Engine content, MIT)'}, 'scene': 0, 'scenes': [{'nodes': []}],
               'nodes': [], 'meshes': [], 'skins': [], 'materials': [], 'textures': [], 'images': [], 'samplers': [{'magFilter': 9729, 'minFilter': 9987}],
               'accessors': [], 'bufferViews': [], 'animations': [], 'buffers': [{'byteLength': 0}]}
        s.bin = bytearray()
    def view(s, data, target=None):
        while len(s.bin) % 4: s.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(s.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        s.bin += data; s.j['bufferViews'].append(v); return len(s.j['bufferViews'])-1
    def acc(s, arr, type_, ctype=None, target=None, minmax=False, normalized=False):
        arr = np.ascontiguousarray(arr)
        ct = ctype or {np.dtype('float32'): 5126, np.dtype('uint16'): 5123, np.dtype('uint32'): 5125, np.dtype('uint8'): 5121}[arr.dtype]
        a = {'bufferView': s.view(arr.tobytes(), target), 'componentType': ct, 'count': int(arr.shape[0]), 'type': type_}
        if normalized: a['normalized'] = True
        if minmax:
            r = arr.reshape(arr.shape[0], -1); a['min'] = r.min(0).tolist(); a['max'] = r.max(0).tolist()
        s.j['accessors'].append(a); return len(s.j['accessors'])-1
    def sparse_vec3(s, n, idx, vals):
        idx = np.ascontiguousarray(idx, np.uint32); vals = np.ascontiguousarray(vals, np.float32)
        a = {'componentType': 5126, 'count': n, 'type': 'VEC3', 'min': (vals.min(0) if len(vals) else np.zeros(3)).tolist(), 'max': (vals.max(0) if len(vals) else np.zeros(3)).tolist()}
        a['min'] = np.minimum(a['min'], 0).tolist(); a['max'] = np.maximum(a['max'], 0).tolist()
        if len(idx):
            a['sparse'] = {'count': int(len(idx)), 'indices': {'bufferView': s.view(idx.tobytes()), 'componentType': 5125},
                           'values': {'bufferView': s.view(vals.tobytes())}}
        s.j['accessors'].append(a); return len(s.j['accessors'])-1
    def image(s, png):
        s.j['images'].append({'bufferView': s.view(png), 'mimeType': 'image/png'})
        s.j['textures'].append({'source': len(s.j['images'])-1, 'sampler': 0}); return len(s.j['textures'])-1
    def write(s, path):
        for k in [k for k, v in s.j.items() if isinstance(v, list) and not v]: del s.j[k]
        while len(s.bin) % 4: s.bin.append(0)
        s.j['buffers'][0]['byteLength'] = len(s.bin)
        js = json.dumps(s.j, separators=(',', ':')).encode()
        js += b' ' * ((4 - len(js) % 4) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(s.bin)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
            f.write(struct.pack('<II', len(s.bin), 0x004E4942)); f.write(s.bin)

# Rigify (Quaternius Universal Animation Library) joint names -> humanoid bones
def rigify_map(name):
    n = name.replace('DEF-', '')
    side = {'L': 'Left', 'R': 'Right'}.get(n[-1], '') if n[-2:-1] == '.' else ''
    base = n[:-2] if side else n
    fixed = {'hips': 'Hips', 'spine.001': 'Spine', 'spine.002': 'Chest', 'spine.003': 'UpperChest', 'neck': 'Neck', 'head': 'Head',
             'shoulder': 'Shoulder', 'upper_arm': 'UpperArm', 'forearm': 'LowerArm', 'hand': 'Hand',
             'thigh': 'UpperLeg', 'shin': 'LowerLeg', 'foot': 'Foot', 'toe': 'Toes'}
    if base in fixed: return side + fixed[base]
    fing = {'f_index': 'Index', 'f_middle': 'Middle', 'f_ring': 'Ring', 'f_pinky': 'Little', 'thumb': 'Thumb'}
    for k, v in fing.items():
        if base.startswith(k + '.0'):
            i = int(base[-1]) - 1
            seg = (['Metacarpal', 'Proximal', 'Distal'] if v == 'Thumb' else ['Proximal', 'Intermediate', 'Distal'])[i]
            return side + v + seg
    return None

RY180 = np.diag([-1.0, 1, -1, 1])

def ozz_scene(path):
    # Fake a wiscene dict from tools/ozzdump output: model-space column-major matrices (glTF space) -> WE local TRS.
    meta = json.load(open(path)); F = np.fromfile(path[:-5] + '.bin', np.float32).reshape(-1, len(meta['names']), 4, 4)
    names, par = meta['names'], meta['parents']; nj = len(names)
    def locals_(models):
        # row-vector form == column-major floats. The UAL rig faces -Z while the VRoid humans face +Z; Wicked Engine's
        # retarget compares world-space rest orientations, so turn the source 180 degrees about Y first.
        Mw = [flipM(models[i].astype(np.float64)) @ RY180 for i in range(nj)]
        return [Mw[i] @ np.linalg.inv(Mw[par[i]]) if par[i] >= 0 else Mw[i] for i in range(nj)]
    A = {'names': {}, 'transforms': {}, 'hierarchy': {}, 'humanoids': {0: {}}, 'animations': {}, 'animation_datas': {}}
    for i, n in enumerate(names):
        A['names'][i + 1] = n
        if par[i] >= 0: A['hierarchy'][i + 1] = par[i] + 1
        hb = rigify_map(n)
        if hb: A['humanoids'][0][hb] = i + 1
    for i, L in enumerate(locals_(F[0])):
        s, q, t = decompose(L); A['transforms'][i + 1] = {'s': s.tolist(), 'r': q.tolist(), 't': t.tolist()}
    off = 1; did = 10000
    for k, an in enumerate(meta['anims']):
        nf = an['frames']; tt = np.linspace(0, an['duration'], nf, dtype=np.float32)
        Ls = [locals_(F[off + f]) for f in range(nf)]; off += nf
        ae = 1000 + k; A['names'][ae] = an['name']; ch, sm = [], []
        for i in range(nj):
            if not rigify_map(names[i]): continue
            dec = [decompose(Ls[f][i]) for f in range(nf)]
            for path_, comp in ((1, 1), (0, 2)):
                if path_ == 0 and rigify_map(names[i]) != 'Hips': continue
                did += 1; A['animation_datas'][did] = {'t': tt, 'd': np.concatenate([d[comp] for d in dec]).astype(np.float32)}
                ch.append({'path': path_, 'target': i + 1, 'sampler': len(sm), 'retarget': -1}); sm.append({'mode': 0, 'data': did})
        A['animations'][ae] = {'start': 0.0, 'end': an['duration'], 'channels': ch, 'samplers': sm, 'retargets': []}
    return A

def convert(src, out, anim_files):
    S = read_scene(src); N = S['names']; H = S['hierarchy']
    g = G()
    arms = list(S['armatures'].items())
    # node set: bones and their ancestors with transforms
    ents = []
    def add(e):
        if e in ents or e not in S['transforms']: return
        if e in H: add(H[e])
        ents.append(e)
    for _, arm in arms:
        for b in arm['bones']: add(b)
        add(_)
    nid = {e: i for i, e in enumerate(ents)}
    for e in ents:
        t = S['transforms'][e]
        node = {'name': N.get(e, 'n%d' % e)}
        tt = flipT(t['t']); q = flipQ(t['r'])
        if np.any(np.abs(tt) > 1e-7): node['translation'] = tt.tolist()
        if abs(q[3]) < 0.9999999: node['rotation'] = q.tolist()
        if np.any(np.abs(np.array(t['s']) - 1) > 1e-6): node['scale'] = list(t['s'])
        g.j['nodes'].append(node)
    for e in ents:
        p = H.get(e)
        if p in nid: g.j['nodes'][nid[p]].setdefault('children', []).append(nid[e])
        else: g.j['scenes'][0]['nodes'].append(nid[e])
    skin_of = {}
    for ae, arm in arms:
        bones = arm['bones']
        # bind-pose sanity: world(bone) @ ibm should be ~identity for a mesh saved in bind pose
        AW = (local_m(S, ae) @ parent_m(S, ae)) if ae in S['transforms'] else np.eye(4)
        E = [np.abs(arm['ibm'][i].reshape(4, 4) @ local_m(S, b) @ parent_m(S, b) @ np.linalg.inv(AW) - np.eye(4)).max() for i, b in enumerate(bones)]
        print('armature', N.get(ae), 'bind pose error max', round(float(max(E)), 4), 'worst', N.get(bones[int(np.argmax(E))]))
        ibm = np.stack([flipM(m.reshape(4, 4)) for m in arm['ibm']]).astype(np.float32)
        g.j['skins'].append({'joints': [nid[b] for b in bones], 'inverseBindMatrices': g.acc(ibm.reshape(-1, 16), 'MAT4'),
                             'skeleton': g.j['scenes'][0]['nodes'][0]})
        skin_of[ae] = len(g.j['skins']) - 1
    # materials
    texid = {}
    def tex(name):
        if not name or name not in S['resources']: return None
        if name not in texid: texid[name] = g.image(S['resources'][name])
        return texid[name]
    matid = {}
    for e, m in S['materials'].items():
        mm = {'name': N.get(e, 'mat').replace(' (Instance)', ''), 'pbrMetallicRoughness': {'baseColorFactor': m['baseColor'], 'metallicFactor': 0.0, 'roughnessFactor': 0.85},
              'extras': {'wiShader': m['shaderType']}}
        b = tex(m['tex']['base'])
        if b is not None: mm['pbrMetallicRoughness']['baseColorTexture'] = {'index': b}
        if m['blend'] == 1: mm['alphaMode'] = 'BLEND'
        elif m['alphaRef'] < 0.999: mm['alphaMode'] = 'MASK'; mm['alphaCutoff'] = round(1 - m['alphaRef'], 3)
        if m['doubleSided']: mm['doubleSided'] = True
        g.j['materials'].append(mm); matid[e] = len(g.j['materials']) - 1
    # expressions -> morph target definitions per mesh
    expr = {}
    for x in S.get('expressions', {}).values():
        for ex in x['expr']:
            if ex['preset'] >= len(PRESETS) or PRESETS[ex['preset']] == 'Neutral': continue
            for me, idx, w in ex['bind']: expr.setdefault(me, []).append((PRESETS[ex['preset']], idx, w))
    # meshes
    for me, m in S['meshes'].items():
        if m['armature'] not in skin_of: continue
        n = len(m['pos'])
        pos = (m['pos'] * [1, 1, -1]).astype(np.float32); nrm = (m['nrm'] * [1, 1, -1]).astype(np.float32)
        nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-8)
        w = m['bw'].astype(np.float32); w /= np.maximum(w.sum(1, keepdims=True), 1e-8)
        j = np.where(w > 0, m['bi'], 0).astype(np.uint16)
        attrs = {'POSITION': g.acc(pos, 'VEC3', target=34962, minmax=True), 'NORMAL': g.acc(nrm, 'VEC3', target=34962),
                 'TEXCOORD_0': g.acc(m['uv0'].astype(np.float32), 'VEC2', target=34962),
                 'JOINTS_0': g.acc(j, 'VEC4', target=34962), 'WEIGHTS_0': g.acc(w, 'VEC4', target=34962)}
        targets, tnames = [], []
        for name, idx, wt in expr.get(me, []):
            d = (m['morphs'][idx][0] * wt * [1, 1, -1]).astype(np.float32)
            nz = np.nonzero(np.abs(d).max(1) > 1e-6)[0]
            targets.append({'POSITION': g.sparse_vec3(n, nz, d[nz])}); tnames.append(name)
        nsub = m['subsets_per_lod'] or len(m['subsets'])
        prims = []
        for mat, off, cnt, _ in m['subsets'][:nsub]:
            if cnt == 0: continue
            ix = m['idx'][off:off + cnt].reshape(-1, 3)[:, [0, 2, 1]].reshape(-1)  # mirrored -> reverse winding
            ix = ix.astype(np.uint16 if n < 65536 else np.uint32)
            p = {'attributes': attrs, 'indices': g.acc(ix, 'SCALAR', target=34963), 'material': matid[mat]}
            if targets: p['targets'] = targets
            prims.append(p)
        mesh = {'name': N.get(me, 'mesh').replace(' (merged).baked', ''), 'primitives': prims}
        if targets: mesh['weights'] = [0.0] * len(targets); mesh['extras'] = {'targetNames': tnames}
        g.j['meshes'].append(mesh)
        g.j['nodes'].append({'name': mesh['name'], 'mesh': len(g.j['meshes']) - 1, 'skin': skin_of[m['armature']]})
        ae = m['armature']
        if ae in nid: g.j['nodes'][nid[ae]].setdefault('children', []).append(len(g.j['nodes']) - 1)
        else: g.j['scenes'][0]['nodes'].append(len(g.j['nodes']) - 1)
        print('mesh', mesh['name'], n, 'verts', sum(len(m['idx'][o:o+c]) for _, o, c, _ in m['subsets'][:nsub]) // 3, 'tris', 'morphs', tnames)
    # animations
    hum_d = next(iter(S['humanoids'].values()))
    for spec in anim_files:
        path, _, prefix = spec.partition(':')
        A = ozz_scene(path) if path.endswith('.json') else read_scene(path); AN = A['names']
        bone2hb = {}
        for h in A['humanoids'].values():
            for hb, e in h.items():
                if e: bone2hb[e] = hb
        for ae, an in A['animations'].items():
            chans, samps = [], []
            for ch in an['channels']:
                hb = bone2hb.get(ch['target'])
                if hb is None or not hum_d.get(hb) or hum_d[hb] not in nid: continue
                if ch['path'] == 2 or (ch['path'] == 0 and hb != 'Hips'): continue  # keep rotations + hips translation
                src_b, dst_b = ch['target'], hum_d[hb]
                sP = parent_m(A, src_b); sM = local_m(A, src_b) @ sP
                dP = parent_m(S, dst_b); dM = local_m(S, dst_b) @ dP
                dstRel = dM @ np.linalg.inv(sM); srcRelP = sP @ np.linalg.inv(dP)
                sm = an['samplers'][ch['sampler']]; D = A['animation_datas'][sm['data']]
                tt = np.asarray(D['t'], np.float32); st = A['transforms'][src_b]
                if ch['path'] == 1:
                    q = D['d'].reshape(-1, 4); outv = []
                    prev = None
                    for k in q:
                        r = flipQ(decompose(dstRel @ trs(st['s'], k / np.linalg.norm(k), st['t']) @ srcRelP)[1])
                        if prev is not None and np.dot(prev, r) < 0: r = -r
                        prev = r; outv.append(r)
                    outv = np.array(outv, np.float32); path_ = 'rotation'; typ = 'VEC4'
                else:
                    v = D['d'].reshape(-1, 3)
                    outv = np.array([flipT(decompose(dstRel @ trs(st['s'], st['r'], k) @ srcRelP)[2]) for k in v], np.float32); path_ = 'translation'; typ = 'VEC3'
                if len(tt) != len(outv): continue
                tt = tt - an['start']
                si = len(samps)
                samps.append({'input': g.acc(tt, 'SCALAR', minmax=True), 'output': g.acc(outv, typ),
                              'interpolation': ['LINEAR', 'STEP', 'CUBICSPLINE'][min(sm['mode'], 1)]})
                chans.append({'sampler': si, 'target': {'node': nid[dst_b], 'path': path_}})
            if chans:
                g.j['animations'].append({'name': prefix + AN.get(ae, 'anim%d' % ae), 'channels': chans, 'samplers': samps})
                print('anim', prefix + AN.get(ae, ''), len(chans), 'channels', round(an['end'] - an['start'], 2), 's')
    g.write(out)
    print('wrote', out, len(g.bin) // 1024, 'KB')

if __name__ == '__main__':
    convert(sys.argv[1], sys.argv[2], sys.argv[3:])
