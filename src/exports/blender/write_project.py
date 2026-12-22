"""Assemble an PopAct snapshot in a private background Blender process."""

import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector


def linear(value):
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def light_rotation(back, roll):
    z = Vector(back).normalized()
    up = Vector((0, -1, 0)) if z.x == 0 and z.y == 0 else Vector((0, 0, 1))
    x = up.cross(z).normalized()
    y = z.cross(x)
    return Matrix((x, y, z)).transposed().to_quaternion() @ Quaternion((0, 0, 1), math.radians(roll))


def new_object(collection, name, data):
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.rotation_mode = 'QUATERNION'
    return obj


def lighting(scene, studio):
    world = bpy.data.worlds.new("Environment")
    scene.world = world
    world.use_nodes = True
    tree = world.node_tree
    ambient = tree.nodes.get("Background")
    ambient_color = (0.52, 0.50, 0.46) if studio else (0.55, 0.55, 0.55)
    ambient.inputs["Color"].default_value = (*(linear(v) for v in ambient_color), 1)
    if studio:
        backdrop = tree.nodes.new('ShaderNodeBackground')
        backdrop.inputs['Color'].default_value = (*(linear(v) for v in (0.88, 0.86, 0.82)), 1)
        mix = tree.nodes.new('ShaderNodeMixShader')
        tree.links.new(tree.nodes.new('ShaderNodeLightPath').outputs['Is Camera Ray'], mix.inputs[0])
        tree.links.new(ambient.outputs[0], mix.inputs[1])
        tree.links.new(backdrop.outputs[0], mix.inputs[2])
        tree.links.new(mix.outputs[0], tree.nodes.get('World Output').inputs['Surface'])
    name = 'Window light' if studio else 'Daylight'
    sun = new_object(scene.collection, name, bpy.data.lights.new(name, 'SUN'))
    sun.location = (4, -2, 6) if studio else (3, -4, 6)
    sun.rotation_quaternion = light_rotation(sun.location, 0)
    sun.data.color = tuple(linear(v) for v in ((1, 0.93, 0.83) if studio else (1, 0.956, 0.875)))
    sun.data.energy = 1.0 if studio else 1.3


def create_light(scene, spec):
    source = spec['source']
    # Match PopAct's preview fixtures for RenderCloud-specific emitters.
    kind = source['type']
    lamp_type = {'disk': 'AREA', 'ies': 'SPOT', 'mesh': 'POINT'}.get(kind, kind.upper())
    lamp = bpy.data.lights.new(spec['name'], lamp_type)
    if kind in ('ies', 'mesh'):
        lamp['studio_rendercloud_source'] = json.dumps(source)
    lamp.color = tuple(linear(int(spec['color'][i:i + 2], 16) / 255) for i in (1, 3, 5))
    # The preview uses inverse-square local emitters; Blender local energy is
    # radiant power, whereas sun energy is irradiance.
    power = spec['intensity'] * 2 ** spec['exposure']
    lamp.energy = power if lamp.type == 'SUN' else power * 4 * math.pi
    if kind == 'disk':
        lamp.shape = 'DISK'
        lamp.size = 2 * source['radius']
    elif lamp.type == 'AREA':
        lamp.shape = 'RECTANGLE'
        lamp.size = source['width']
        lamp.size_y = source['height']
    elif lamp.type == 'POINT':
        lamp.shadow_soft_size = source.get('radius', 0)
    elif lamp.type == 'SPOT':
        lamp.spot_size = math.radians(source.get('angle', 90))
        lamp.spot_blend = source.get('blend', 1 / 3)
        lamp.shadow_soft_size = 0
    elif lamp.type == 'SUN':
        lamp.angle = math.radians(source['angle'])
    if lamp.type != 'SUN' and hasattr(lamp, 'use_custom_distance'):
        lamp.use_custom_distance = True
        lamp.cutoff_distance = spec['range']
    obj = new_object(scene.collection, spec['name'], lamp)
    if spec.get('id'):
        obj['studio_light_id'] = spec['id']
    return obj


def channel(owner, path, values, index=-1):
    # Keep both edges of a hold. Preserve stepped discontinuities on hard cuts.
    keys = []
    last_frame = None
    for frame, value, cut in values:
        if keys and keys[-1][1] == value:
            last_frame = frame
            continue
        if keys and last_frame > keys[-1][0]:
            keys.append([last_frame, keys[-1][1], False])
        if keys:
            keys[-1][2] = cut
        keys.append([frame, value, False])
        last_frame = frame
    if len(keys) <= 1:
        return
    owner.keyframe_insert(data_path=path, index=index, frame=keys[0][0])
    anim = owner.animation_data
    action = anim.action
    if hasattr(action, 'layers') and len(action.layers):
        bag = action.layers[0].strips[0].channelbag(anim.action_slot)
        curves = bag.fcurves
    else:
        curves = action.fcurves
    curve = curves.find(path, index=max(0, index))
    points = curve.keyframe_points
    points.add(len(keys) - 1)
    points.foreach_set('co', [number for frame, value, _ in keys for number in (frame, value)])
    for point, key in zip(points, keys):
        point.interpolation = 'CONSTANT' if key[2] else 'LINEAR'
    curve.update()


