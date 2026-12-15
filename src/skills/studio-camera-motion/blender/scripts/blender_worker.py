"""Persistent local Blender execution. Only run trusted local jobs from a private directory."""
import bpy
import json
import os
from pathlib import Path
import sys
import time
import traceback

work = Path(sys.argv[sys.argv.index('--') + 1]).resolve()
work.mkdir(exist_ok=True, parents=True)
if any(work.iterdir()):
    raise RuntimeError('Use a new private job directory')
scope = dict(bpy=bpy, __name__='__scene_job__')
sys.path.insert(0, str(Path(__file__).resolve().parent))


def publish(name, record):
    path = work / name
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(record, ensure_ascii=False), encoding='utf-8')
    os.replace(temp, path)


from scene_inventory import collect
from motion_handoff import read as read_motion_handoff

started = time.time()
inventory = collect(bpy.context.scene, bpy.context.evaluated_depsgraph_get())
handoff = read_motion_handoff(bpy.context.scene)
if handoff is not None:
    inventory["motion_handoff"] = handoff
publish('scene_inventory.json', inventory)
scope['scene_inventory'] = inventory
publish('ready.json', dict(pid=os.getpid(), scene=bpy.data.filepath,
                           started=started, inventory_ready=time.time()))
while not (work / 'stop').exists():
    jobs = sorted(work.glob('*.ready.py'))
    if not jobs:
        time.sleep(0.1)
        continue
    job = jobs[0]
    stem = job.name[:-len('.ready.py')]
    running = work / (stem + '.running.py')
    job.rename(running)
    start = time.time()
    try:
        scope['__file__'] = str(running)
        exec(compile(running.read_text(encoding='utf-8-sig'), str(running), 'exec'), scope)
        result = dict(ok=True)
    except Exception:
        result = dict(ok=False, error=traceback.format_exc())
    running.rename(work / (stem + '.executed.py'))
    publish(stem + '.result.json', dict(start=start, end=time.time(), **result))
