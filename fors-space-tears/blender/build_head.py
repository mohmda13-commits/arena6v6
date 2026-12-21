"""Build the hero head asset (assets/character/head.glb) from ICT-FaceKit (MIT).

  * identity   : blender/identity.json (100 PCA coefficients -> an original face, not a scan of a real person)
  * topology   : ICT quads, Catmull-Clark subdivided with Blender (level SUBDIV) for film-smooth eyelids
  * blendshapes: all ICT expression shapes, subdivided with the same operator, stored as sparse glTF morph targets
  * rig        : root -> neck -> head -> (eyeL, eyeR) joints with smooth neck weights (glTF skin)
  * extras     : landmark vertex ids, eye sphere fits, per-vertex "pid" for normal welding

Run:  python blender/build_head.py [subdiv=2]
"""
import sys, os, json, math, time, numpy as np, bpy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from glb_writer import GLB

SUBDIV = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 2
OUT = 'assets/character/head.glb'
os.makedirs('assets/character', exist_ok=True)
t00 = time.time()

d = np.load('out/cache/ict.npz', allow_pickle=True)
NEU, ID, EX = d['neutral'].astype(np.float64), d['identity'].astype(np.float64), d['expression'].astype(np.float64)
F, FT, UV, MATS = d['faces'], d['face_uv'], d['uvs'], d['mats']
mat_names = [str(s) for s in d['mat_names']]; exp_names = [str(s) for s in d['exp_names']]
coeffs = np.array(json.load(open('blender/identity.json'))['coeffs'])
V0 = (NEU + np.tensordot(coeffs, ID, axes=1)) * 0.01          # metres, Y up, +Z forward, +X = character's left
EXm = EX * 0.01
print('expressions:', len(exp_names))

LANDMARKS68 = [1225, 1888, 1052, 367, 1719, 1722, 2199, 1447, 966, 3661, 4390, 3927, 3924, 2608, 3272, 4088, 3443, 268, 493, 1914, 2044, 1401, 3615, 4240, 4114, 2734, 2509, 978, 4527, 4942, 4857, 1140, 2075, 1147, 4269, 3360, 1507, 1542, 1537, 1528, 1518, 1511, 3742, 3751, 3756, 3721, 3725, 3732, 5708, 5695, 2081, 0, 4275, 6200, 6213, 6346, 6461, 5518, 5957, 5841, 5702, 5711, 5533, 6216, 6207, 6470, 5517, 5966]


def submesh(mat_list):
    fm = np.isin(MATS, [mat_names.index(m) for m in mat_list])
    f = F[fm]; ft = FT[fm]
    used = np.unique(f[f >= 0]); remap = -np.ones(F.max() + 1, np.int64); remap[used] = np.arange(len(used))
    f2 = np.where(f >= 0, remap[np.maximum(f, 0)], -1)
    return used, f2, ft


def _make_eval(ob):
    def evaluate(coords, topo=False):
        ob.data.vertices.foreach_set('co', np.ascontiguousarray(coords, np.float32).reshape(-1)); ob.data.update()
        dg = bpy.context.evaluated_depsgraph_get(); dg.update()
        oe = ob.evaluated_get(dg); me = oe.to_mesh()
        n = len(me.vertices); co = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3).astype(np.float64)
        res = (co,)
        if topo:
            nl = len(me.loops); lv = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', lv)
            luv = np.empty(nl * 2, np.float32); me.uv_layers[0].data.foreach_get('uv', luv); luv = luv.reshape(-1, 2)
            npoly = len(me.polygons); ls = np.empty(npoly, np.int32); lt = np.empty(npoly, np.int32)
            me.polygons.foreach_get('loop_start', ls); me.polygons.foreach_get('loop_total', lt)
            res = (co, lv, luv, ls, lt)
        oe.to_mesh_clear()
        return res
    return evaluate


def _add_subsurf(ob, level=1):
    sub = ob.modifiers.new('sub', 'SUBSURF'); sub.levels = level; sub.render_levels = level
    sub.subdivision_type = 'CATMULL_CLARK'; sub.uv_smooth = 'PRESERVE_BOUNDARIES'; sub.boundary_smooth = 'ALL'
    sub.use_limit_surface = False
    bpy.context.view_layer.update()
    return sub


