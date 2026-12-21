"""Render a contact sheet of ICT identity PCA modes (+/- k sigma) to understand what each one does."""
import sys, os, numpy as np, bpy
sys.path.insert(0, os.path.dirname(__file__))
from common import *
from PIL import Image, ImageDraw

d = np.load('out/cache/ict.npz', allow_pickle=True)
N, F, ID = d['neutral'].astype(np.float64), d['faces'], d['identity'].astype(np.float64)
mats = d['mats']; names = list(d['mat_names'])
keep_mats = [names.index(n) for n in ('M_Face', 'M_BackHead', 'M_ScleraLeft', 'M_IrisLeft', 'M_ScleraRight', 'M_IrisRight')]
fsel = np.isin(mats, keep_mats)
modes = [int(a) for a in sys.argv[sys.argv.index('--') + 1].split(',')] if '--' in sys.argv else list(range(8))
K = float(sys.argv[sys.argv.index('--') + 2]) if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 2 else 2.5
out = sys.argv[sys.argv.index('--') + 3] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 3 else 'out/pdfimg/identity_sheet.png'

reset(); sc = setup_cycles(300, 380, samples=24); world_color((0.03, 0.03, 0.035))
clay = clay_material(sss=0.0)
eye = clay_material('eye', (0.9, 0.9, 0.9), rough=0.2)
ob = mesh_from_arrays('head', N * 0.01, F[fsel])
ob.data.materials.append(clay)
ob.rotation_euler = (math.radians(90), 0, 0)   # ICT is Y-up -> Blender Z-up
sub = ob.modifiers.new('sub', 'SUBSURF'); sub.levels = 1; sub.render_levels = 1
add_area((0.5, -0.9, 0.45), (0, 0, 0.02), 0.6, 55); add_area((-0.7, -0.5, 0.1), (0, 0, 0), 0.8, 14, (0.7, 0.8, 1.0)); add_area((0, 0.6, 0.5), (0, 0, 0.05), 0.5, 30)
cams = {'front': ((0, -1.15, 0.02), (0, 0, 0.0)), 'q': ((0.72, -0.9, 0.05), (0, 0, 0.0)), 'side': ((1.15, 0, 0.02), (0, 0, 0.0))}
cam = add_camera((0, -1.15, 0.02), (0, 0, 0), lens=110)

def shot(coeffs, tag):
    v = N + np.tensordot(coeffs, ID, axes=1)
    ob.data.vertices.foreach_set('co', (v * 0.01).astype(np.float32).reshape(-1)); ob.data.update()
    ims = []
    for cn, (loc, tgt) in cams.items():
        cam.location = loc; look_at(cam, tgt)
        p = f'/tmp/claude-0/s/045388257436/scratchpad/idprev_{tag}_{cn}.png'; render_to(p); ims.append(Image.open(p).convert('RGB'))
    w, h = ims[0].size; row = Image.new('RGB', (w * len(ims), h)); [row.paste(im, (i * w, 0)) for i, im in enumerate(ims)]
    ImageDraw.Draw(row).text((6, 4), tag, fill=(255, 255, 0))
    return row

rows = [shot(np.zeros(100), 'neutral')]
for m in modes:
    for s in (-K, K):
        c = np.zeros(100); c[m] = s; rows.append(shot(c, f'id{m:02d} {s:+.1f}'))
w, h = rows[0].size
cols = 2; nrow = (len(rows) + cols - 1) // cols
sheet = Image.new('RGB', (w * cols, h * nrow))
for i, r in enumerate(rows): sheet.paste(r, ((i % cols) * w, (i // cols) * h))
sheet.save(out); print('saved', out, sheet.size)
