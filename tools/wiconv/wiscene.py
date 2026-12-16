# Wicked Engine .wiscene reader: the subset of components needed to rebuild skinned humans and their
# animations (names, transforms, hierarchy, materials, meshes, armatures, humanoids, animations, resources).
# Mirrors WickedEngine/wiScene_Serializers.cpp (archive version 92-93). Note: bool is stored as 4 bytes,
# (unsigned) int / uint32_t as 8 bytes, uint8 as 1 byte; raw structs (XMFLOAT*, XMUINT*) are memcpy'd.
import numpy as np
from wiarchive import Ar

HUMAN_BONES = ['Hips','Spine','Chest','UpperChest','Neck','Head','LeftEye','RightEye','Jaw','LeftUpperLeg','LeftLowerLeg','LeftFoot','LeftToes',
 'RightUpperLeg','RightLowerLeg','RightFoot','RightToes','LeftShoulder','LeftUpperArm','LeftLowerArm','LeftHand','RightShoulder','RightUpperArm',
 'RightLowerArm','RightHand','LeftThumbMetacarpal','LeftThumbProximal','LeftThumbDistal','LeftIndexProximal','LeftIndexIntermediate','LeftIndexDistal',
 'LeftMiddleProximal','LeftMiddleIntermediate','LeftMiddleDistal','LeftRingProximal','LeftRingIntermediate','LeftRingDistal','LeftLittleProximal',
 'LeftLittleIntermediate','LeftLittleDistal','RightThumbMetacarpal','RightThumbProximal','RightThumbDistal','RightIndexIntermediate','RightIndexDistal',
 'RightIndexProximal','RightMiddleProximal','RightMiddleIntermediate','RightMiddleDistal','RightRingProximal','RightRingIntermediate','RightRingDistal',
 'RightLittleProximal','RightLittleIntermediate','RightLittleDistal']

def npvec(a, dtype, comps):
    n = a.u64(); it = np.dtype(dtype).itemsize * comps
    arr = np.frombuffer(a.d, dtype=dtype, count=n * comps, offset=a.pos).reshape(n, comps) if comps > 1 else np.frombuffer(a.d, dtype=dtype, count=n, offset=a.pos)
    a.pos += n * it; return arr

def read_scene(path):
    a = Ar(path); V = a.version
    a.u64()  # reserved (uint32 stored as 8 bytes)
    jb, ja = a.u64(), a.u64(); lib_start = a.pos
    # resources (embedded files)
    res = {}
    a.pos = jb
    for _ in range(a.u64()):
        name = a.string(); a.u64(); data = a.bytesvec(); res[name] = data
    a.pos = lib_start
    S = {'version': V, 'resources': res}
    while a.boolean():
        name = a.string(); jp = a.u64(); ver = a.u64()
        short = name.split('::')[-1]
        fn = READERS.get(short)
        if fn:
            n = a.u64(); comps = [fn(a, V, ver) for _ in range(n)]
            ents = [a.u64() for _ in range(n)]
            assert a.pos == jp, (short, a.pos, jp)
            S[short] = dict(zip(ents, comps))
        a.pos = jp
    return S

def r_name(a, V, v): return a.string()
def r_transform(a, V, v):
    a.u64(); s = a.fN(3); r = a.fN(4); t = a.fN(3); return {'s': s, 'r': r, 't': t}
def r_hier(a, V, v): p = a.u64(); a.u64(); return p
def r_material(a, V, v):
    m = {}
    fl = a.u64(); a.u8(); a.u8(); m['blend'] = a.u8()
    m['baseColor'] = a.fN(4); m['emissive'] = a.fN(4); a.fN(4)
    m['roughness'] = a.f32(); a.f32(); m['metalness'] = a.f32(); a.f32(); a.f32(); a.f32(); m['alphaRef'] = a.f32()
    a.fN(2); a.f32(); a.f32()
    tex = [a.string() for _ in range(4)]          # basecolor, surface, normal, displacement
    tex.append(a.string())                         # emissive
    tex.append(a.string())                         # occlusion
    for _ in range(6): a.u64()
    a.f32(); a.u8(); m['shaderType'] = a.u64(); a.u64()
    a.fN(4); a.fN(4)                               # sss, specular
    a.f32(); a.string(); a.u64()                   # transmission
    a.fN(4); a.f32(); a.string(); a.string(); a.u64(); a.u64(); a.f32(); a.f32(); a.string(); a.string(); a.string(); a.u64(); a.u64(); a.u64()
    a.string(); a.u64()                            # specular map
    if v >= 1: a.pos += 16                         # uint4 userdata
    if v >= 2: a.f32(); a.f32(); a.string(); a.u64()
    if v >= 3: a.string(); a.u64()
    if v >= 4: a.f32()
    if v >= 5: a.fN(4)
    if v >= 6: a.f32()
    if v >= 7: a.f32()
    if v >= 8: a.f32()
    if v >= 9: a.fN(3); a.fN(3); a.f32()
    if v >= 10: a.u64()
    if v >= 11: a.f32()
    m['flags'] = fl; m['doubleSided'] = bool(fl & (1 << 11))
    m['tex'] = {'base': tex[0], 'surface': tex[1], 'normal': tex[2], 'emissive': tex[4]}
    return m