def probe_stencil(ob, evaluate, n):
    """Recover the exact one-level Catmull-Clark stencil matrix that Blender applies to `ob` (m x n, CSR) by probing with
    coloured impulses: vertices of one colour never influence the same refined point, so one evaluation per colour suffices."""
    import scipy.sparse as sp
    me = ob.data
    neigh = [set() for _ in range(n)]
    for p in me.polygons:
        vs = list(p.vertices)
        for a in vs: neigh[a].update(vs)
    for e in me.edges:
        a, b = e.vertices; neigh[a].add(b); neigh[b].add(a)
    color = -np.ones(n, np.int32)
    for v in range(n):
        used_c = set()
        for w in neigh[v]:
            for w2 in neigh[w]:
                c = color[w2]
                if c >= 0: used_c.add(c)
        c = 0
        while c in used_c: c += 1
        color[v] = c
    ncol = int(color.max()) + 1
    rows, cols, vals = [], [], []
    m = None
    for c in range(ncol):
        ids = np.nonzero(color == c)[0]
        P = np.zeros((n, 3)); P[ids, 0] = 1.0; P[ids, 1] = ids // 256 + 1; P[ids, 2] = ids % 256 + 1
        (R,) = evaluate(P); m = len(R)
        nz = np.nonzero(R[:, 0] > 1e-6)[0]
        w = R[nz, 0]; a = np.rint(R[nz, 1] / w) - 1; b = np.rint(R[nz, 2] / w) - 1
        rows.append(nz); cols.append((a * 256 + b).astype(np.int64)); vals.append(w)
    S = sp.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(m, n))
    rs = np.asarray(S.sum(1)).ravel(); S = sp.diags(1.0 / rs) @ S          # rows are affine combinations
    return S.tocsr(), ncol


def render_topology(lv, luv, ls, lt):
    key = np.stack([lv.astype(np.int64), np.round(luv[:, 0] * 65536).astype(np.int64), np.round(luv[:, 1] * 65536).astype(np.int64)], 1)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    pid = uniq[:, 0].astype(np.uint32); ruv = np.stack([uniq[:, 1] / 65536.0, uniq[:, 2] / 65536.0], 1).astype(np.float32)
    quad = lt == 4; tri = lt == 3; assert (quad | tri).all()
    q0 = ls[quad]; t0 = ls[tri]
    tris = np.concatenate([np.stack([inv[q0], inv[q0 + 1], inv[q0 + 2]], 1), np.stack([inv[q0], inv[q0 + 2], inv[q0 + 3]], 1),
                           np.stack([inv[t0], inv[t0 + 1], inv[t0 + 2]], 1)]).astype(np.uint32)
    return pid, ruv, tris


def subdivide(used, f2, ft, level, name, stencils=False):
    """Subdivide a part `level` times, one level at a time (canonical ordering = chain of single-level subdivisions).
    Returns the cage (L0) and refined topology; with stencils=True also the per-level stencil matrices."""
    reset()
    ob = mesh_from_arrays(name, V0[used], f2, UV, ft)
    ev = _make_eval(ob)
    base0, lv, luv, ls, lt = ev(V0[used], topo=True)
    pid0, uv0, tris0 = render_topology(lv, luv, ls, lt)
    out = {'L0': {'base': base0, 'pid': pid0, 'uv': uv0, 'tris': tris0}, 'S': [], 'n_orig': len(used)}
    cur_ob, cur_pts = ob, base0
    for L in range(1, level + 1):
        _add_subsurf(cur_ob, 1)
        ev = _make_eval(cur_ob)
        pts, lv, luv, ls, lt = ev(cur_pts, topo=True)
        if stencils:
            S, ncol = probe_stencil(cur_ob, ev, len(cur_pts))
            err = np.abs(S @ cur_pts - pts).max()
            print(f'  {name} L{L}: stencil {S.shape} nnz {S.nnz} colours {ncol} max err {err*1e6:.3f} um')
            out['S'].append(S)
        pid, ruv, tris = render_topology(lv, luv, ls, lt)
        out[f'L{L}'] = {'base': pts, 'pid': pid, 'uv': ruv, 'tris': tris}
        if L < level:                              # bake this level into a new cage object for the next round
            dg = bpy.context.evaluated_depsgraph_get(); dg.update()
            me2 = bpy.data.meshes.new_from_object(cur_ob.evaluated_get(dg))
            nob = bpy.data.objects.new(f'{name}_L{L}', me2); bpy.context.scene.collection.objects.link(nob)
            cur_ob, cur_pts = nob, pts
    out['level'] = level
    top = out[f'L{level}']
    print(f'{name}: L{level} points {len(top["base"])} render verts {len(top["pid"])} tris {len(top["tris"])}')
    return out


