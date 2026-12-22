import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { CameraPlan } from './template-camera-input';
import type { PlanJob, PlanResult } from './template-camera-worker';
import type { StudioProject } from '../shared/project';

export async function planCameraShots(scene: StudioProject, plans: CameraPlan[], path: string, aspect: number) {
  const sequence = scene.cinematography;
  const ids = new Set(plans.map(plan => plan.shotId));
  if (!sequence || ids.size !== plans.length || sequence.shots.filter(s => ids.has(s.id)).length !== ids.size)
    throw new Error('Camera plans require distinct shot IDs in the submitted timeline.');
  for (const shot of sequence.shots.filter(s => ids.has(s.id))) {
    const camera = sequence.cameras.find(c => c.id === shot.cameraId);
    if (shot.motion !== 'keyframes' || shot.transition || shot.gapFill || shot.framingTemplate ||
        shot.follow || shot.lookAt || shot.gaze || shot.parameterKeys?.length || shot.framingKeys?.length ||
        camera?.follow || camera?.lookAt || camera?.gaze)
      throw new Error('Use an independent keyframe shot for template planning: '+shot.id);
  }
  const result = await new Promise<PlanResult[]>((resolve,reject) => {
    const worker = new Worker(join(__dirname,'template-camera-worker.js'),{
      workerData: {scene,plans,path,aspect} satisfies PlanJob
    });
    worker.once('message', (value: PlanResult[]) => { resolve(value); void worker.terminate(); });
    worker.once('error',reject);
    worker.once('exit',code => reject(new Error('Camera planner exited before replying ('+code+').')));
  });
  const byId = new Map(result.map(item => [item.shotId,item]));
  const shots = sequence.shots.map(shot => {
    const item = byId.get(shot.id);
    if (!item) return shot;
    return { ...shot, keys:item.keys, view:item.keys[0].view, aspect, bakedAspect:aspect,
      cameraInterpolation:'blender' as const, pathMode:undefined, easePositionEnds:undefined };
  });
  return { sequence:{...sequence,shots}, receipts:result.map(item => item.receipt) };
}
