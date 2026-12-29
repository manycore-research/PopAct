import { sceneObjects, type ProjectSummary, type StudioProject } from '../shared/project';
import type { WebRenderer } from '../shared/web-scene';

const engines: [WebRenderer, RegExp][] = [
  ['Three.js', /\bTHREE\s*\.\s*(?:Scene|PerspectiveCamera|WebGLRenderer|WebGPURenderer)\b|\.three\s*\(|\bfrom\s*['"]three(?:\/[^'"]*)?['"]/],
  ['Babylon.js', /\bBABYLON\s*\.\s*(?:Engine|WebGPUEngine|Scene)\b|['"]@babylonjs\/core/],
  ['PixiJS', /\bPIXI\s*\.\s*(?:Application|Renderer)\b|['"]pixi\.js['"]/],
  ['PlayCanvas', /\bpc\s*\.\s*(?:Application|AppBase)\b|\bfrom\s*['"]playcanvas['"]/]
];
const backends: [WebRenderer, RegExp][] = [
  ['WebGPU', /\bgetContext\s*\(\s*['"]webgpu['"]/],
  ['WebGL', /\bgetContext\s*\(\s*['"](?:experimental-)?webgl2?['"]/]
];
const renderers: [WebRenderer, RegExp][] = [...engines, ...backends,
  ['Canvas 2D', /\bgetContext\s*\(\s*['"]2d['"]/],
  ['SVG', /\bcreateElementNS\s*\(\s*['"]http:\/\/www\.w3\.org\/2000\/svg['"]/]
];

function detectRenderers(html: string): WebRenderer[] {
  const found = new Set<WebRenderer>();
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title)(?=[\s>])([^>]*)>([\s\S]*?)<\/\1\s*>|<(svg|img)(?=[\s/>])([^>]*)>/gi;
  for (const [, rawTag, attributes, body, imageTag, imageAttributes] of html.matchAll(tags)) {
    if (imageTag?.toLowerCase() === 'svg' || /(?:^|\s)src\s*=\s*["']?data:image\/svg\+xml[;,]/i.test(imageAttributes ?? '')) {
      found.add('SVG');
    }
    if (rawTag?.toLowerCase() !== 'script') continue;
    const type = /(?:^|\s)type\s*=\s*["']?([^"'\s;]+)/i.exec(attributes)?.[1];
    if (type && !/^(?:module|(?:application|text)\/(?:java|ecma)script)$/i.test(type)) continue;
    // Imported local scripts are stored as data URLs. Never load or run project code for a listing.
    const data = /(?:^|\s)src\s*=\s*["']data:(?:application|text)\/javascript;base64,([^"']*)/i.exec(attributes);
    const script = data ? Buffer.from(data[1], 'base64').toString('utf8') : body;
    for (const [renderer, pattern] of renderers) {
      if (!found.has(renderer) && pattern.test(script)) found.add(renderer);
    }
  }
  return renderers.map(([renderer]) => renderer).filter(renderer => found.has(renderer));
}

// Editing a transform changes the revision but leaves the validated source hash unchanged.
const detected = new Map<string, WebRenderer[]>();

function inferredRenderers(scene: NonNullable<StudioProject['webScene']>, source?: string): WebRenderer[] {
  const cached = detected.get(scene.sourceHash);
  if (cached) return cached;
  if (!source) return [];
  const matches = detectRenderers(source);
  if (detected.size >= 128) detected.delete(detected.keys().next().value!);
  detected.set(scene.sourceHash, matches);
  return matches;
}

function projectRenderers(scene: NonNullable<StudioProject['webScene']>, source?: string): WebRenderer[] {
  const primary = scene.renderer ? [scene.renderer] : [];
  if (scene.renderers) return [...new Set([...primary, ...scene.renderers])];

  const inferred = inferredRenderers(scene, source);
  const names = new Set([...primary, ...inferred]);
  // A detected GPU context may be the engine's backend. Explicit declarations can list it separately.
  if (engines.some(([engine]) => names.has(engine))) {
    for (const [backend] of backends) if (backend !== scene.renderer) names.delete(backend);
  }
  return names.size ? [...names] : ['HTML'];
}

export function summarizeProject(project: StudioProject, updatedAt: number): ProjectSummary {
  const { projectId, name, revision, webScene, webSource } = project;
  const types = { svg: 'SVG', html: 'HTML', canvas: 'Canvas 2D' } as const;
  const webRenderers = webScene && [...new Set([...projectRenderers(webScene, webSource),
    ...webScene.objects.flatMap(object => object.content ? [types[object.content.type]] : [])])];
  return {
    projectId, name, revision, updatedAt, objectCount: sceneObjects(project).length,
    ...(webRenderers && { webRenderer: webRenderers[0], webRenderers })
  };
}
