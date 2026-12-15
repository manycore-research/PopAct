"""Use inside one worker job after choosing a shot. Stages share one Blender process."""
import json
import time
from pathlib import Path


def run_selected(scene, animate, camera, check, output, log):
    def execute(stage, callback):
        def stamp(event):
            with Path(log).open('a', encoding='utf-8') as f:
                f.write(json.dumps(dict(stage=stage,event=event,time=time.time()))+'\n')
        stamp('start')
        try:
            return callback()
        finally:
            stamp('end')
    execute('motion', animate)
    execute('camera', camera)
    # check returns a report from the evaluated, applied animation.
    report = execute('geometry_check', check)
    if report.get('passed') is not True:
        raise ValueError('Shot failed geometry check: '+str(report))
    execute('save_project', lambda: output(scene))
    return report
