"""Repeat a static Blender mesh along regular axes or at explicit world transforms."""
import math


def array_axis(prototype, count, step, name="Repeat"):
    """Count includes the prototype. Step is in unscaled object-local coordinates."""
    if prototype.type != "MESH" or not isinstance(count, int) or count < 1:
        raise ValueError("Expected a mesh and positive integer count")
    step = tuple(step)
    if len(step) != 3 or not all(math.isfinite(value) for value in step):
        raise ValueError("Expected a finite 3D local offset")
    if count == 1:
        return None
    if not any(step):
        raise ValueError("Repeated geometry needs a nonzero offset")
    modifier = prototype.modifiers.new(name=name, type="ARRAY")
    modifier.fit_type = "FIXED_COUNT"
    modifier.count = count
    modifier.use_relative_offset = False
    modifier.use_constant_offset = True
    modifier.constant_offset_displace = step
    modifier.use_merge_vertices = False
    return modifier


def linked_instances(prototype, collection, placements):
    """Add individually editable copies; placements are (instance name, world matrix)."""
    if prototype.type != "MESH" or prototype.constraints or prototype.animation_data:
        raise ValueError("Expected an unconstrained static mesh prototype")
    copies = []
    for name, world_matrix in placements:
        obj = prototype.copy()
        obj.name = name
        obj.parent = None
        collection.objects.link(obj)
        obj.matrix_world = world_matrix
        copies.append(obj)
    return copies