def write_track(obj, spec, rows, canvas_aspect):
    if not rows:
        return
    previous = None
    for row in rows:
        v = row['values']
        if 'back' in v:
            rotation = light_rotation(v['back'], spec['roll'])
        else:
            rotation = Quaternion(v['rotationQuaternion'])
        if previous is not None:
            rotation.make_compatible(previous)
        v['rotationQuaternion'] = tuple(rotation)
        previous = rotation
        if spec['kind'] == 'camera':
            # For a letterboxed shot its vertical field covers only this fraction
            # of the canvas. Keep the authored focal length (including for DOF).
            v['aspect'] = float(v['aspect'])
            height = min(1.0, canvas_aspect / v['aspect'])
            v['sensor_height'] = 24.0 / height
            v['shift'] *= height
            v['shiftX'] = v.get('shiftX', 0.) * height

    def assign(owner, path, key):
        initial = rows[0]['values'][key]
        if path.startswith('["'):
            owner[path[2:-2]] = initial
        else:
            group, _, attr = path.rpartition('.')
            setattr(owner.path_resolve(group) if group else owner, attr, initial)
        if isinstance(initial, (list, tuple)):
            for i in range(len(initial)):
                channel(owner, path, ((r['frame'], r['values'][key][i], r.get('cut', False)) for r in rows), i)
        else:
            channel(owner, path, ((r['frame'], r['values'][key], r.get('cut', False)) for r in rows))

    obj.rotation_mode = 'QUATERNION'
    assign(obj, 'location', 'location')
    assign(obj, 'rotation_quaternion', 'rotationQuaternion')
    if spec['kind'] == 'camera':
        for path, key in [('lens', 'lens'), ('sensor_height', 'sensor_height'), ('shift_x', 'shiftX'), ('shift_y', 'shift'), ('clip_start', 'near'),
                          ('clip_end', 'far'), ('dof.use_dof', 'dof'), ('dof.aperture_fstop', 'aperture'),
                          ('dof.focus_distance', 'focus'), ('["studio_aspect"]', 'aspect')]:
            assign(obj.data, path, key)


def shot_matte(scene, aspect):
    """Fit the active shot inside the render canvas, including after moving a camera marker."""
    if hasattr(scene, 'compositing_node_group'):
        tree = bpy.data.node_groups.new('PopAct shot framing', 'CompositorNodeTree')
        scene.compositing_node_group = tree
        tree.interface.new_socket(name='Image', in_out='OUTPUT', socket_type='NodeSocketColor')
        output = tree.nodes.new('NodeGroupOutput')
    else:
        scene.use_nodes = True
        tree = scene.node_tree
        tree.nodes.clear()
        output = tree.nodes.new('CompositorNodeComposite')
    layers = tree.nodes.new('CompositorNodeRLayers')
    layers.location = (-640, 280)
    image = layers.outputs['Image']
    crop = tree.nodes.new('CompositorNodeCrop')
    tree.links.new(image, crop.inputs['Image'])

    def drive(owner, prop, expression):
        driver = owner.driver_add(prop).driver
        var = driver.variables.new()
        var.name = 'shot'
        var.type = 'SINGLE_PROP'
        target = var.targets[0]
        target.id_type = 'SCENE'
        target.id = scene
        target.data_path = 'camera.data["studio_aspect"]'
        target.use_fallback_value = True
        target.fallback_value = aspect
        driver.expression = expression

    width = f'min(1.0,shot/{aspect!r})'
    height = f'min(1.0,{aspect!r}/max(shot,0.0001))'
    if crop.inputs.get('Alpha Crop') is not None:
        crop.inputs['Alpha Crop'].default_value = True
        # Use the compositor's actual image domain, including viewport size and
        # render percentage, to convert normalized bounds to pixel sockets.
        bounds = [('X', 'X', f'(1-{width})/2'), ('Y', 'Y', f'(1-{height})/2'),
                  ('Width', 'X', width), ('Height', 'Y', height)]
        for i, (prop, axis, expr) in enumerate(bounds):
            pixel = tree.nodes.new('CompositorNodeRelativeToPixel')
            pixel.location = (-430, -220 * i)
            pixel.reference_dimension = axis
            tree.links.new(image, pixel.inputs['Image'])
            drive(next(s for s in pixel.inputs if s.identifier == 'Float Value'), 'default_value', expr)
            rounded = tree.nodes.new('ShaderNodeMath' if bpy.app.version >= (5, 0, 0) else 'CompositorNodeMath')
            rounded.location = (-200, -220 * i)
            rounded.operation = 'ROUND'
            tree.links.new(next(s for s in pixel.outputs if s.identifier == 'Float Value'), rounded.inputs[0])
            tree.links.new(rounded.outputs[0], crop.inputs[prop])
    else:
        crop.relative = True
        crop.use_crop_size = False
        # Blender 4.x stores Y1 at the top and Y2 at the bottom.
        for prop, expr in [('rel_min_x', f'(1-{width})/2'), ('rel_max_x', f'(1+{width})/2'),
                           ('rel_min_y', f'(1+{height})/2'), ('rel_max_y', f'(1-{height})/2')]:
            drive(crop, prop, expr)
    over = tree.nodes.new('CompositorNodeAlphaOver')
    over.location = (240, 0)
    output.location = (470, 0)
    background, foreground = [s for s in over.inputs if s.type == 'RGBA']
    background.default_value = (0, 0, 0, 1)
    tree.links.new(crop.outputs['Image'], foreground)
    tree.links.new(over.outputs['Image'], output.inputs['Image'])


