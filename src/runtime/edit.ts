import { objectHierarchyFields, objectFront, objectParentId, sceneAreas } from '../shared/object-hierarchy';
import { canvasTimeline } from '../shared/web-canvas';
import { addWebObjects, webChanges } from '../shared/web-scene';
import { cameraPlan } from './template-camera-input';
import { projectAspectPresets, type ProjectAspect } from '../shared/shot-aspect';
import { inspectorParameters } from '../shared/inspector-keys';
import { glbMaterialEdit } from '../shared/glb-material';
import { z } from 'zod';
import { fixedArray } from '../shared/fixed-array';
import { addAssetInstances, instanceScale } from '../shared/project-assets';

import { actionChannel, characterBinding, staticPose, modeledScene, modelPart, partDecalEdit, modelRole, newModel, particleField, point3, smokeEmitter } from '../shared/modeling';
import { defaultVideoFormat, defaultVideoResolution, videoFormats, videoResolutions } from '../shared/video-export';
import { motions, shotRanges } from '../shared/cinematography';
import { maxProjectNameLength, viewPresets } from '../shared/project';
import { limitTimelineName } from '../shared/timeline-names';

export const projectId = z.string().regex(/^[a-zA-Z0-9_-]+$/);
export const selectObject = z.strictObject({ projectId, objectId: z.string().min(1).nullable(), toggle: z.boolean().optional(),
  materialPart: z.string().min(1).optional(), timelineSelectionId: z.string().min(1).optional() });
export const setView = z.strictObject({ projectId, preset: z.enum(viewPresets),
  framing: z.strictObject({ target:point3, distance:z.number().positive().max(10000) }).optional() });
export const previewTimeline = z.strictObject({ projectId, revision: z.number().int().nonnegative(),
  timeMs: z.number().int().nonnegative(), layout: z.enum(['editor', 'shooting', 'dual']).default('shooting'),
  playing: z.boolean().default(false) });
export const exportViewport = z.strictObject({ projectId, revision:z.number().int().nonnegative() });
export const reportToken = z.string().regex(/^[a-f0-9]{64}$/).optional()
  .describe('On needs_confirmation, review visual and editing losses with the user before retrying with acceptReport.');
export const exportViewportStill = exportViewport.extend({
  acceptReport: reportToken,
  cameraId: z.string().min(1).optional(),
  timeMs: z.number().int().nonnegative().optional()
});
export const exportModelAsset = exportViewport.extend({ objectId: z.string().min(1) });
export const exportGlb = exportViewport.extend({
  acceptReport: reportToken,
  objectId: exportModelAsset.shape.objectId.optional(),
  includeGround: z.boolean().optional()
}).refine(input => input.objectId === undefined || input.includeGround === undefined,
  'includeGround applies only to full scene exports.');
