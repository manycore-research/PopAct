"""Run one scouting batch in Blender, then dispatch a prepared job using the chosen ID."""
import argparse
import json
import os
import time
from pathlib import Path


def save(path, value):
    temporary = path.with_suffix('.partial')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    os.replace(temporary, path)


def scout(folder, candidates, frames, inspect_frame):
    """inspect_frame(candidate, frame) returns JSON-compatible geometry observations."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=False)
    items = list(candidates)
    ids = [c['id'] for c in items]
    frames = list(dict.fromkeys(frames))
    if not ids or len(ids) != len(set(ids)) or not frames:
        raise ValueError('Expected unique candidates and at least one frame')
    started = time.time()
    rows = []
    for candidate in items:
        views = [dict(frame=frame, observations=inspect_frame(candidate, frame)) for frame in frames]
        rows.append(dict(candidate=candidate, views=views))
    save(folder/'batch.json', dict(start=started, end=time.time(), candidates=rows))


def dispatch(folder, worker, recipe, candidate_id, reason):
    """One producer per worker. Execute only trusted, prewritten local recipes."""
    folder, worker, recipe = (Path(p).resolve() for p in (folder, worker, recipe))
    batch = json.loads((folder/'batch.json').read_text(encoding='utf-8'))
    selection = next((r['candidate'] for r in batch['candidates'] if r['candidate']['id']==candidate_id), None)
    if selection is None or not reason.strip():
        raise ValueError('Expected a candidate from this batch and a reason')
    if not (worker/'ready.json').is_file() or (worker/'stop').exists() or not recipe.is_file():
        raise ValueError('Prepared recipe and live worker are required')
    decision = folder/'decision.json'
    selected_at = time.time()
    with decision.open('x', encoding='utf-8') as f:
        json.dump(dict(selected_at=selected_at,candidate=selection,reason=reason,
                       decision_seconds=selected_at-batch['end']),f,ensure_ascii=False)
    # Keep the worker namespace, and set the chosen shot before running the existing job.
    job = worker/'production.pending'
    source = f'import json\nfrom pathlib import Path\nselected_shot_params=json.loads(Path({str(decision)!r}).read_text(encoding="utf-8"))["candidate"]\n'
    source += f'exec(compile(Path({str(recipe)!r}).read_text(encoding="utf-8-sig"),{str(recipe)!r},"exec"),globals())\n'
    job.write_text(source, encoding='utf-8')
    os.replace(job,worker/'production.ready.py')
    submitted_at=time.time()
    save(folder/'dispatch.json',dict(batch_seconds=batch['end']-batch['start'],selected_at=selected_at,
         submitted_at=submitted_at,selection_to_submit_seconds=submitted_at-selected_at))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('folder','worker','recipe','candidate_id','reason'):
        parser.add_argument(name)
    dispatch(**vars(parser.parse_args()))
