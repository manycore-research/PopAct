import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { hierarchyError } from '../shared/object-hierarchy';
import { webBindingError } from '../shared/web-scene';
import { aspectRatio, defaultProjectAspect, inheritProjectAspect, projectAspectPresets } from '../shared/shot-aspect';
import { parseProject } from './project';
import { unpackWebResources } from './web-resources';
import { addedWebObjects, withAddedWebObjects, applyWebOverrides, changedWebFields, readWebDeclaration, splitWebMarkup } from './web-scene-state';
import type { StudioProject } from '../shared/project';

const mime = new Map(Object.entries({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm'
}));
const localTag = /(<(?:img|script|audio|video|source|link)\b[^>]*?\s(?:src|href)=["'])([^"']+)(["'])/gi;
const dataPrefix = (type: string) => 'data:' + type + ';base64,';

function localResourceType(key: string) {
  const type = mime.get(extname(key).toLowerCase());
  if (!type || /[\\:?#\x00]/.test(key) || isAbsolute(key) || key.split('/').includes('..'))
    throw new Error('Expected a local Web resource: ' + key);
  return type;
}

export async function readWebScene(path: string, name = basename(path, extname(path))) {
  if (!/\.html?$/i.test(path)) throw new Error('Expected an HTML document.');
  const root = await realpath(dirname(path));
  let remaining = 128 * 1024 * 1024;
  async function read(file: string) {
    const info = await stat(file);
    remaining -= info.size;
    if (!info.isFile() || remaining < 0) throw new Error('Invalid or oversized Web document.');
    return readFile(file);
  }
  const source = (await read(path)).toString('utf8');
  const { manifest, resources, sequence, markup, declaration } = readWebDeclaration(source);
  const paths = new Set(resources);
  for (const part of markup) {
    for (const [, , url] of part.matchAll(localTag)) {
      if (!/^(?:data:|blob:|#)/i.test(url)) paths.add(url);
    }
  }
  const data = new Map<string, string>();
  for (const key of paths) {
    const type = localResourceType(key);
    const file = await realpath(resolve(root, key));
    const child = relative(root, file);
    if (isAbsolute(child) || child.startsWith('..')) throw new Error('Resource outside Web project.');
    data.set(key, dataPrefix(type) + (await read(file)).toString('base64'));
  }
  let expanded = Buffer.byteLength(source);
  const limit = 128 * 1024 * 1024;
  function reserve(key: string) {
    const url = data.get(key);
    if (!url) return key;
    expanded += url.length;
    if (expanded > limit) throw new Error('Expanded Web resources exceed the project package limit.');
    return url;
  }
  const html = markup.map(part => part.replace(localTag, (_, prefix, key, quote) => prefix + reserve(key) + quote)).join(declaration);
  const entries = resources.map(key => [key, reserve(key)]);
  const webSource = entries.length ? html + '<script type="application/json" id="popact-resources">'
    + JSON.stringify(entries).replaceAll('<', '\\u003c') + '</script>' : html;
  const distance = (preset: typeof projectAspectPresets[number]) =>
    Math.abs(Math.log(aspectRatio(preset) * manifest.height / manifest.width));
  const projectAspect = projectAspectPresets.reduce((best, item) => distance(item) < distance(best) ? item : best);
  return parseProject(JSON.stringify({
    schemaVersion: 1, projectId: randomUUID(), revision: 0, name: name.trim().slice(0, 100) || 'HTML',
    boxes: [], webSource, cinematography: sequence, projectAspect,
    webScene: { ...manifest, sourceHash: createHash('sha256').update(webSource).digest('hex') }
  }), path);
}

export async function writeWebSourceCopy(source: string) {
  const { html, resources } = unpackWebResources(source);
  const directory = await mkdtemp(join(tmpdir(), 'popact-web-'));
  try {
    const pathsByUrl = new Map<string, string>();
    for (const [key, url] of resources) {
      const prefix = dataPrefix(localResourceType(key));
      if (!url.startsWith(prefix)) throw new Error('Invalid saved Web resource: ' + key);
      const file = resolve(directory, key);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, Buffer.from(url.slice(prefix.length), 'base64'));
      if (/^[\w./-]+$/.test(key)) pathsByUrl.set(url, key);
    }

    const inlineDirectory = 'embedded-' + randomUUID();
    const embedded = new Map<string, { path: string; data: string }>();
    const { markup, declaration } = splitWebMarkup(html);
    const editable = markup.map(part => part.replace(localTag, (tag, prefix, url: string, quote) => {
      const known = pathsByUrl.get(url);
      if (known) return prefix + known + quote;
      const match = /^data:([^;]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(url);
      if (!match) return tag;
      const extension = [...mime].find(([, type]) => type === match[1])?.[0];
      if (!extension) return tag;
      // Older snapshots embed linked files without storing their original filenames.
      const path = inlineDirectory + '/' + embedded.size + extension;
      embedded.set(url, { path, data: match[2] });
      pathsByUrl.set(url, path);
      return prefix + path + quote;
    })).join(declaration);
    if (embedded.size) await mkdir(join(directory, inlineDirectory));
    for (const { path, data } of embedded.values()) await writeFile(join(directory, path), Buffer.from(data, 'base64'));
    const path = join(directory, 'scene-' + randomUUID() + '.html');
    await writeFile(path, editable);
    return { path, directory };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export function mergeWebSource(current: StudioProject, incoming: StudioProject) {
  const old = current.webScene;
  const fresh = incoming.webScene!;
  if (!old && (current.boxes.length || current.modeling?.objects.length || current.island || current.assetInstances?.length))
    throw new Error('Import Web content into an empty or Web project.');
  const invalidHierarchy = hierarchyError(fresh.objects, new Set(old?.objects.map(o => o.objectId)));
  if (invalidHierarchy) throw new Error(invalidHierarchy);
  const objects = new Map(fresh.objects.map(o => [o.objectId, o]));
  if (old && ((fresh.camera !== old.camera && fresh.cameraSpace !== '2d') || fresh.mode === 'preview' && old.mode !== 'preview'))
    throw new Error('Incompatible Web camera or timeline.');
  for (const item of old?.objects ?? []) {
    if (item.content) continue;
    const next = objects.get(item.objectId);
    if (!next || !!next.canvas !== !!item.canvas || next.parentId !== item.parentId || (item.transform && !next.transform))
      throw new Error('Missing Web binding: ' + item.objectId);
    if (item.actions.some(a => !next.actions.some(b => a.id === b.id && a.channel === b.channel)))
      throw new Error('Missing Web action binding: ' + item.objectId);
    for (const property of item.properties) {
      if (!next.properties.some(p => p.id === property.id && p.type === property.type))
        throw new Error('Missing Web property: ' + property.id);
    }
  }
  const sameAspect = old && old.width * fresh.height === fresh.width * old.height;
  const projectAspect = (sameAspect ? current.projectAspect : incoming.projectAspect) ?? defaultProjectAspect;
  const sequence = current.cinematography ?? incoming.cinematography;
  const sequenceAspect = current.cinematography ? current.projectAspect : incoming.projectAspect;
  const overrides = current.webOverrides ?? (old ? changedWebFields(old, readWebDeclaration(current.webSource ?? '').manifest) : []);
  const webScene = withAddedWebObjects(applyWebOverrides(fresh, overrides), old ? addedWebObjects(old) : []);
  const next = {
    ...current, modeling: undefined, webSource: incoming.webSource, webScene,
    webOverrides: overrides, projectAspect,
    cinematography: sequence && projectAspect !== sequenceAspect ? inheritProjectAspect(sequence, aspectRatio(projectAspect)) : sequence
  };
  // Both inputs are validated projects. Check the combined bindings without migrating the saved shots.
  const error = webBindingError(next);
  if (error) throw new Error(error);
  return next;
}
