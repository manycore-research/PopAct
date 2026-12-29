const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Workspace } = require('../dist/node/runtime/workspace');
const { readWebScene } = require('../dist/node/runtime/web-scene-import');
const { summarizeProject } = require('../dist/node/runtime/project-summary');

async function library(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-renderer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('renderer labels list declared or detected technologies and omit inferred engine backends', async t => {
  const dir = await library(t);
  const path = join(dir, 'Three.js.html');
  const manifest = { version: 1, width: 640, height: 360, durationMs: 5000 };
  const declare = renderers => '<script type="application/json" id="popact-web">' +
    JSON.stringify({ ...manifest, ...renderers }) + '</script>';
  const svg = '<svg viewBox="0 0 100 100"></svg>';
  await writeFile(join(dir, 'scene.js'), 'const gl = canvas.getContext("webgl2"); new THREE.Scene();');
  await writeFile(join(dir, 'overlay.svg'), svg);
  for (const [expected, html] of [
    [['HTML'], '<p>THREE.Scene and WebGL</p><script type="application/json">"new THREE.Scene()"</script>'],
    [['HTML'], '<!--<svg></svg><script>new THREE.Scene()</script>--><svg-icon></svg-icon>'],
    [['SVG'], svg],
    [['SVG'], '<script>document.createElementNS("http://www.w3.org/2000/svg", "svg")</script>'],
    [['Canvas 2D'], '<script>canvas.getContext("2d")</script>'],
    [['WebGL', 'Canvas 2D'], '<script>canvas.getContext("2d"); canvas.getContext("webgl2");</script>'],
    [['WebGPU'], '<script type="module">canvas.getContext("webgpu")</script>'],
    [['Three.js', 'SVG'], '<script src="scene.js"></script>' + svg],
    [['Three.js', 'SVG'], '<script src="scene.js"></script><img src="overlay.svg">'],
    [['Three.js'], '<script>canvas.getContext("webgl")</script><script>sdk?.three(T,camera)</script>'],
    [['Three.js', 'Babylon.js', 'SVG'], '<script src="scene.js"></script><script>new BABYLON.Engine(canvas)</script>' + svg],
    [['PixiJS'], '<script>new PIXI.Application()</script>'],
    [['PlayCanvas'], '<script>new pc.Application(canvas)</script>'],
    [['Babylon.js', 'SVG'], declare({ renderer: 'Babylon.js' }) + '<script>canvas.getContext("webgl")</script>' + svg],
    [['SVG', 'WebGL'], declare({ renderers: ['SVG', 'WebGL', 'SVG'] }) + '<script src="scene.js"></script>'],
    [['Three.js', 'SVG', 'WebGPU'], declare({ renderer: 'Three.js', renderers: ['SVG', 'Three.js', 'WebGPU'] })]
  ]) {
    await writeFile(path, html);
    const scene = await readWebScene(path);
    const summary = summarizeProject(scene, 1);
    assert.deepEqual(summary.webRenderers, expected, html);
    assert.equal(summary.webRenderer, expected[0], 'The primary renderer should remain available');
    assert.equal(summary.webSource, undefined);
  }
});

test('project list and open editor agree across source replacement, undo, redo and cached restart', async t => {
  const dir = await library(t);
  const path = join(dir, 'scene.html');
  const launch = async () => {
    const studio = new Workspace(dir, undefined, () => {});
    await studio.init();
    return studio;
  };
  let studio = await launch();
  const { projectId } = await studio.create('test', undefined, true);
  async function check(expected) {
    const active = await studio.active();
    assert.equal(active.webSource, undefined);
    assert.deepEqual(active.webRenderers, expected, 'The editor should receive the full list');
    assert.deepEqual(studio.projectSummary(projectId).webRenderers, expected, 'The project summary should receive the full list');
  }
  await check(undefined);
  await writeFile(path, '<script>canvas.getContext("webgl")</script>');
  await studio.updateWebSource(projectId, 0, 'first', path);
  await check(['WebGL']);
  await writeFile(path, '<script>new THREE.WebGLRenderer()</script><svg></svg>');
  await studio.updateWebSource(projectId, 1, 'second', path);
  await check(['Three.js', 'SVG']);
  await studio.restore(projectId, 2, 'undo');
  await check(['WebGL']);
  await studio.restore(projectId, 3, 'redo');
  await check(['Three.js', 'SVG']);
  await rm(path);
  studio = await launch();
  assert.deepEqual((await studio.listSummaries())[0].webRenderers, ['Three.js', 'SVG'], 'The cached summary should keep all renderers');
  await studio.open(projectId);
  await check(['Three.js', 'SVG']);
});