const videoResolution = z.literal(videoResolutions);
export const exportTimeline = exportViewport.extend({
  acceptReport: reportToken,
  showExterior: z.boolean().optional(),
  format: z.string().trim().regex(/^\.?(mp4|mov)$/i)
    .transform(value => value.replace(/^\./, '').toLowerCase()).pipe(z.enum(videoFormats)).default(defaultVideoFormat(process.platform)),
  resolution: z.union([videoResolution, z.string().trim().regex(/^(480|720|1080)p?$/i)
    .transform(value => Number.parseInt(value, 10)).pipe(videoResolution)]).default(defaultVideoResolution),
  fps: z.union([z.literal(24), z.literal(30)]).default(24),
  startMs: z.number().int().nonnegative().optional(),
  endMs: z.number().int().positive().optional()
});
const vector = fixedArray(z.number(), 3);
export const createProject = z.strictObject({
  name: z.string().trim().min(1).max(maxProjectNameLength),
  template: z.literal('empty').default('empty'),
  projectAspect: z.enum(projectAspectPresets).optional()
});
const hour = z.number().min(0).max(24);
const cloudCoverage = z.number().min(0).max(1);
const islandAsset = z.strictObject({
  ...objectHierarchyFields, objectId: objectParentId.optional(),
  asset: z.literal('beach-chair'), name: z.string().trim().min(1).max(100),
  position: vector, rotation: vector, scale: instanceScale.optional()
});
export const islandScene = z.strictObject({
  hour, cloudCoverage, objects: z.array(islandAsset.extend({ objectId: z.string().min(1) }))
});
const length = z.number().positive();
const change = z.strictObject({
  areaId: objectParentId.nullable().optional(), parentId: objectParentId.nullable().optional(), frontDirection: objectFront.nullable().optional(),
  glbMaterial: glbMaterialEdit.optional(),
  characterBinding: characterBinding.nullable().optional(),
  saveStaticPose: staticPose.optional(),
  applyStaticPose: z.string().min(1).max(100).optional(),
  role: modelRole.optional(),
  objectId: z.string().min(1),
  particleField: particleField.nullable().optional(),
  smokeEmitter: smokeEmitter.nullable().optional(),
  position: vector.optional(),
  rotation: vector.optional(),
  scale: instanceScale.optional(),
  size: fixedArray(length, 3).optional(),
  appendParts: z.array(modelPart).min(1).max(128).optional().describe('Additional parts of the same selectable object, in its local coordinates. Keys must be unique across batches.'),
  replaceParts: z.array(modelPart).min(1).max(128).optional(),
  partDecal: z.strictObject({ partKey: modelPart.shape.key, decal: partDecalEdit.nullable() }).optional(),
  removeParts: z.array(modelPart.shape.key).min(1).max(128).optional()
    .describe('Existing part keys to delete. Reattach or remove their children in the same change.'),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional()
}).refine(item => item.areaId !== undefined || item.parentId !== undefined || item.frontDirection !== undefined || item.glbMaterial || item.characterBinding !== undefined || item.saveStaticPose || item.applyStaticPose || item.particleField !== undefined || item.smokeEmitter !== undefined || item.role || item.appendParts || item.partDecal || item.replaceParts || item.removeParts || item.position || item.rotation || item.scale || item.size || item.color, 'Provide a transform or appearance change');

// Camera poses and keys store the vertical angle after aspect conversion.
const fov = z.number().gt(0).lt(180);
const horizontalFov = z.number().min(1).max(179);
export const cameraView = z.strictObject({ projectionOffset: fixedArray(z.number(), 2).optional(), target: vector, distance: z.number().positive(),
  clippingEnabled:z.boolean().optional(), rectified:z.boolean().optional(), yaw: z.number(), pitch: z.number().min(-90).max(90), fov: fov.optional(), up: vector.refine(v => Math.hypot(...v)>1e-8, 'Invalid camera up vector.').optional(),
  gazeOffset: fixedArray(z.number().min(-180).max(180), 2).optional(),
  near: length.optional(), far: length.optional() }).refine(v => v.near === undefined || v.far === undefined || v.near < v.far, 'Invalid clipping planes.');
const id = z.string().min(1).max(128);
const gaze = z.union([
  z.strictObject({ mode: z.enum(['legacy', 'free']) }),
  z.strictObject({ mode: z.enum(['world', 'local']), point: vector })
]).optional().describe('Free shots interpolate authored orientation. Set world to lock a point, or local with lookAt to track a point on an object. Legacy is for migrated shots.');
const ratio = z.number().min(0).max(1);
const shotFraming = {
  reversePath: z.boolean().optional(),
  framingTemplate: z.strictObject({ subjectAreaRatio: ratio.positive(), subjectTopOffsetRatio: ratio,
    subjectCenterXRatio: ratio, boneNames: z.array(id).max(128).optional(),
    startHfov: horizontalFov.optional(), endHfov: horizontalFov.optional() }).optional(),
  preserveComposition: z.boolean().optional().describe('Keep the tracked point at its opening screen coordinates.'),
  lensEasing: z.enum(['linear', 'smooth', 'continuous']).optional().describe('Horizontal FOV interpolation. Continuous zoom carries speed through intermediate keys. Smooth eases at every key. Defaults to linear.')
};
const aperture = z.number().min(.7).max(64);
export const sampledOptics = z.strictObject({ aperture, focusDistance: z.number().positive() });
const depthOfField = sampledOptics.extend({
  enabled: z.boolean(), focusDistance: z.number().min(.001).max(1e6), focusPoint: vector.optional()
});
const focusPull = z.strictObject({ from: vector, to: vector, start: ratio, end: ratio })
  .refine(pull => pull.start < pull.end, 'Focus pull must end after it starts.');
