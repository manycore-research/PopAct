"""Run scene-specific edits and save a working or packed Blender checkpoint."""
import argparse
from pathlib import Path
import runpy
import sys

import bpy


def save_checkpoint(mode, destination, edit=None):
    destination = destination.resolve()
    if destination.suffix.lower() != ".blend":
        raise ValueError("Expected a .blend destination")
    if destination.exists():
        raise FileExistsError(destination)
    if edit:
        runpy.run_path(str(edit.resolve()), run_name="__main__")
    if mode == "pack":
        if bpy.data.libraries:
            bpy.ops.file.pack_libraries()
        bpy.ops.file.pack_all()
        missing = [image.name for image in bpy.data.images
                   if image.users and image.source in ("FILE", "TILED") and not image.packed_file]
        missing.extend(lib.name for lib in bpy.data.libraries if not lib.packed_file)
        if missing:
            raise ValueError("Unpacked resources: " + ", ".join(missing))
    destination.parent.mkdir(parents=True, exist_ok=True)
    result = bpy.ops.wm.save_as_mainfile(filepath=str(destination), relative_remap=True)
    if "FINISHED" not in result:
        raise RuntimeError("Checkpoint save failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("work", "pack"))
    parser.add_argument("destination", type=Path)
    parser.add_argument("--edit", type=Path)
    save_checkpoint(**vars(parser.parse_args(sys.argv[sys.argv.index("--") + 1:])))