def vertex_normals(points, pid, tris):
    p = points[pid]; n = np.cross(p[tris[:, 1]] - p[tris[:, 0]], p[tris[:, 2]] - p[tris[:, 0]])
    acc = np.zeros_like(points)
    for c in range(3): np.add.at(acc, pid[tris[:, c]], n)
    acc /= np.maximum(np.linalg.norm(acc, axis=1, keepdims=True), 1e-20)
    return acc[pid].astype(np.float32)


# --------------------------------------------------------------------------------------------- skeleton
JOINTS = {            # name: (parent, position in head space)
    'root': (None, (0.0, -0.200, -0.020)),
    'neck': ('root', (0.0, -0.115, -0.028)),
    'head': ('neck', (0.0, -0.004, -0.012)),
}
sclL = V0[21451:22221]; sclR = V0[23021:23791]
def sphere_fit(P):
    A = np.c_[2 * P, np.ones(len(P))]; b = (P ** 2).sum(1); s = np.linalg.lstsq(A, b, rcond=None)[0]; c = s[:3]; return c, float(np.sqrt(s[3] + c @ c))
cL, rL = sphere_fit(sclL); cR, rR = sphere_fit(sclR)
JOINTS['eyeL'] = ('head', tuple(cL)); JOINTS['eyeR'] = ('head', tuple(cR))
jnames = list(JOINTS.keys())


def skin_weights(P):
    """Smooth neck weights. returns joints (N,4) uint16, weights (N,4) float32."""
    y, z = P[:, 1], P[:, 2]
    centre = -0.0625 - 0.40625 * z
    sm = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
    w_head = sm(centre - 0.035, centre + 0.035, y)
    w_root = 1 - sm(-0.19, -0.125, y)
    w_neck = np.clip(1 - w_head - w_root, 0, 1)
    W = np.stack([w_root, w_neck, w_head, np.zeros_like(y)], 1); W /= W.sum(1, keepdims=True)
    J = np.tile(np.array([0, 1, 2, 0], np.uint16), (len(P), 1))
    return J, W.astype(np.float32)


# --------------------------------------------------------------------------------------------- build parts
glb = GLB()
joint_nodes = {}
for nm in jnames:
    par, pos = JOINTS[nm]
    local = np.array(pos) - (np.array(JOINTS[par][1]) if par else 0)
    joint_nodes[nm] = glb.node(nm, translation=local)
for nm in jnames:
    par = JOINTS[nm][0]
    if par: glb.j['nodes'][joint_nodes[par]].setdefault('children', []).append(joint_nodes[nm])
ibm = []
for nm in jnames:
    m = np.eye(4, dtype=np.float32); m[:3, 3] = -np.array(JOINTS[nm][1]); ibm.append(m.T.reshape(-1))   # column-major
skin_id = glb.skin('headRig', [joint_nodes[n] for n in jnames], np.array(ibm))

