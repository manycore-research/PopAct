"""Make a reusable irregular rock mesh of the requested local dimensions in Blender."""
import math
import random

import bmesh
import bpy
from mathutils import Vector, noise


def make_clast(name, dimensions, material, seed, subdivisions=4):
    """Return a mesh with a base-center anchor. Dimensions use scene units."""
    if len(dimensions)!=3 or any(not math.isfinite(d) or d<=0 for d in dimensions):
        raise ValueError("Expected three positive finite dimensions")
    if not 1 <= subdivisions <= 6:
        raise ValueError("Icosphere subdivisions must be 1..6")
    rng=random.Random(seed)
    offset=Vector([rng.uniform(-50,50) for _ in range(3)])
    def normal():
        return Vector([rng.gauss(0,1) for _ in range(3)]).normalized()
    planes=[(normal(),rng.uniform(.69,1.03)) for _ in range(rng.randint(7,13))]
    cracks=[(normal(),rng.uniform(-.6,.6),rng.uniform(.016,.033),rng.uniform(.02,.082)) for _ in range(5)]
    bm=bmesh.new()
    try:
        bmesh.ops.create_icosphere(bm,subdivisions=subdivisions,radius=1)
        shear=rng.uniform(-.25,.25)
        for v in bm.verts:
            n=v.co.normalized()
            radius=1+sum(amp*noise.noise(n*freq+offset) for freq,amp in [(1.8,.19),(4.7,.085),(13,.034),(36,.013)])
            rough=.022*noise.noise(7*n+offset)
            for direction,distance in planes:
                alignment=direction.dot(n)
                if alignment>.45:
                    radius=min(radius,(distance+rough)/alignment)
            for direction,pos,width,depth in cracks:
                gap=n.dot(direction)-pos+.04*noise.noise(5*n+offset)
                gate=max(0,min(1,.5+noise.noise(1.8*n+offset+direction*7)))
                radius-=depth*gate*math.exp(-(gap/width)**2)
            p=n*radius
            v.co=(p.x+shear*p.z,p.y+.12*p.x*p.z,p.z+.11*p.x)
        lo=Vector([min(v.co[i] for v in bm.verts) for i in range(3)])
        hi=Vector([max(v.co[i] for v in bm.verts) for i in range(3)])
        anchor=Vector(((lo.x+hi.x)/2,(lo.y+hi.y)/2,lo.z))
        for v in bm.verts:
            p=v.co-anchor
            v.co=[p[i]*dimensions[i]/(hi[i]-lo[i]) for i in range(3)]
        bm.normal_update()
        mesh=bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
    finally:
        bm.free()
    mesh.materials.append(material)
    for polygon in mesh.polygons:
        polygon.use_smooth=True
    return mesh