const cameraBindings = {gaze,follow:z.strictObject({id,origin:vector}).optional(), lookAt:id.optional(), lookAtPart:id.optional()};
const lensKeys=z.array(z.strictObject({ at: z.number().min(0).max(1), clippingEnabled:z.boolean().optional(), distance: length.optional(), fov: fov.optional(), near: length.optional(), far: length.optional() })
      .refine(k => k.clippingEnabled !== undefined || k.fov !== undefined || k.distance !== undefined || k.near !== undefined || k.far !== undefined, 'Empty framing key.')).max(128);
const seam = z.strictObject({ kind: z.enum(['continuous', 'whip']), from: id, to: id });
const aspect = z.number().min(.1).max(10).describe('Camera and shot edits inherit the shooting format selected in the project toolbar.');
const authoredParameters = z.array(z.enum(inspectorParameters)).max(inspectorParameters.length).optional();
const pending = z.strictObject({ parameters:authoredParameters, time: z.number().int().nonnegative(), motion: cameraView.optional(), framing: cameraView.optional() })
  .refine(key => !!(key.motion || key.framing), 'Empty pending key.');
const actionClips = z.array(z.strictObject({
  id, actionId: id, webChannel: id.optional(), channels: z.array(actionChannel).max(128).optional(), extractMovement:z.boolean().optional(), playbackRate: z.number().positive().optional(),
  sourceWindow: z.strictObject({ start: z.number().min(0).max(1), end: z.number().min(0).max(1) })
    .refine(w => w.start < w.end, 'The source range must have positive duration.').optional()
    .describe('Normalized source interval. For a trimmed action, durationMs is the source interval duration divided by playbackRate.'),
  startMs: z.number().int().nonnegative(), durationMs: z.number().int().min(1).max(600000)
})).max(256).refine(clips => new Set(clips.map(c => c.id)).size === clips.length &&
  clips.every((c, i) => Number.isSafeInteger(c.startMs + c.durationMs) &&
    (!i || c.startMs >= clips[i-1].startMs) && !clips.slice(0, i).some(previous =>
      c.webChannel === previous.webChannel && c.startMs < previous.startMs + previous.durationMs)),
  'Action clips must be ordered and cannot overlap on one channel.');
const movementOptions = { rotationMode: z.enum(['quaternion','euler']).optional(),
  facePath: z.boolean().optional(), pathMode: z.enum(['linear', 'curve']).optional() };
const timedPose = z.strictObject({ time: z.number().int().nonnegative(), position: vector, rotation: vector,
  scale: vector.refine(values => values.every(value => value > 0), 'Scale must be positive.').optional() });
const movementSegment = z.strictObject({ id, baseDurationMs: z.number().int().positive().optional(), preset: z.enum(['straight', 's-curve', 'semicircle']).optional(), ...movementOptions, startMs: z.number().int().nonnegative(),
  durationMs: z.number().int().positive(), keys: z.array(timedPose).max(2048),
  heldPose: timedPose.omit({ time: true }).optional(),
  rotationKeys: z.array(timedPose.pick({ time: true, rotation: true })).max(2048).optional()
}).refine(s => s.keys.length > 0 || !!s.heldPose, 'An empty movement path needs a held pose.')
  .refine(s => [s.keys, s.rotationKeys ?? []].every(keys => keys.every((k,i) =>
  k.time >= s.startMs && k.time <= s.startMs + s.durationMs && (!i || k.time > keys[i-1].time))),
  'Movement keys must increase within their segment.');