def r_mesh(a, V, v):
    m = {}
    a.u64()
    m['pos'] = npvec(a, '<f4', 3); m['nrm'] = npvec(a, '<f4', 3); m['uv0'] = npvec(a, '<f4', 2)
    m['bi'] = npvec(a, '<u4', 4); m['bw'] = npvec(a, '<f4', 4); npvec(a, '<f4', 2)
    m['col'] = npvec(a, '<u8', 1); m['idx'] = npvec(a, '<u8', 1).astype(np.uint32)
    subs = []
    for _ in range(a.u64()):
        mat = a.u64(); off = a.u64(); cnt = a.u64(); nm = a.string() if v >= 4 else ''
        subs.append((mat, off, cnt, nm))
    m['subsets'] = subs
    a.f32(); m['armature'] = a.u64()
    npvec(a, '<f4', 2)          # uvset1
    npvec(a, '<u1', 1)          # wind weights
    npvec(a, '<f4', 4)          # tangents
    targets = []
    for _ in range(a.u64()):
        tp = npvec(a, '<f4', 3); tn = npvec(a, '<f4', 3); w = a.f32()
        sp = npvec(a, '<u8', 1) if v >= 1 else None
        sn = npvec(a, '<u8', 1) if v >= 2 else None
        targets.append((tp, tn, w, sp, sn))
    m['morphs'] = targets
    m['subsets_per_lod'] = a.u64()
    if v >= 3:
        m['bi2'] = npvec(a, '<u4', 4); m['bw2'] = npvec(a, '<f4', 4)
    return m
def r_armature(a, V, v):
    a.u64(); bones = [a.u64() for _ in range(a.u64())]
    ib = npvec(a, '<f4', 16)
    return {'bones': bones, 'ibm': ib}
def r_humanoid(a, V, v):
    a.u64(); a.fN(3); a.fN(2); a.f32(); a.fN(2); a.f32()
    bones = [a.u64() for _ in HUMAN_BONES]
    if v >= 1: a.f32(); a.f32()
    if v >= 2: a.u64()
    if v >= 3: a.f32(); a.f32()
    return dict(zip(HUMAN_BONES, bones))
def r_anim(a, V, v):
    an = {}
    a.u64(); an['start'] = a.f32(); an['end'] = a.f32(); a.f32(); a.f32(); a.f32()
    ch = []
    for _ in range(a.u64()):
        a.u64(); path = a.u64(); tgt = a.u64(); si = a.i64(); ri = a.i64() if v >= 1 else -1
        ch.append({'path': path, 'target': tgt, 'sampler': si, 'retarget': ri})
    sm = []
    for _ in range(a.u64()):
        a.u64(); mode = a.u64(); data = a.u64(); sm.append({'mode': mode, 'data': data})
    rt = []
    if v >= 1:
        for _ in range(a.u64()):
            src = a.u64(); d = a.fN(16); s = a.fN(16); rt.append({'source': src, 'dst': d, 'src': s})
    an['channels'] = ch; an['samplers'] = sm; an['retargets'] = rt
    an['rootMotionBone'] = a.u64() if v >= 2 else 0
    return an
def r_animdata(a, V, v):
    a.u64(); t = npvec(a, '<f4', 1); d = npvec(a, '<f4', 1); return {'t': t, 'd': d}

PRESETS=['Happy','Angry','Sad','Relaxed','Surprised','Aa','Ih','Ou','Ee','Oh','Blink','BlinkLeft','BlinkRight','LookUp','LookDown','LookLeft','LookRight','Neutral']
def r_expr(a, V, v):
    a.u64(); presets=[a.i64() for _ in PRESETS]
    a.f32(); a.f32(); a.u64(); a.f32(); a.f32()
    ex=[]
    for _ in range(a.u64()):
        nm=a.string(); w=a.f32(); pre=a.u64(); a.u64(); a.u64(); a.u64()
        b=[(a.u64(), a.i64(), a.f32()) for _ in range(a.u64())]
        ex.append({'name':nm,'preset':pre,'bind':b})
    return {'presets':presets,'expr':ex}

READERS = {'expressions': r_expr, 'names': r_name, 'transforms': r_transform, 'hierarchy': r_hier, 'materials': r_material, 'meshes': r_mesh,
           'armatures': r_armature, 'humanoids': r_humanoid, 'animations': r_anim, 'animation_datas': r_animdata}

if __name__ == '__main__':
    import sys
    S = read_scene(sys.argv[1])
    print({k: len(v) for k, v in S.items() if isinstance(v, dict)})
    for e, m in S.get('meshes', {}).items():
        print('mesh', S['names'].get(e), len(m['pos']), 'verts', len(m['idx']) // 3, 'tris', 'subsets', len(m['subsets']), 'lodsub', m['subsets_per_lod'], 'morphs', len(m['morphs']))
    for e, m in S.get('materials', {}).items(): print('mat', S['names'].get(e), m['tex']['base'], [round(x, 2) for x in m['baseColor']], 'shader', m['shaderType'])
    print('resources', [(k, len(v)) for k, v in S['resources'].items()][:30])
    for e, an in S.get('animations', {}).items(): print('anim', S['names'].get(e), round(an['end'] - an['start'], 2), 'ch', len(an['channels']), 'rt', len(an['retargets']))
