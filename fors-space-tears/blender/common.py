"""Shared helpers for the Blender (bpy module) asset-build scripts."""
import bpy, numpy as np, math, os
from mathutils import Vector, Matrix

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def mesh_from_arrays(name, verts, faces, uvs=None, face_uv=None, smooth=True, collection=None):
    """verts (N,3) float; faces (F,4) int with -1 padding for triangles."""
    me = bpy.data.meshes.new(name)
    fl = [[int(i) for i in f if i >= 0] for f in faces]
    me.from_pydata([tuple(map(float, v)) for v in verts], [], fl)
    me.update()
    if uvs is not None and face_uv is not None:
        uvl = me.uv_layers.new(name='UVMap')
        flat = [int(t) for ft in face_uv for t in ft if t >= 0]
        data = np.asarray(uvs, np.float32)[flat]
        uvl.data.foreach_set('uv', data.reshape(-1))
    if smooth:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob

def look_at(ob, target):
    d = Vector(target) - ob.location
    ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()

def add_camera(loc, target, lens=85, name='Cam'):
    cam = bpy.data.cameras.new(name); cam.lens = lens; cam.sensor_width = 36
    ob = bpy.data.objects.new(name, cam); bpy.context.scene.collection.objects.link(ob)
    ob.location = loc; look_at(ob, target); bpy.context.scene.camera = ob
    return ob

def add_area(loc, target, size, power, color=(1, 1, 1), name='Area'):
    l = bpy.data.lights.new(name, 'AREA'); l.size = size; l.energy = power; l.color = color
    ob = bpy.data.objects.new(name, l); bpy.context.scene.collection.objects.link(ob)
    ob.location = loc; look_at(ob, target)
    return ob

def setup_cycles(w, h, samples=48, transparent=False):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x = w; sc.render.resolution_y = h; sc.render.resolution_percentage = 100
    sc.render.film_transparent = transparent
    sc.view_settings.view_transform = 'Standard'
    sc.render.threads_mode = 'AUTO'
    return sc

def world_color(color=(0.05, 0.05, 0.06), strength=1.0):
    w = bpy.data.worlds.new('W'); bpy.context.scene.world = w; w.use_nodes = True
    bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = (*color, 1); bg.inputs[1].default_value = strength

def clay_material(name='clay', color=(0.72, 0.52, 0.42), sss=0.0, rough=0.45):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    if sss > 0:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Radius'].default_value = (1.0, 0.35, 0.2)
        b.inputs['Subsurface Scale'].default_value = 0.4
    return m

def render_to(path):
    bpy.context.scene.render.filepath = path
    bpy.context.scene.render.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True)
