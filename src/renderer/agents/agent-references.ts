import type { ModelPart } from '../../shared/modeling';
import type { Message } from '../i18n/locale';
import { motionNames } from '../projects/project-display';
import { objectGroup, sceneObjects, type SceneObjectSource, type StudioProject } from '../../shared/project';
import { defaultCameraId, shotRanges, usesDefaultCamera } from '../../shared/cinematography';
import { independentMovementSegments } from '../../shared/character-clip-timing';
import { movementSegments, trajectoryPresets } from '../../shared/character-trajectory';
import { movementTrack } from '../../shared/skeletal-trajectory';

const idFields = { object: 'objectId', part: 'part', node: 'node', camera: 'cameraId', clip: 'clipId', shot: 'shotId', segment: 'segmentId' } as const;
function isReferenceKind(kind: unknown): kind is keyof typeof idFields {
  return typeof kind === 'string' && Object.hasOwn(idFields, kind);
}

export interface SceneReference { kind: keyof typeof idFields; id: string; name: string; ownerId?: string; parts?: readonly string[]; hasChildren?: boolean }
export type DraftPart = string | SceneReference;

type ReferenceChoice = SceneReference & { category: Message };

export function sceneReferences(project: SceneObjectSource & Pick<StudioProject, 'cinematography'>, t: (key: Message, params?: Record<string, string | number>) => string) {
  const references: ReferenceChoice[] = [];
  const sequence = project.cinematography;
  const roots = new Map(sequence?.objects?.filter(track => !track.part).map(track => [track.id, track]));
  const objects = sceneObjects(project);
  for (const object of objects) {
    if (!object.objectId) continue;
    const group = objectGroup(object, roots.get(object.objectId));
    const category: Message = group ? `timeline.${group}` : 'agent.scenery';
    references.push({ kind: 'object', category, id: object.objectId, name: object.name });
  }
  for (const light of project.modeling?.softboxes ?? []) {
    if (light.objectId) references.push({ kind: 'object', category: 'light.lights', id: light.objectId, name: light.name });
  }
  const cameras = new Map(sequence?.cameras.map(camera => [camera.id, camera.name]) ??
    (usesDefaultCamera(project) ? [[defaultCameraId, t('camera.numbered', { number: 1 })]] : []));
  for (const [id, name] of cameras) references.push({ kind: 'camera', category: 'timeline.cameras', id, name });
  if (!sequence) return references;
  for (const { shot, start, end } of shotRanges(sequence.shots)) {
    const name = shot.name ?? t(shot.transition
      ? shot.transition.kind === 'continuous' ? 'timeline.continuousTransition' : 'timeline.whipTransition'
      : motionNames[shot.motion]);
    references.push({ kind: 'shot', category: 'timeline.cameras', ownerId: shot.cameraId, id: shot.id,
      name: `${cameras.get(shot.cameraId) ?? shot.cameraId} · ${name} (${start / 1000}–${end / 1000}s)` });
  }
  const objectsById = new Map(objects.map(object => [object.objectId, object]));
  for (const track of roots.values()) {
    const object = objectsById.get(track.id);
    if (!object) continue;
    const model = 'parts' in object ? object : undefined;
    const group = objectGroup(object, track);
    const category: Message = group ? `timeline.${group}` : 'agent.scenery';
    const label = (name: string, startMs: number, durationMs: number) =>
      `${object.name} · ${name} (${startMs / 1000}–${(startMs + durationMs) / 1000}s)`;
    for (const clip of track.clips ?? []) {
      const action = 'actions' in object ? object.actions?.find(item => item.id === clip.actionId) : undefined;
      references.push({ kind: 'clip', category, ownerId: track.id, id: clip.id,
        name: label(action?.name ?? clip.actionId, clip.startMs, clip.durationMs) });
    }
    if (!group) continue;
    const segments = movementSegments(movementTrack(track, model));
    for (const [index, path] of independentMovementSegments(segments, track.clips ?? []).entries()) {
      const title = group === 'props' ? t('timeline.animation') + ' ' + (index + 1)
        : t(path.preset ? trajectoryPresets[path.preset] : 'timeline.freeEdit');
      references.push({ kind: 'segment', category, ownerId: track.id, id: path.id,
        name: label(title, path.startMs, path.durationMs) });
    }
  }
  return references;
}

export interface AssetReferencePart {
  name: string;
  parent?: string;
  primitives?: string[];
  hasChildren?: boolean;
}
export type AssetPartNames = ReadonlyMap<string, ReadonlyMap<string, AssetReferencePart>>;

export function modelReference(objectId: string | undefined, part?: string): ReferenceTarget | undefined {
  if (!objectId) return;
  return part ? { kind: 'part', ownerId: objectId, id: part } : { kind: 'object', id: objectId };
}

const modelCatalogs = new WeakMap<ModelPart[], ReadonlyMap<string, AssetReferencePart>>();
function modelCatalog(parts: ModelPart[]) {
  const cached = modelCatalogs.get(parts);
  if (cached) return cached;
  const catalog = new Map<string, AssetReferencePart>();
  for (const part of parts) {
    catalog.set(part.key, { name: part.key, parent: part.attachTo });
    const parent = part.attachTo && catalog.get(part.attachTo);
    if (parent) parent.hasChildren = true;
  }
  modelCatalogs.set(parts, catalog);
  return catalog;
}

