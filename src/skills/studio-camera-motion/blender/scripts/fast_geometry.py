"""Broad phase for evaluated Blender geometry. Construct after setting the sample frame."""
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def bounds(points):
    coords = np.asarray(points, dtype=float)
    return coords.min(axis=0), coords.max(axis=0)


class Shape:
    """Snapshots with lazy surfaces are valid until the next dependency graph update."""

    def __init__(self, name, box, load_tree):
        self.name = name
        self.box = box
        self._load_tree = load_tree
        self._tree = None

    def tree(self):
        if self._tree is None:
            self._tree = self._load_tree()
        return self._tree

    @classmethod
    def evaluated(cls, obj, world_matrix=None, static_deps=None):
        # Supply the evaluated instance matrix for instanced geometry.
        matrix = (world_matrix if world_matrix is not None else obj.matrix_world).copy()
        corners = list(obj.bound_box)
        if all(tuple(v) == (-1, -1, -1) for v in corners):
            raise ValueError(f'Missing evaluated bounds: {obj.name}')
        box = bounds([matrix @ Vector(v) for v in corners])

        original = obj.original if static_deps is not None else None

        def load():
            evaluated = original.evaluated_get(static_deps()) if original is not None else obj
            mesh = evaluated.to_mesh()
            try:
                return BVHTree.FromPolygons([matrix @ v.co for v in mesh.vertices],
                                            [tuple(p.vertices) for p in mesh.polygons])
            finally:
                evaluated.to_mesh_clear()

        return cls(obj.name, box, load)

    @classmethod
    def surface(cls, name, vertices, faces):
        pts = [Vector(p) for p in vertices]
        return cls(name, bounds(pts), lambda: BVHTree.FromPolygons(pts, faces))


class Index:
    """Vectorized inclusive AABB filter. A surviving box is only a candidate."""

    def __init__(self, shapes):
        self.shapes = list(shapes)
        self.lo = np.array([s.box[0] for s in self.shapes]).reshape(-1, 3)
        self.hi = np.array([s.box[1] for s in self.shapes]).reshape(-1, 3)

    def candidates(self, box, margin=0.0):
        if margin < 0:
            raise ValueError('negative margin')
        mask = np.all((self.lo <= box[1] + margin) & (self.hi >= box[0] - margin), axis=1)
        return [self.shapes[i] for i in np.flatnonzero(mask)]

    def crossings(self, shape):
        return [other.name for other in self.candidates(shape.box)
                if shape.tree().overlap(other.tree())]


def in_camera_frame(scene, camera, deps, world_points):
    """Exact clip-space test for given world points, perspective/orthographic full frame."""
    if camera.data.type not in {'PERSP', 'ORTHO'} or scene.render.use_border:
        raise ValueError('Use actual camera-model/border test for this camera')
    r = scene.render
    projection = camera.calc_matrix_camera(deps, x=r.resolution_x, y=r.resolution_y,
                                           scale_x=r.pixel_aspect_x, scale_y=r.pixel_aspect_y)
    matrix = np.asarray(projection @ camera.matrix_world.normalized().inverted())
    pts = np.asarray(world_points, dtype=float)
    projected = pts @ matrix[:, :3].T + matrix[:, 3]
    w = projected[:, 3]
    return (w > 0) & np.all(np.abs(projected[:, :3]) <= w[:, None], axis=1)
