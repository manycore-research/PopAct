import { areaError, objectFront, sceneAreas } from './object-hierarchy';
import { z } from 'zod';
import { canvasObject } from './web-canvas';
import { instanceScale, point3 } from './modeling';
import type { StudioProject } from './project';

const id = z.string().trim().min(1).max(128);
const name = z.string().trim().min(1).max(100);
const value = z.union([z.number(), z.boolean(), z.string().max(4096)]);
const property = z.strictObject({
  id, name, type: z.enum(['number', 'integer', 'boolean', 'color', 'text']),
  value, min: z.number().optional(), max: z.number().optional()
}).refine(p => {
  if (p.type === 'boolean') return typeof p.value === 'boolean';
  if (p.type === 'text') return typeof p.value === 'string';
  if (p.type === 'color') return typeof p.value === 'string' && /^#[a-f\d]{6}$/i.test(p.value);
  return typeof p.value === 'number' && (p.type !== 'integer' || Number.isInteger(p.value))
    && p.value >= (p.min ?? -Infinity) && p.value <= (p.max ?? Infinity);
}, 'Invalid Web property value or range.');

const action = z.strictObject({ id, name, channel: id.optional(), durationMs: z.int().positive().max(600000) });
const distinct = (items: { id: string }[]) => new Set(items.map(item => item.id)).size === items.length;

// World-space Y-up metres and XYZ Euler degrees. Children may also be independently bound.
const commonBinding = z.strictObject({
  objectId: id, name, areaId: id.optional(), parentId: id.optional(), assetId: id.optional(),
  transform: z.boolean().default(true), visible: z.boolean().default(true),
  properties: z.array(property).max(128).refine(distinct).default([]),
  actions: z.array(action).max(128).refine(distinct).default([])
});

const spatialBinding = commonBinding.extend({
  frontDirection: objectFront.optional(),
  canvas: z.never().optional(),
  position: point3.default([0, 0, 0]), rotation: point3.default([0, 0, 0]),
  scale: instanceScale.default([1, 1, 1]), size: instanceScale.default([1, 1, 1])
});
// Content dimensions are authored pixels. The mounted surface uses 100 pixels per world metre.
export const webContent = z.strictObject({
  type: z.enum(['svg', 'html', 'canvas']),
  source: z.string().min(1).max(262144),
  width: z.int().positive().max(4096), height: z.int().positive().max(4096)
});
export type WebContent = z.infer<typeof webContent>;
const contentBinding = spatialBinding.extend({ content: webContent });
export const addWebObjects = z.array(contentBinding.pick({
  areaId: true, parentId: true, frontDirection: true, objectId: true, name: true, position: true, rotation: true, scale: true, content: true
})).min(1).max(32);

const flatBinding = commonBinding.omit({ assetId: true }).extend({ canvas: canvasObject, content: z.never().optional(), assetId: z.never().optional() });
const binding = z.union([flatBinding, spatialBinding]);

// Cover snapshots from older SDK clients may carry additional per-frame metadata.
export const webCoverBinding = z.union([flatBinding.loose(), spatialBinding.extend({ content: webContent.optional() }).loose()]);
export const webRenderer = z.enum(['Three.js', 'Babylon.js', 'PixiJS', 'PlayCanvas', 'WebGPU', 'WebGL', 'Canvas 2D', 'SVG', 'HTML']);
export type WebRenderer = z.infer<typeof webRenderer>;
export const webRendererList = z.array(webRenderer).min(1).max(webRenderer.options.length);

