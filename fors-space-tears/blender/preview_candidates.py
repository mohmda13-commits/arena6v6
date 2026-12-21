"""Render random identity candidates (front + 3/4 + profile) with readable clay lighting."""
import sys, os, json, numpy as np, bpy
sys.path.insert(0, os.path.dirname(__file__))
from common import *
from PIL import Image, ImageDraw
args = sys.argv[sys.argv.index('--') + 1:]
spec = json.loads(args[0])          # list of {"tag":..., "seed":.., "sigma":.., "coeffs":{idx:val}}
out = args[1]
d = np.load('out/cache/ict.npz', allow_pickle=True)
N, F, ID = d['neutral'].astype(np.float64), d['faces'], d['identity'].astype(np.float64)
mats = d['mats']; names = list(d['mat_names'])
fsel = np.isin(mats, [names.index(n) for n in ('M_Face', 'M_BackHead', 'M_ScleraLeft', 'M_IrisLeft', 'M_ScleraRight', 'M_IrisRight')])
reset(); sc = setup_cycles(360, 440, samples=32); world_color((0.02, 0.02, 0.025))
sc.view_settings.view_transform = 'Filmic' if 'Filmic' in [i.identifier for i in bpy.types.ColorManagedViewSettings.bl_rna.properties['view_transform'].enum_items] else 'AgX'
ob = mesh_from_arrays('head', N * 0.01, F[fsel]); ob.data.materials.append(clay_material(color=(0.55, 0.42, 0.36), rough=0.55))
ob.rotation_euler = (math.radians(90), 0, 0)
sub = ob.modifiers.new('sub', 'SUBSURF'); sub.levels = 1; sub.render_levels = 1
add_area((0.55, -0.8, 0.55), (0, 0, 0.02), 0.5, 22); add_area((-0.8, -0.5, 0.0), (0, 0, 0), 1.0, 3.0, (0.7, 0.8, 1.0)); add_area((-0.3, 0.7, 0.5), (0, 0, 0.05), 0.4, 10)
cams = {'front': (0, -1.15, 0.02), 'q': (0.72, -0.9, 0.05), 'side': (1.15, 0, 0.02)}
cam = add_camera((0, -1.15, 0.02), (0, 0, 0), lens=110)
rows = []
for s in spec:
    c = np.zeros(100)
    if 'seed' in s:
        rng = np.random.default_rng(s['seed']); c = rng.normal(0, s.get('sigma', 1.0), 100) * np.linspace(1, s.get('tail', 0.5), 100)
    for k, v in s.get('coeffs', {}).items(): c[int(k)] = v
    v = N + np.tensordot(c, ID, axes=1)
    ob.data.vertices.foreach_set('co', (v * 0.01).astype(np.float32).reshape(-1)); ob.data.update()
    ims = []
    for cn, loc in cams.items():
        cam.location = loc; look_at(cam, (0, 0, 0))
        p = f'/tmp/claude-0/s/045388257436/scratchpad/cand_{cn}.png'; render_to(p); ims.append(Image.open(p).convert('RGB'))
    w, h = ims[0].size; row = Image.new('RGB', (w * 3, h)); [row.paste(im, (i * w, 0)) for i, im in enumerate(ims)]
    ImageDraw.Draw(row).text((6, 4), s['tag'], fill=(255, 255, 0)); rows.append(row)
w, h = rows[0].size; cols = int(args[2]) if len(args) > 2 else 2; nrow = (len(rows) + cols - 1) // cols
sheet = Image.new('RGB', (w * cols, h * nrow))
for i, r in enumerate(rows): sheet.paste(r, ((i % cols) * w, (i // cols) * h))
sheet.save(out); print('saved', out, sheet.size)
