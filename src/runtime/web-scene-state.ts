import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { webManifest, webScene, type WebObjectOverride, type WebScene, type WebObject } from '../shared/web-scene';
import { cinematography } from './edit';

const declaration = webManifest.safeExtend({
  resources: z.array(z.string().min(1).max(512)).max(512).default([]),
  cinematography: cinematography.optional()
});
const manifestTag = /<script\b[^>]*\bid=["']popact-web["'][^>]*>([\s\S]*?)<\/script\s*>/gi;

export function splitWebMarkup(source: string) {
  const tags = [...source.matchAll(manifestTag)];
  const tag = tags[0];
  const markup = tag ? [source.slice(0, tag.index), source.slice(tag.index + tag[0].length)] : [source];
  return { tags, markup, declaration: tag?.[0] ?? '' };
}

export function readWebDeclaration(source: string) {
  const { tags, markup, declaration: script } = splitWebMarkup(source);
  if (tags.length > 1 || (!tags.length && /id=["']popact-web["']/i.test(source)))
    throw new SyntaxError('Expected a single popact-web JSON declaration.');
  const tag = tags[0];
  const { resources, cinematography: sequence, ...manifest } = declaration.parse(tag
    ? JSON.parse(tag[1])
    : { version: 1, mode: 'preview', width: 1280, height: 720, durationMs: 10000 });
  return { manifest, resources, sequence, markup, declaration: script };
}

export function addedWebObjects(scene: WebScene) {
  return scene.objects.filter((object): object is WebObject & { content: NonNullable<WebObject['content']> } => !!object.content);
}

export function withAddedWebObjects(scene: WebScene, additions: WebObject[]) {
  if (!additions.length) return scene;
  return webScene.parse({ ...scene, objects: [...scene.objects, ...additions] });
}

export function applyWebOverrides(scene: WebScene, overrides: readonly WebObjectOverride[]) {
  if (!overrides.length) return scene;
  const objects = new Map(scene.objects.map(object => [object.objectId, object]));
  for (const { objectId, properties: patches, canvas, ...fields } of overrides) {
    const object = objects.get(objectId);
    if (!object) throw new Error('Unknown Web binding: ' + objectId);
    if ((canvas && (!object.canvas || !object.transform)) ||
        (object.canvas && (fields.position || fields.rotation || fields.scale)))
      throw new Error('Transform does not match Web object space: ' + objectId);
    const properties = new Map(object.properties.map(property => [property.id, property]));
    for (const { id, value } of patches ?? []) {
      const property = properties.get(id);
      if (!property) throw new Error('Unknown Web property: ' + id);
      properties.set(id, { ...property, value });
    }
    const updated = object.canvas ? { ...object, visible: fields.visible ?? object.visible, canvas: { ...object.canvas, ...canvas } }
      : { ...object, ...fields };
    objects.set(objectId, { ...updated, properties: [...properties.values()] });
  }
  return webScene.parse({ ...scene, objects: [...objects.values()] });
}

export function changedWebFields(scene: WebScene, defaults: Pick<WebScene, 'objects'>) {
  const base = new Map(defaults.objects.map(object => [object.objectId, object]));
  const overrides: WebObjectOverride[] = [];
  for (const object of scene.objects) {
    if (object.content) continue;
    const original = base.get(object.objectId);
    const patch: WebObjectOverride = { objectId: object.objectId };
    if (object.canvas && original?.canvas) {
      const changed = Object.entries(object.canvas).filter(([field, value]) =>
        !isDeepStrictEqual(value, original.canvas[field as keyof typeof original.canvas]));
      if (changed.length) patch.canvas = Object.fromEntries(changed);
    } else if (!object.canvas && !original?.canvas) {
      for (const field of ['position', 'rotation', 'scale'] as const) {
        if (!isDeepStrictEqual(object[field], original?.[field])) patch[field] = object[field];
      }
    }
    if (object.visible !== original?.visible) patch.visible = object.visible;
    const values = new Map(original?.properties.map(property => [property.id, property.value]));
    const properties = object.properties.filter(property => property.value !== values.get(property.id));
    if (properties.length) patch.properties = properties.map(({ id, value }) => ({ id, value }));
    if (Object.keys(patch).length > 1) overrides.push(patch);
  }
  return overrides;
}

export function recoverWebOverrides(scene: WebScene, source: string) {
  try {
    const { manifest } = readWebDeclaration(source);
    const defaults = { ...manifest, sourceHash: scene.sourceHash };
    const hasUnknownBindings = scene.objects.filter(object => !object.content).some((object, index) => {
      const original = defaults.objects[index];
      return original?.objectId !== object.objectId ||
        object.properties.some((property, slot) => original.properties[slot]?.id !== property.id);
    });
    if (hasUnknownBindings) return;
    const overrides = changedWebFields(scene, defaults);
    if (isDeepStrictEqual(withAddedWebObjects(applyWebOverrides(defaults, overrides), addedWebObjects(scene)), scene)) return overrides;
  } catch (error) {
    // Old files could contain a Web projection that cannot be represented by their source declaration.
    if (!(error instanceof z.ZodError || error instanceof SyntaxError)) throw error;
  }
}