const objectTrack = z.strictObject({ id, ...movementOptions, clips: actionClips.optional(), part: id.optional(),
  hidden: z.boolean().optional(), keys: z.array(timedPose).max(2048),
  pendingPositionKeys: z.array(timedPose).max(2048).optional(),
  segments: z.array(movementSegment).max(256).refine(items => new Set(items.map(s => s.id)).size === items.length &&
    items.every((s,i) => !i || s.startMs >= items[i-1].startMs + items[i-1].durationMs),
    'Movement segments must be unique, ordered and disjoint.').optional()
}).refine(track => !track.segments?.length || (!track.part && !track.keys.length), 'Store segmented motion on an empty root lane.')
  .refine(track => {
    if (!track.pendingPositionKeys?.length) return true;
    if (track.part) return false;
    const occupied: { startMs: number; durationMs: number }[] = [...(track.segments ?? []), ...(track.clips ?? [])];
    if (track.keys.length) occupied.push({ startMs: track.keys[0].time,
      durationMs: Math.max(1, track.keys.at(-1)!.time - track.keys[0].time) });
    return track.pendingPositionKeys.every((key, i, keys) => (!i || key.time > keys[i - 1].time) &&
      !occupied.some(span => key.time >= span.startMs && key.time <= span.startMs + span.durationMs));
  }, 'Standalone position keys must be ordered and lie in gaps on the root track.')
  .refine(track => !track.part || (!track.pathMode && track.facePath === undefined), 'Place the trajectory on the character root track.')
  .refine(track => !track.part || !track.clips?.length, 'Place action clips on the character root track.')
  .refine(track=>track.keys.every((k,i)=>!i || k.time>track.keys[i-1].time),'Object key times must increase.');
const timelineName = z.string().trim().min(1)
  .refine(name => name.length <= 100 || limitTimelineName(name) === name, 'Invalid timeline name length.');

