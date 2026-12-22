"""Reference-sized meshes; X is width, Y depth, Z height, dimensions in scene units."""
import math
import bmesh
import bpy


def solid(name, vertices, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def arch_wall(name, width, height, depth, span, spring, rise, segments=40):
    """Extrude an elliptical opening through a solid wall; origin at base centre."""
    if not (0 < span < width and 0 < spring < spring + rise < height and depth > 0 and segments >= 3):
        raise ValueError("Opening must fit inside the wall with positive jambs and crown thickness")
    w, a = width / 2, span / 2
    outline = [(-w, 0), (-a, 0)]
    for i in range(segments + 1):
        t = math.pi * (1 - i / segments)
        outline.append((a * math.cos(t), spring + rise * math.sin(t)))
    outline += [(a, 0), (w, 0), (w, height), (-w, height)]
    n = len(outline)
    verts = [(x, y, z) for y in (-depth / 2, depth / 2) for x, z in outline]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2*n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, j + n, i + n))
    return solid(name, verts, faces)


def turned_body(name, profile, segments=64):
    """Build a closed body from ordered (height, radius) rings, e.g. shoulder/neck/lip."""
    if len(profile) < 2 or segments < 3 or any(r <= 0 for z, r in profile):
        raise ValueError("Supply at least two positive-radius rings and three segments")
    if any(z2 < z1 or (z2, r2) == (z1, r1) for (z1,r1),(z2,r2) in zip(profile,profile[1:])) or profile[-1][0] <= profile[0][0]:
        raise ValueError("Order distinct profile points from bottom to top")
    vertices = [(r * math.cos(math.tau*i/segments), r * math.sin(math.tau*i/segments), z)
                for z, r in profile for i in range(segments)]
    faces = [tuple(reversed(range(segments)))]
    for row in range(len(profile)-1):
        start = row * segments
        for i in range(segments):
            a, b = start + i, start + (i+1) % segments
            faces.append((a,b,b+segments,a+segments))
    faces.append(tuple(range(len(vertices)-segments,len(vertices))))
    return solid(name, vertices, faces)