function referenceModel(project: SceneObjectSource, assetParts: AssetPartNames, ownerId: string | undefined) {
  const model = project.modeling?.objects.find(object => object.objectId === ownerId);
  if (model) return { owner: model, catalog: modelCatalog(model.parts) };
  const asset = project.assetInstances?.find(object => object.objectId === ownerId);
  const catalog = asset && assetParts.get(asset.resourceId);
  if (asset && catalog) return { owner: asset, catalog };
}

function partReference(owner: { name: string; objectId: string }, id: string, entry: AssetReferencePart): SceneReference {
  return { kind: entry.primitives ? 'node' : 'part', id, ownerId: owner.objectId, name: owner.name + ' · ' + entry.name,
    ...(entry.primitives && { parts: entry.primitives }), ...(entry.hasChildren && { hasChildren: true }) };
}

export function resolvePartReference(project: SceneObjectSource, assetParts: AssetPartNames,
  ownerId: string | undefined, part: string): SceneReference | undefined {
  const model = referenceModel(project, assetParts, ownerId);
  const entry = model?.catalog.get(part);
  if (model && entry) return partReference(model.owner, part, entry);
}

// A pick always starts at the instance, including when several instances share one GLB.
export function referencePath(project: SceneObjectSource, assetParts: AssetPartNames, ownerId: string, leaf: string) {
  const model = referenceModel(project, assetParts, ownerId);
  if (!model) return;
  const path: SceneReference[] = [];
  let id: string | undefined = leaf;
  while (id) {
    const entry: AssetReferencePart | undefined = model.catalog.get(id);
    if (!entry) return;
    path.push(partReference(model.owner, id, entry));
    id = entry.parent;
  }
  path.push({ kind: 'object', id: ownerId, name: model.owner.name });
  return path.reverse();
}

export function referenceKey(ref: ReferenceTarget) {
  return JSON.stringify([ref.kind, ref.ownerId, ref.id]);
}

export function ownerKey(ref: SceneReference) {
  if (ref.kind === 'part' || ref.kind === 'node' || ref.kind === 'clip' || ref.kind === 'segment') return 'object:' + ref.ownerId;
  if (ref.kind === 'shot') return 'camera:' + ref.ownerId;
  return ref.kind + ':' + ref.id;
}

export function serializeDraft(parts: readonly DraftPart[]) {
  return parts.map(part => {
    if (typeof part === 'string') return part;
    const fields = [idFields[part.kind] + '=' + JSON.stringify(part.id)];
    if (part.ownerId) fields.push((part.kind === 'shot' ? 'cameraId=' : 'objectId=') + JSON.stringify(part.ownerId));
    if (part.kind === 'node' && part.parts) fields.push('parts=' + JSON.stringify(part.parts));
    return `@${part.name} [${fields.join(', ')}]`;
  }).join('');
}

export function restoreDraft(saved: string | null): DraftPart[] {
  if (!saved) return [];
  try {
    const parts: unknown = JSON.parse(saved);
    if (Array.isArray(parts) && parts.every(p => typeof p === 'string' ||
      p && isReferenceKind(p.kind) && (p.ownerId === undefined || typeof p.ownerId === 'string') && typeof p.id === 'string' && typeof p.name === 'string')) return parts;
  } catch { /* Discard an unreadable local draft. */ }
  return [];
}

export type ReferenceTarget = Pick<SceneReference, 'kind' | 'id' | 'ownerId'>;

export function referenceToken(ref: SceneReference) {
  const span = document.createElement('span');
  span.contentEditable = 'false';
  span.dataset.refId = ref.id;
  span.dataset.kind = ref.kind;
  if (ref.ownerId) span.dataset.ownerId = ref.ownerId;
  span.title = ref.kind === 'part' || ref.kind === 'node' ? ref.id : ref.name;
  span.textContent = '@' + ref.name;
  span.className = 'mx-0.5 inline-block rounded-md bg-accent px-1.5 align-baseline font-medium text-accent-foreground';
  return span;
}

export function readDraft(root: HTMLElement): DraftPart[] {
  const parts: DraftPart[] = [];
  function append(text: string) {
    const last = parts.length - 1;
    if (typeof parts[last] === 'string') parts[last] += text;
    else if (text) parts.push(text);
  }
  function visit(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) { append(node.textContent ?? ''); return; }
    if (!(node instanceof HTMLElement)) return;
    const { refId, kind } = node.dataset;
    if (refId && isReferenceKind(kind)) {
      parts.push({ kind, ownerId: node.dataset.ownerId, id: refId, name: (node.textContent ?? '').replace(/^@/, '') });
    } else if (node.tagName === 'BR') append('\n');
    else {
      if (parts.length && ['DIV', 'P'].includes(node.tagName)) append('\n');
      node.childNodes.forEach(visit);
    }
  }
  root.childNodes.forEach(visit);
  return parts;
}