const sequenceEdit = z.strictObject({
  canvas: canvasTimeline.optional(),
  objectOrder: z.array(id).refine(ids => new Set(ids).size === ids.length, 'Duplicate object row.').optional(),
  objects:z.array(objectTrack).max(512).refine(list=>new Set(list.map(t=>JSON.stringify([t.id,t.part]))).size===list.length,'Duplicate object track.').optional(),
  cameras: z.array(z.strictObject({ ...cameraBindings, depthOfField: depthOfField.optional(), id, colorSlot: z.number().int().min(0).max(7).optional(), name: timelineName, view: cameraView, aspect: aspect.optional(), pending: z.array(pending).max(256).optional(), hidden: z.boolean().optional() })).max(64),
  shots: z.array(z.strictObject({ id, name: timelineName.optional(), cameraId: id, startMs: z.number().int().nonnegative().optional(),
    openingAperture: aperture.optional(), focusPull: focusPull.optional(),
    sourceLocked:z.boolean().optional(),durationMs: z.number().int().min(1).max(600000),
    view: cameraView.optional(), rate: length.optional(), pathMode: z.enum(['linear', 'curve']).optional().describe('Station interpolation. Omit when using explicit incoming and outgoing Bezier handles on independent shots.'), path: z.enum(['straight', 's-curve', 'semicircle']).optional(),
    ...cameraBindings, ...shotFraming, easePositionEnds: z.boolean().optional(),
    cameraInterpolation: z.literal('blender').optional(), aspect: aspect.optional(), bakedAspect:aspect.optional(),groupId:id.optional(), transition: seam.optional().describe('Existing transition in a saved project.'),
    gapFill: z.strictObject({from:id, to:id, followEndpoints:z.boolean()}).optional(),
    source: z.strictObject({durationMs:z.number().int().positive().optional(),rate:length.optional(),...cameraBindings,...shotFraming,path:z.enum(['straight','s-curve','semicircle']).optional(),framingKeys:lensKeys.optional(),motion: z.enum(['hold','push']), view: cameraView.optional(), transition: seam.optional() }).optional(),
    parameterKeys:z.array(z.strictObject({parameters:authoredParameters,at:z.number().min(0).max(1),x:z.number().optional(),y:z.number().optional(),z:z.number().optional(),rx:z.number().optional(),ry:z.number().optional(),rz:z.number().optional(),yaw:z.number().optional(),pitch:z.number().min(-90).max(90).optional()})
      .refine(k=>Object.keys(k).some(f=>f!=='at' && f!=='parameters'),'Empty parameter key.')).max(2048).optional(),
    framingKeys:lensKeys.optional(),
    motion: z.enum(motions).describe('Create fixed and moving shots with keyframes. Preserve legacy motion values when resubmitting saved shots.'), keys: z.array(z.strictObject({ at: z.number().min(0).max(1), view: cameraView, incoming:vector.optional(), outgoing:vector.optional(), positionKey:z.boolean().optional(),generated:z.boolean().optional() })).max(600001)
  })).max(256)
}).superRefine(({ cameras, shots }, ctx) => {
  for (const binding of [...cameras, ...shots, ...shots.flatMap(s => s.source ? [s.source] : [])]) {
    if ((binding.gaze?.mode === 'local' && !binding.lookAt) || (binding.gaze?.mode === 'world' && binding.lookAt))
      ctx.addIssue({ code: 'custom', message: 'A local gaze requires an object; a world gaze is independent of objects.' });
  }
  const ids = new Set(cameras.map(camera => camera.id));
  if (ids.size !== cameras.length || new Set(shots.map(shot => shot.id)).size !== shots.length)
    ctx.addIssue({ code: 'custom', message: 'Camera and shot IDs must be unique within their lists.' });
  for (const [i, shot] of shots.entries()) {
    if (!ids.has(shot.cameraId)) ctx.addIssue({ code: 'custom', path: ['shots', i, 'cameraId'], message: 'Unknown camera.' });
    if (shot.parameterKeys?.some((k,j,list)=>j>0 && k.at<=list[j-1].at)) ctx.addIssue({code:'custom',message:'Parameter key times must increase.'});
    if (shot.framingKeys?.some((key, j, keys) => j > 0 && key.at <= keys[j - 1].at))
      ctx.addIssue({ code: 'custom', path: ['shots', i, 'framingKeys'], message: 'Framing key times must increase.' });
    if (shot.keys.some((key, j) => j > 0 && key.at <= shot.keys[j - 1].at))
      ctx.addIssue({ code: 'custom', path: ['shots', i, 'keys'], message: 'Keyframe times must increase.' });
  }
  const trackEnds = new Map<string, number>();
  const ranges = shotRanges(shots);
  for (const camera of cameras) {
    const times = new Set<number>();
    for (const key of camera.pending ?? []) {
      if (times.has(key.time) || ranges.some(r => r.shot.cameraId === camera.id && r.start <= key.time && key.time <= r.end))
        ctx.addIssue({code:'custom', message:'Pending keys must occupy distinct times outside clips.'});
      times.add(key.time);
    }
  }
  const clips = new Map(ranges.map(r => [r.shot.id, r]));
  for (const { shot, start, end } of ranges) {
    if (shot.transition) {
      const before = clips.get(shot.transition.from), after = clips.get(shot.transition.to);
      if (before?.end !== start || after?.start !== end || before?.shot.cameraId !== shot.cameraId
          || after?.shot.cameraId !== shot.cameraId || before.shot.transition || after.shot.transition)
        ctx.addIssue({ code: 'custom', message: 'Transitions must join two adjacent shots on the same camera.' });
    }
    if (start < (trackEnds.get(shot.cameraId) ?? 0) || !Number.isSafeInteger(end))
      ctx.addIssue({ code: 'custom', message: 'Shots on one camera track must occupy distinct, valid time intervals.' });
    trackEnds.set(shot.cameraId, end);
  }
});

