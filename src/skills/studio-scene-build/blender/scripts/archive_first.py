"""Publish the first complete, packed Blender project and its three renders once."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
from datetime import datetime, timezone
from PIL import Image

FILES = ('scene.blend', 'main.png', 'left.png', 'right.png')

def publish(source, archive):
    archive.parent.mkdir(parents=True, exist_ok=True)
    if archive.exists():
        raise FileExistsError(f'First draft already archived: {archive}')
    staging = Path(tempfile.mkdtemp(prefix='.draft-', dir=archive.parent))
    try:
        inventory = {}
        for name in FILES:
            before = (source / name).stat()
            target = staging / name
            shutil.copyfile(source / name, target)
            after = (source / name).stat()
            if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                raise ValueError(f'Source changed during capture: {name}')
            if name.endswith('.png'):
                with Image.open(target) as im:
                    if im.format != 'PNG':
                        raise ValueError(name)
                    im.load()
                    dimensions = im.size
                if name == 'main.png':
                    main_size = dimensions
                elif dimensions != main_size:
                    raise ValueError('Render dimensions differ')
            elif not target.stat().st_size:
                raise ValueError('Empty Blender project')
            inventory[name] = hashlib.sha256(target.read_bytes()).hexdigest()
        manifest = {'archived_utc': datetime.now(timezone.utc).isoformat(), 'sha256': inventory}
        (staging / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
        staging.rename(archive)
    finally:
        if staging.exists():
            shutil.rmtree(staging)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('archive', type=Path)
    args = parser.parse_args()
    publish(args.source, args.archive)