parts = {
    'skin': (['M_Face', 'M_BackHead'], SUBDIV),
    'mouth': (['M_GumsTongue', 'M_Teeth'], 1),
    'lacrimal': (['M_LacrimalFluid'], SUBDIV),
    'eyeOcclusion': (['M_EyeOcclusion'], min(SUBDIV, 1)),
    'eyeBlend': (['M_EyeBlend'], min(SUBDIV, 1)),
    'lashStrips': (['M_EyeLashes'], 0),
}
mesh_nodes = []; meta = {}
cache = {}
import scipy.sparse as sp
for pname, (mlist, lvl) in parts.items():
    used, f2, ft = submesh(mlist)
    is_skin = pname == 'skin'
    r = subdivide(used, f2, ft, lvl, pname, stencils=True)
    cage = r['L0']                                         # the GLB always stores the cage + cage-level morph targets
    P = cage['base'][cage['pid']]
    nrm = vertex_normals(cage['base'], cage['pid'], cage['tris'])
    J, W = skin_weights(P)
    if not is_skin: J[:] = (2, 0, 0, 0); W[:] = (1, 0, 0, 0)    # everything inside the head follows the head joint rigidly
    deltas = {nm: EXm[k][used] for k, nm in enumerate(exp_names) if np.abs(EXm[k][used]).max() > 2e-6}
    morphs = {k: v[cage['pid']].astype(np.float32) for k, v in deltas.items()}
    mat = glb.material(pname)
    mi = glb.mesh(pname, P, cage['tris'], normals=nrm, uvs=np.stack([cage['uv'][:, 0], 1.0 - cage['uv'][:, 1]], 1), material=mat, morphs=morphs,
                  joints=J, weights=W, custom={'_PID': cage['pid'].astype(np.float32)})
    mesh_nodes.append(glb.node(pname, mesh=mi, skin=skin_id))
    top = r[f'L{lvl}']
    meta[pname] = {'cagePoints': int(len(cage['base'])), 'cageVerts': int(len(P)), 'morphs': len(morphs), 'subdiv': lvl,
                   'points': int(len(top['base'])), 'verts': int(len(top['pid'])), 'tris': int(len(top['tris']))}
    cache[pname] = r
    # ---- subdivision tables for the runtime (cage -> refined) -------------------------------------------------
    blob = bytearray(); toc = {}
    def put(key, arr):
        arr = np.ascontiguousarray(arr)
        while len(blob) % 4: blob.append(0)
        toc[key] = {'offset': len(blob), 'count': int(arr.size), 'dtype': str(arr.dtype)}; blob.extend(arr.tobytes())
    for li, S in enumerate(r['S']):
        S = S.tocsr(); put(f'S{li+1}_indptr', S.indptr.astype(np.uint32)); put(f'S{li+1}_indices', S.indices.astype(np.uint32)); put(f'S{li+1}_data', S.data.astype(np.float32))
        toc[f'S{li+1}_shape'] = [int(S.shape[0]), int(S.shape[1])]
    for L in range(0, lvl + 1):
        t = r[f'L{L}']; put(f'L{L}_pid', t['pid'].astype(np.uint32)); put(f'L{L}_uv', t['uv'].astype(np.float32)); put(f'L{L}_tris', t['tris'].astype(np.uint32))
        toc[f'L{L}_points'] = int(len(t['base']))
    open(f'assets/character/head_{pname}_subdiv.bin', 'wb').write(bytes(blob))
    json.dump({'levels': lvl, 'toc': toc}, open(f'assets/character/head_{pname}_subdiv.json', 'w'))
    sv = {'orig': used, 'level': lvl}
    for L in range(0, lvl + 1):
        t = r[f'L{L}']; sv[f'L{L}_base'] = t['base'].astype(np.float32); sv[f'L{L}_pid'] = t['pid']; sv[f'L{L}_uv'] = t['uv']; sv[f'L{L}_tris'] = t['tris']
    np.savez_compressed(f'out/cache/head_{pname}.npz', **sv, **{'d_' + k: v.astype(np.float32) for k, v in deltas.items()})
    for li, S in enumerate(r['S']): sp.save_npz(f'out/cache/head_{pname}_S{li+1}.npz', S)

rig_root = glb.node('HeadRig', children=[joint_nodes['root']] + mesh_nodes, root=True)

# landmarks -> render-vertex ids of the skin mesh (original vertices stay first after subdivision)
skin = cache['skin']['L0']
first_rv = {}
for rv, p in enumerate(skin['pid']):
    if p not in first_rv: first_rv[int(p)] = rv
extras = {
    'units': 'metres', 'space': 'ICT head space: Y up, +Z forward, +X character left',
    'license': 'Geometry derived from ICT-FaceKit (c) 2020 USC Institute for Creative Technologies, MIT License',
    'identity': {'seed': 18, 'coeffs': [float(c) for c in coeffs]},
    'landmarks68_pid': [int(i) for i in LANDMARKS68],
    'landmarks68_rv': [int(first_rv[i]) for i in LANDMARKS68],
    'eyeL': {'center': [float(x) for x in cL], 'radius': rL}, 'eyeR': {'center': [float(x) for x in cR], 'radius': rR},
    'joints': {k: list(map(float, v[1])) for k, v in JOINTS.items()},
    'meshes': meta, 'expressions': exp_names,
}
size = glb.save(OUT, extras=extras)
json.dump(extras, open('assets/character/head_meta.json', 'w'), indent=1)
print(f'wrote {OUT} {size/1e6:.1f} MB in {time.time()-t00:.1f}s')