def assemble(directory, output):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    result = bpy.ops.import_scene.gltf(filepath=str(directory / 'scene.glb'), import_pack_images=True)
    if 'FINISHED' not in result:
        raise RuntimeError('Could not import scene geometry')
    scene = bpy.context.scene
    roots = {obj['objectId']: obj for obj in scene.objects if 'objectId' in obj and obj.parent is None}
    parts = {(owner, obj['studio_part_key']): obj for owner, root in roots.items()
             for obj in root.children_recursive if 'studio_part_key' in obj}
    cameras = {}
    cuts = []
    obj, spec, rows = None, None, []
    with (directory / 'timeline.jsonl').open(encoding='utf-8') as stream:
        header = json.loads(next(stream))
        scene.name = header['name']
        scene.unit_settings.system = 'METRIC'
        scene.render.fps = header['fps']
        scene.frame_end = header['end']
        aspect = header['aspect']
        scene.render.resolution_x = round(1080 * max(1, aspect))
        scene.render.resolution_y = round(1080 * max(1, 1 / aspect))
        scene.render.resolution_percentage = 100
        canvas_aspect = scene.render.resolution_x / scene.render.resolution_y
        mixed_aspects = False
        skipped = set(header.get('skippedObjectTracks', []))
        lighting(scene, header['studio'])
        for line in stream:
            record = json.loads(line)
            if 'kind' not in record:
                if obj is not None:
                    rows.append(record)
                    if spec['kind'] == 'camera':
                        shot_width = scene.render.resolution_y * record['values']['aspect']
                        mixed_aspects |= abs(scene.render.resolution_x - shot_width) > 2
                continue
            if obj is not None:
                write_track(obj, spec, rows, canvas_aspect)
            rows, obj, spec = [], None, record
            kind = spec['kind']
            if kind == 'cut':
                cuts.append(spec)
            elif kind == 'camera':
                data = bpy.data.cameras.new(spec['name'])
                data.sensor_fit = 'VERTICAL'
                data.sensor_height = 24
                obj = new_object(scene.collection, spec['name'], data)
                obj['studio_camera_id'] = spec['id']
                cameras[spec['id']] = obj
            elif kind == 'light':
                obj = create_light(scene, spec)
                obj.hide_render = obj.hide_viewport = not header['studio']
            elif kind == 'object':
                obj = roots.get(spec['id'])
                if obj is None:
                    skipped.add(spec['id'])
            elif kind == 'part':
                obj = parts.get((spec['id'], spec['part']))
                if obj is None:
                    raise RuntimeError('Missing animated model part: ' + spec['id'] + '/' + spec['part'])
        if obj is not None:
            write_track(obj, spec, rows, canvas_aspect)
    if skipped:
        scene['studio_skipped_object_tracks'] = json.dumps(sorted(skipped), ensure_ascii=False)
    scene.camera = cameras.get(header.get('active'))
    for cut in cuts:
        marker = scene.timeline_markers.new(cut['name'], frame=cut['frame'])
        marker.camera = cameras[cut['camera']]
    scene.frame_set(1)
    if mixed_aspects and scene.camera:
        shot_matte(scene, canvas_aspect)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != 'VIEW_3D':
                continue
            viewport = area.spaces.active
            if scene.camera:
                viewport.region_3d.view_perspective = 'CAMERA'
            if screen == bpy.context.screen:
                viewport.shading.type = 'MATERIAL'
                if header['studio']:
                    viewport.shading.use_scene_lights = True
                    viewport.shading.use_scene_world = True
                if mixed_aspects:
                    viewport.shading.use_compositor = 'CAMERA'
    bpy.ops.file.pack_all()
    result = bpy.ops.wm.save_as_mainfile(filepath=str(output), check_existing=False)
    if 'FINISHED' not in result:
        raise RuntimeError('Could not save Blender project')


arguments = sys.argv[sys.argv.index('--') + 1:]
assemble(Path(arguments[0]), Path(arguments[1]))