// Stored transitions must already share a frame. Edit payloads inherit the project aspect before saving.
export const cinematography = sequenceEdit.superRefine(({ cameras, shots }, ctx) => {
  if (!shots.some(shot => shot.transition)) return;
  const byId = new Map(shots.map(shot => [shot.id, shot]));
  for (const shot of shots) {
    if (!shot.transition) continue;
    const fallback = cameras.find(camera => camera.id === shot.cameraId)?.aspect ?? 16 / 9;
    const aspect = shot.aspect ?? fallback;
    const endpoints = [byId.get(shot.transition.from), byId.get(shot.transition.to)];
    if (endpoints.some(endpoint => endpoint && Math.abs((endpoint.aspect ?? fallback) - aspect) > 1e-6))
      ctx.addIssue({ code: 'custom', message: 'Connected transitions require matching shot aspects.' });
  }
});
const axes = z.strictObject({
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  z: z.number().finite().optional()
}).refine(v => v.x !== undefined || v.y !== undefined || v.z !== undefined, 'Provide at least one axis.');

export const objectKeyChanges = z.array(z.strictObject({
  objectId: id,
  timeMs: z.number().int().nonnegative(),
  segmentId: id.optional(),
  position: axes.optional(),
  positionDelta: axes.optional()
}).refine(v => !!v.position !== !!v.positionDelta, 'Provide either position or positionDelta.'))
  .min(1).max(256).describe('Patch existing root position keys at exact project times in world metres (Y up). Set position or add positionDelta on named axes only. Supply segmentId on segmented tracks. Send separately from timeline replacements.');

export const updateScene = z.strictObject({
  areas: sceneAreas.optional().describe('Complete native scene area list. Assign areaId to root objects. Children inherit the root area.'),
  objectKeyChanges: objectKeyChanges.optional(),
  webChanges: webChanges.optional(),
  addWebObjects: addWebObjects.optional(),
  projectId,
  verifyMotion: z.strictObject({
    timeMs: z.number().int().nonnegative(),
    objectIds: z.array(z.string().min(1)).max(12).optional()
  }).optional().describe('Compare before/after camera and listed root pivots on 24/30 fps export grids. Supply reference time in ms.'),
  cinematography: sequenceEdit.optional(),
  cameraPlans: z.array(cameraPlan).min(1).max(256).optional().describe('Run the bundled PopAct camera template planner for the named keyframe shots in cinematography. Supply the subject object ID and motions; use Z-up world coordinates for template controls.'),
  autoPaceShotIds: z.array(id).min(1).max(256).optional().describe('Assign station times by travelled distance for these new camera shots in cinematography. Use only when station timing is delegated.'),
  shotChanges: z.array(cinematography.shape.shots.element.partial().required({ id: true })
    .refine(shot => Object.keys(shot).length > 1, 'Provide a changed shot property.')).min(1).max(256).optional(),
  expectedRevision: z.number().int().nonnegative(),
  requestId: z.string().min(1).max(128),
  recoverIndependentAdditions: z.literal(true).optional().describe('Reconcile a stale revision only for a standalone batch of independent new models.'),
  changes: z.array(change).min(1).max(256).optional(),
  renderer: z.literal('playcanvas').optional(),
  addModels: z.array(newModel.safeExtend({ objectId: objectParentId.optional() })).min(1).max(32).optional()
    .describe('One entry per complete scene object instance. Put every component that should select and move together in its parts array.'),
  addObjects: z.array(islandAsset).min(1).max(32).optional(),
  addAssetInstances: addAssetInstances.optional(),
  removeObjects: z.array(id).min(1).max(256).optional(),
  removeAssetInstances: z.array(z.string().min(1)).min(1).max(128).optional(),
  environment: modeledScene.pick({ lighting: true, softboxes: true, ground: true, hazeDensity: true,
    hour: true, cloudCoverage: true, waterLevel: true, underwater: true, reflectionEnvironment: true, pointLightFalloff: true }).partial()
    .refine(value => Object.keys(value).length > 0).optional(),
  expectedSelectedMaterial: z.strictObject({ objectId: id, part: id }).optional(),
  expectedSelectedObjectIds: z.array(z.string().min(1)).min(1).max(256).optional(),
  expectedSelectedObjectId: z.string().min(1).optional()
});

export const projectAspectEdit = updateScene.pick({ projectId: true, expectedRevision: true, requestId: true })
  .extend({ projectAspect: z.enum(projectAspectPresets) });

export type SceneEdit = z.infer<typeof updateScene> & { projectAspect?: ProjectAspect };
