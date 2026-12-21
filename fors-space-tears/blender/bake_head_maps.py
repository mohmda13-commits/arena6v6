"""Bake UV-space geometry maps of the L2 skin (position, normal, AO, thinness) used by the procedural skin textures.
Face tile (u in 0..1) -> 4096^2, back-head tile (u in 1..2) -> 2048^2. Output: out/cache/skinmap_T{0,1}_{pos,nrm,ao,thin}.npy
(row 0 = v 0)."""
import sys, os, json, numpy as np, bpy, bmesh
sys.path.insert(0, os.path.dirname(__file__))
from common import reset, mesh_from_arrays

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
z = np.load(f'{ROOT}/out/cache/head_skin.npz')
P = z['L2_base'].astype(np.float64); pid = z['L2_pid']; uv = z['L2_uv'].astype(np.float64); tris = z['L2_tris']
meta = json.load(open(f'{ROOT}/assets/character/head_meta.json'))
reset()
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = int(os.environ.get('AO_SAMPLES', 64)); sc.cycles.use_denoising = False
sc.render.threads_mode = 'FIXED'; sc.render.threads = int(os.environ.get('THREADS', 3))
sc.render.bake.margin = 24; sc.render.bake.margin_type = 'EXTEND'; sc.render.bake.use_clear = True
if sc.world is None: sc.world = bpy.data.worlds.new('W')
sc.world.light_settings.distance = 0.035

tile = (uv[tris].mean(1)[:, 0] >= 1.0).astype(int)
objs = []
for t in (0, 1):
    f = tris[tile == t]
    used = np.unique(pid[f]); remap = -np.ones(len(P), int); remap[used] = np.arange(len(used))
    faces = np.concatenate([remap[pid[f]], -np.ones((len(f), 1), int)], 1)
    uvt = uv.copy(); uvt[:, 0] -= t
    face_uv = np.concatenate([f, -np.ones((len(f), 1), int)], 1)
    ob = mesh_from_arrays(f'skinT{t}', P[used], faces, uvt, face_uv); objs.append(ob)
# eyeballs so the lids/sockets get occluded like in the film
for e in ('eyeL', 'eyeR'):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=meta[e]['radius'], location=meta[e]['center'], segments=48, ring_count=24)

def emit_mat(kind):
    m = bpy.data.materials.new(kind); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); em = nt.nodes.new('ShaderNodeEmission'); geo = nt.nodes.new('ShaderNodeNewGeometry')
    mul = nt.nodes.new('ShaderNodeVectorMath'); mul.operation = 'MULTIPLY_ADD'
    if kind == 'pos': mul.inputs[1].default_value = (2, 2, 2); mul.inputs[2].default_value = (0.5, 0.5, 0.5); src = geo.outputs['Position']
    else: mul.inputs[1].default_value = (0.5, 0.5, 0.5); mul.inputs[2].default_value = (0.5, 0.5, 0.5); src = geo.outputs['Normal']
    nt.links.new(src, mul.inputs[0]); nt.links.new(mul.outputs[0], em.inputs['Color']); nt.links.new(em.outputs[0], out.inputs['Surface'])
    tex = nt.nodes.new('ShaderNodeTexImage'); nt.nodes.active = tex
    return m, tex
def plain_mat():
    m = bpy.data.materials.new('plain'); m.use_nodes = True; tex = m.node_tree.nodes.new('ShaderNodeTexImage'); m.node_tree.nodes.active = tex
    return m, tex

def bake(ob, mat, tex, res, btype, name):
    img = bpy.data.images.new(name, res, res, alpha=False, float_buffer=True, is_data=True)
    tex.image = img; ob.data.materials.clear(); ob.data.materials.append(mat)
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type=btype)
    a = np.empty(res * res * 4, np.float32); img.pixels.foreach_get(a); a = a.reshape(res, res, 4)[:, :, :3].copy()
    bpy.data.images.remove(img); return a

RES = {0: int(os.environ.get('RES0', 4096)), 1: int(os.environ.get('RES1', 2048))}
for t, ob in enumerate(objs):
    m, tex = emit_mat('pos'); a = bake(ob, m, tex, RES[t], 'EMIT', 'pos'); np.save(f'{ROOT}/out/cache/skinmap_T{t}_pos.npy', (a - 0.5) / 2.0)
    m, tex = emit_mat('nrm'); a = bake(ob, m, tex, RES[t], 'EMIT', 'nrm'); np.save(f'{ROOT}/out/cache/skinmap_T{t}_nrm.npy', a * 2.0 - 1.0)
    m, tex = plain_mat(); a = bake(ob, m, tex, RES[t], 'AO', 'ao'); np.save(f'{ROOT}/out/cache/skinmap_T{t}_ao.npy', a[:, :, 0].astype(np.float16))
    print('tile', t, 'pos/nrm/ao done', flush=True)
# thinness: AO from the inside (flipped normals), short range
sc.world.light_settings.distance = 0.012
for ob in objs:
    bm = bmesh.new(); bm.from_mesh(ob.data); bmesh.ops.reverse_faces(bm, faces=bm.faces[:]); bm.to_mesh(ob.data); bm.free(); ob.data.update()
for o in list(bpy.data.objects):
    if o not in objs: bpy.data.objects.remove(o)
for t, ob in enumerate(objs):
    m, tex = plain_mat(); a = bake(ob, m, tex, RES[t], 'AO', 'thin'); np.save(f'{ROOT}/out/cache/skinmap_T{t}_thin.npy', (1.0 - a[:, :, 0]).astype(np.float16))
    print('tile', t, 'thin done', flush=True)
