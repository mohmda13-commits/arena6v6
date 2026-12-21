"""Minimal, dependency-free GLB (glTF 2.0 binary) writer with morph targets, skins and custom attributes.

We write the file ourselves (instead of Blender's exporter) to keep full control over vertex order, which the
runtime relies on for CPU blend-shape evaluation, follicle binding of hair strands and normal welding.
"""
import json, struct, numpy as np

_CT = {np.dtype('float32'): 5126, np.dtype('uint32'): 5125, np.dtype('uint16'): 5123, np.dtype('uint8'): 5121, np.dtype('int16'): 5122}
_TYPE = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4'}


class GLB:
    def __init__(self):
        self.j = {'asset': {'version': '2.0', 'generator': 'fors-space-tears glb_writer'}, 'scene': 0, 'scenes': [{'nodes': []}],
                  'nodes': [], 'meshes': [], 'accessors': [], 'bufferViews': [], 'buffers': [{}], 'materials': [], 'skins': []}
        self.bin = bytearray()

    # ---- low level -------------------------------------------------------------------------------------------
    def _view(self, data: bytes, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        off = len(self.bin); self.bin += data
        bv = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target: bv['target'] = target
        self.j['bufferViews'].append(bv); return len(self.j['bufferViews']) - 1

    def accessor(self, arr, target=None, minmax=False, normalized=False):
        arr = np.ascontiguousarray(arr)
        n = 1 if arr.ndim == 1 else arr.shape[1]
        acc = {'bufferView': self._view(arr.tobytes(), target), 'componentType': _CT[arr.dtype], 'count': int(arr.shape[0]), 'type': _TYPE[n]}
        if normalized: acc['normalized'] = True
        if minmax:
            a2 = arr.reshape(arr.shape[0], -1)
            acc['min'] = [float(x) for x in a2.min(0)]; acc['max'] = [float(x) for x in a2.max(0)]
        self.j['accessors'].append(acc); return len(self.j['accessors']) - 1

    def sparse_accessor(self, dense, eps=2e-5):
        """VEC3 float accessor stored sparsely (only rows whose length > eps)."""
        dense = np.ascontiguousarray(dense, np.float32)
        nz = np.nonzero((np.abs(dense) > eps).any(1))[0].astype(np.uint32)
        if len(nz) == 0: nz = np.array([0], np.uint32)
        vals = dense[nz]
        acc = {'componentType': 5126, 'count': int(dense.shape[0]), 'type': 'VEC3',
               'min': [float(x) for x in dense.min(0)], 'max': [float(x) for x in dense.max(0)],
               'sparse': {'count': int(len(nz)), 'indices': {'bufferView': self._view(nz.tobytes()), 'componentType': 5125},
                          'values': {'bufferView': self._view(vals.tobytes())}}}
        self.j['accessors'].append(acc); return len(self.j['accessors']) - 1

    # ---- high level ------------------------------------------------------------------------------------------
    def material(self, name, base_color=(0.8, 0.8, 0.8, 1.0), metallic=0.0, roughness=0.5, extras=None):
        m = {'name': name, 'pbrMetallicRoughness': {'baseColorFactor': list(base_color), 'metallicFactor': metallic, 'roughnessFactor': roughness}}
        if extras: m['extras'] = extras
        self.j['materials'].append(m); return len(self.j['materials']) - 1

    def mesh(self, name, positions, indices, normals=None, uvs=None, material=None, morphs=None, joints=None, weights=None, custom=None, extras=None):
        """morphs: dict name -> (N,3) position deltas. custom: dict '_NAME' -> array."""
        attrs = {'POSITION': self.accessor(positions.astype(np.float32), 34962, minmax=True)}
        if normals is not None: attrs['NORMAL'] = self.accessor(normals.astype(np.float32), 34962)
        if uvs is not None: attrs['TEXCOORD_0'] = self.accessor(uvs.astype(np.float32), 34962)
        if joints is not None:
            attrs['JOINTS_0'] = self.accessor(joints.astype(np.uint16), 34962); attrs['WEIGHTS_0'] = self.accessor(weights.astype(np.float32), 34962)
        for k, v in (custom or {}).items(): attrs[k] = self.accessor(v, 34962)
        idx = np.ascontiguousarray(indices, np.uint32).reshape(-1)
        prim = {'attributes': attrs, 'indices': self.accessor(idx, 34963), 'mode': 4}
        if material is not None: prim['material'] = material
        m = {'name': name, 'primitives': [prim]}
        if morphs:
            names = list(morphs.keys())
            prim['targets'] = [{'POSITION': self.sparse_accessor(morphs[n])} for n in names]
            m['weights'] = [0.0] * len(names); m['extras'] = {'targetNames': names}
        if extras: m.setdefault('extras', {}).update(extras)
        self.j['meshes'].append(m); return len(self.j['meshes']) - 1

    def node(self, name, mesh=None, skin=None, translation=None, rotation=None, scale=None, children=None, extras=None, root=False):
        n = {'name': name}
        if mesh is not None: n['mesh'] = mesh
        if skin is not None: n['skin'] = skin
        if translation is not None: n['translation'] = [float(x) for x in translation]
        if rotation is not None: n['rotation'] = [float(x) for x in rotation]
        if scale is not None: n['scale'] = [float(x) for x in scale]
        if children: n['children'] = list(children)
        if extras: n['extras'] = extras
        self.j['nodes'].append(n); i = len(self.j['nodes']) - 1
        if root: self.j['scenes'][0]['nodes'].append(i)
        return i

    def skin(self, name, joint_nodes, inverse_bind):
        ibm = np.ascontiguousarray(inverse_bind, np.float32).reshape(-1, 16)   # column-major mat4 per joint
        self.j['skins'].append({'name': name, 'joints': list(joint_nodes), 'inverseBindMatrices': self.accessor(ibm), 'skeleton': joint_nodes[0]})
        return len(self.j['skins']) - 1

    def save(self, path, extras=None):
        if extras: self.j['extras'] = extras
        for k in ('materials', 'skins'):
            if not self.j[k]: del self.j[k]
        while len(self.bin) % 4: self.bin.append(0)
        self.j['buffers'][0]['byteLength'] = len(self.bin)
        js = json.dumps(self.j, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
        while len(js) % 4: js += b' '
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, total))
            f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
            f.write(struct.pack('<II', len(self.bin), 0x004E4942)); f.write(bytes(self.bin))
        return total
