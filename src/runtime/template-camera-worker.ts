import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { loadPyodide } from 'pyodide';
import type { StudioProject, Vector3 } from '../shared/project';
import { shotRanges, type ShotKey } from '../shared/cinematography';
import { aimed } from '../shared/camera-geometry';
import { vector } from './scene-coordinates';
import { cameraBindings, cameraGeometry } from './template-camera-geometry';
import type { CameraPlan } from './template-camera-input';

export type PlanJob = { scene: StudioProject; path: string; plans: CameraPlan[]; aspect: number };
export type PlanResult = { shotId: string; keys: ShotKey[]; receipt: { shotId: string; source: string;
  match: Record<string, unknown>; fallback: unknown[]; report: Record<string, unknown> } };
interface Pose { position: Vector3; target: Vector3; lens_mm: number; shift_x: number; shift_y: number }

async function compile(job: PlanJob) {
  const python = await loadPyodide({indexURL:dirname(require.resolve('pyodide/package.json'))});
  const source = join(__dirname,'../skills/studio-camera-motion/blender/references/blender-camera-template-v4');
  for (const file of ['assets/rules.json','scripts/camera_templates.py','scripts/camera_runtime/__init__.py',
    'scripts/camera_runtime/camera_contract.py','scripts/camera_runtime/camera_checks.py']) {
    python.FS.mkdirTree('/camera/'+dirname(file));
    python.FS.writeFile('/camera/'+file,await readFile(join(source,file)));
  }
  python.runPython("import sys; sys.path.insert(0,'/camera/scripts')");
  python.runPython(await readFile(join(__dirname,'template-camera.py'),'utf8'));
  const sequence = job.scene.cinematography!;
  const ranges = shotRanges(sequence.shots);
  const dynamic = sequence.objects?.some(t => !t.hidden && (t.keys.length || t.segments?.length || t.clips?.length));
  const still = dynamic ? undefined : await cameraGeometry(job.scene,job.path,0);
  const result: PlanResult[] = [];
  for (const { shotId, fps, parts, controls, allowed_camera_box, ...spec } of job.plans) {
    const range = ranges.find(r => r.shot.id === shotId)!;
    const count = Math.max(2,Math.ceil(range.shot.durationMs*fps/1000));
    const ids = [...new Set([spec.subject,...spec.required ?? [],...spec.exclude ?? []])];
    const shot = {...spec,id:shotId,start:0,end:count-1};
    python.globals.set('shot_json',JSON.stringify(shot));
    const sampled: number[] = JSON.parse(python.runPython("json.dumps(sample_frames(normalize_shots([json.loads(shot_json)])[0]))"));
    const visibility = new Map<number,ReturnType<typeof cameraBindings>>();
    const bounds = [];
    for (let f=0; f<(still ? 1 : count); f++) {
      const geometry = still ?? await cameraGeometry(job.scene,job.path,range.start+f*1000/fps);
      const binding = cameraBindings(geometry,parts,ids);
      bounds.push(binding.bounds);
      if (still || sampled.includes(f)) visibility.set(f,binding);
    }
    const rayVisible = (f: number, key: string, x: number, y: number, z: number) =>
      visibility.get(still ? 0 : f)!.visible(key,[x,y,z]);
    const encoded = JSON.stringify({shot,controls,allowed:allowed_camera_box ?? null,aspect:job.aspect,bounds});
    const compileShot = python.globals.get('compile_shot');
    let output: {poses: Pose[]; receipt: PlanResult['receipt']};
    try { output = JSON.parse(compileShot(encoded,rayVisible)); }
    finally { compileShot.destroy(); }
    const keys = output.poses.map((p,i): ShotKey => {
      const position = vector(p.position,'load'), target = vector(p.target,'load');
      const view = aimed({target,distance:1,pitch:0,yaw:0},position,target);
      view.fov = 360/Math.PI*Math.atan(18/(job.aspect*p.lens_mm));
      view.up = Math.hypot(position[0]-target[0],position[2]-target[2]) < 1e-10 ? [0,0,position[1]>=target[1] ? -1 : 1] : [0,1,0];
      view.projectionOffset = [2*p.shift_x,2*p.shift_y*job.aspect];
      return {at: Math.min(1,i*1000/(fps*range.shot.durationMs)), view};
    });
    if (keys.at(-1)!.at < 1) keys.push({at:1,view:keys.at(-1)!.view});
    result.push({shotId,keys,receipt:output.receipt});
  }
  return result;
}

if (parentPort) compile(workerData).then(result => parentPort!.postMessage(result)).catch(error => {
  throw error;
});