export const webManifest = z.strictObject({
  areas: sceneAreas.optional(),
  renderer: webRenderer.optional(),
  renderers: webRendererList.optional(),
  version: z.literal(1), width: z.int().positive().max(8192), height: z.int().positive().max(8192),
  durationMs: z.int().positive().max(86400000),
  mode: z.enum(['seekable', 'sequential', 'preview']).default('seekable'),
  cameraSpace: z.enum(['2d', '3d']).optional(),
  camera: z.enum(['page', 'studio', 'offset']).default('page'),
  objects: z.array(binding).max(4096).default([]),
  effects: z.array(name).max(256).default([])
}).superRefine(({ objects, areas }, ctx) => {
  const error = areaError(objects, areas);
  if (error) ctx.addIssue({ code: 'custom', path: ['objects'], message: error });
  const ids = new Set<string>();
  for (const [index, object] of objects.entries()) {
    if (ids.has(object.objectId) || (object.parentId && !ids.has(object.parentId)))
      ctx.addIssue({ code: 'custom', path: ['objects', index], message: 'Use unique IDs and declare parents before children.' });
    ids.add(object.objectId);
  }
});
export const webScene = webManifest.safeExtend({
  objects: z.array(z.union([flatBinding, spatialBinding.extend({ content: webContent.optional() })])).max(4096).default([]),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/)
});
export type WebScene = z.infer<typeof webScene>;
export type WebObject = WebScene['objects'][number];
const propertyChanges = z.array(z.strictObject({ id, value })).min(1).max(128).refine(distinct);
const visibilityAndProperties = z.strictObject({
  canvas: canvasObject.partial().refine(patch => Object.keys(patch).length > 0).optional(),
  objectId: id, visible: z.boolean().optional(),
  properties: propertyChanges.optional()
});
export const webChanges = z.array(visibilityAndProperties.extend({ content: webContent.optional() })
  .refine(item => item.canvas || item.content || item.properties || item.visible !== undefined)).min(1).max(256);

const objectOverride = visibilityAndProperties.extend({
  position: point3.optional(), rotation: point3.optional(), scale: instanceScale.optional()
}).refine(item => item.canvas || item.position || item.rotation || item.scale || item.visible !== undefined || item.properties);
export type WebObjectOverride = z.infer<typeof objectOverride>;
export const webProjectState = z.strictObject({
  sourceHash: webScene.shape.sourceHash,
  additions: z.array(contentBinding).max(4096).optional(),
  overrides: z.array(objectOverride).max(4096).refine(items =>
    new Set(items.map(item => item.objectId)).size === items.length).optional()
});

export function webBindingError(scene: StudioProject) {
  const web = scene.webScene;
  const canvas = scene.cinematography?.canvas;
  if (!web) return canvas ? 'Canvas tracks require a Web scene.' : undefined;
  if (scene.boxes.length || scene.modeling || scene.island || scene.assetInstances?.length) return 'Mixed native and Web geometry.';
  const sequence = scene.cinematography;
  const objects = new Map(web.objects.map(item => [item.objectId, item]));
  if (web.cameraSpace === '2d' && (sequence?.cameras.length || sequence?.shots.length))
    return 'A 2D camera cannot contain spatial cameras or shots.';
  if (canvas?.camera?.length && (web.cameraSpace !== '2d' || web.camera === 'page'))
    return 'Canvas camera keys require a Studio-controlled 2D camera.';
  if ((canvas?.camera?.at(-1)?.timeMs ?? 0) > web.durationMs) return 'Camera key exceeds Web timeline.';
  for (const track of canvas?.objects ?? []) {
    const target = objects.get(track.id);
    if (!target?.canvas || !target.transform) return 'Canvas motion requires a movable canvas object.';
    if ((track.keys.at(-1)?.timeMs ?? 0) > web.durationMs) return 'Object key exceeds Web timeline.';
  }
  for (const track of sequence?.objects ?? []) {
    const target = objects.get(track.id);
    if (!target || track.part) return 'Use a registered Web object ID for each track.';
    if (target.canvas && (track.keys.length || track.segments?.length || track.pendingPositionKeys?.length))
      return 'Use canvas keys for canvas objects.';
    if (!target.transform && (track.keys.length || track.segments?.length)) return 'Unbound Web transform.';
    for (const clip of track.clips ?? []) {
      const action = target.actions.find(a => a.id === clip.actionId);
      if (clip.channels || !action || action.channel !== clip.webChannel) return 'Unknown Web action or channel.';
      if (clip.durationMs + clip.startMs > web.durationMs) return 'Action exceeds Web timeline.';
    }
  }
  for (const item of [...(sequence?.cameras ?? []), ...(sequence?.shots ?? [])]) {
    if ((item.lookAt && objects.get(item.lookAt)?.canvas) || (item.follow && objects.get(item.follow.id)?.canvas))
      return 'A spatial camera requires a world-space target.';
    if ((item.lookAt && !objects.has(item.lookAt)) || (item.follow && !objects.has(item.follow.id)) || item.lookAtPart)
      return 'Use a registered Web object for the camera target.';
  }
}
