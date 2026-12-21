"""Parse the ICT-FaceKit OBJ blendshape set once and cache it as a compact .npz.

ICT-FaceKit (c) 2020 USC Institute for Creative Technologies — MIT License.
Source: https://github.com/ICT-VGL/ICT-FaceKit
"""
import sys, os, glob, json, numpy as np

SRC = sys.argv[1] if len(sys.argv) > 1 else '/tmp/claude-0/s/045388257436/scratchpad/src/ICT-FaceKit/FaceXModel'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'out/cache/ict.npz'

def read_verts(path):
    with open(path, 'rb') as f:
        data = f.read()
    lines = [l[2:] for l in data.split(b'\n') if l.startswith(b'v ')]
    return np.array([l.split()[:3] for l in lines], dtype=np.float64)

def read_topology(path):
    uvs, faces, face_uv, mats, cur = [], [], [], [], None
    names = []
    with open(path, 'r') as f:
        for l in f:
            if l.startswith('vt '):
                p = l.split(); uvs.append((float(p[1]), float(p[2])))
            elif l.startswith('usemtl '):
                cur = l.split()[1]
                if cur not in names: names.append(cur)
            elif l.startswith('f '):
                vs, ts = [], []
                for tok in l.split()[1:]:
                    a = tok.split('/'); vs.append(int(a[0]) - 1); ts.append(int(a[1]) - 1 if len(a) > 1 and a[1] else -1)
                faces.append(vs); face_uv.append(ts); mats.append(names.index(cur))
    return np.array(uvs, np.float32), faces, face_uv, np.array(mats, np.int32), names

neutral = read_verts(os.path.join(SRC, 'generic_neutral_mesh.obj'))
uvs, faces, face_uv, mats, mat_names = read_topology(os.path.join(SRC, 'generic_neutral_mesh.obj'))
nv = [len(f) for f in faces]
print('verts', neutral.shape, 'faces', len(faces), 'quads', nv.count(4), 'tris', nv.count(3), 'others', len(nv) - nv.count(4) - nv.count(3), 'mats', mat_names)
# pad faces to 4 (tri -> last = -1)
F = np.full((len(faces), 4), -1, np.int32); FT = np.full((len(faces), 4), -1, np.int32)
for i, (f, t) in enumerate(zip(faces, face_uv)):
    F[i, :len(f)] = f[:4]; FT[i, :len(t)] = t[:4]
ids = sorted(glob.glob(os.path.join(SRC, 'identity*.obj')))
exps = sorted(p for p in glob.glob(os.path.join(SRC, '*.obj')) if 'identity' not in os.path.basename(p) and 'generic_neutral' not in p)
ID = np.stack([read_verts(p) - neutral for p in ids]).astype(np.float32)
EX = np.stack([read_verts(p) - neutral for p in exps]).astype(np.float32)
exp_names = [os.path.basename(p)[:-4] for p in exps]
print('identities', ID.shape, 'expressions', EX.shape)
print('bbox', neutral.min(0), neutral.max(0))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
np.savez_compressed(OUT, neutral=neutral.astype(np.float32), uvs=uvs, faces=F, face_uv=FT, mats=mats, mat_names=np.array(mat_names),
                    identity=ID, expression=EX, exp_names=np.array(exp_names))
print('saved', OUT, os.path.getsize(OUT) / 1e6, 'MB')
