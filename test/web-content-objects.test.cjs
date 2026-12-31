const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const vm = require('node:vm');
const { Workspace } = require('../dist/node/runtime/workspace');
const { loadProject } = require('../dist/node/runtime/project');
const { webPlayer } = require('../dist/node/runtime/web-project-export');
const { webFrame } = require('../dist/node/shared/web-frame');
const { webDocument } = require('../dist/node/web-sdk');

const badge = { objectId: 'badge', name: 'Badge', content: { type: 'svg', width: 200, height: 80,
  source: "<svg viewBox='0 0 200 80'><circle cx='100' cy='40' r='36'/></svg>" } };
const graph = { objectId: 'graph', name: 'Graph', content: { type: 'canvas', width: 100, height: 50,
  source: 'ctx.fillRect(timeMs / 10, 0, 5, 5);' } };
const card = { objectId: 'card', name: 'Card', content: { type: 'html', width: 80, height: 40,
  source: '<b>Product</b>' } };

test('new HTML imports enforce object depth in the editor and agent before probing', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'popact-import-depth-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const html = join(dir, 'scene.html');
  const objects = ['one', 'two', 'three', 'four'].map((id, i, ids) => ({
    objectId: id, name: id, parentId: ids[i - 1]
  }));
  await writeFile(html, '<script type="application/json" id="popact-web">' + JSON.stringify({
    version: 1, width: 800, height: 600, durationMs: 1000, objects
  }) + '</script>');
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  workspace.webProbe = () => assert.fail('Invalid hierarchy should be rejected before the runtime probe');
  await assert.rejects(workspace.importProjectFile(html), /three levels/);
  for (const dryRun of [true, false]) {
    await assert.rejects(workspace.importWebSource(html, dryRun), /three levels/);
  }
});

test('added content survives source updates, disk and player export with stable IDs and tracks', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'popact-content-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const html = join(dir, 'page.html');
  const areas = [{ id: 'studio', name: 'Studio' }];
  const writePage = objects => writeFile(html, '<script type="application/json" id="popact-web">' +
    JSON.stringify({ version: 1, width: 800, height: 600, durationMs: 1000, areas, objects }) + '</script>');
  const authored = { objectId: 'page', name: 'Original', areaId: 'studio' };
  await writePage([authored]);
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.importProjectFile(html);
  const add = { projectId, expectedRevision: 0, requestId: 'add', addWebObjects: [{ ...badge, areaId: 'studio' }, graph, { ...card, parentId: 'page' }] };
  const receipt = await workspace.update(add);
  assert.deepEqual(receipt.objectIds, ['badge', 'graph', 'card']);
  assert.deepEqual(await workspace.update(add), receipt);
  await assert.rejects(workspace.update({ ...add, expectedRevision: 1, requestId: 'duplicate' }), /Duplicate/);
  const moved = [1, 2, 0];
  const end = [3, 2, 0];
  const keys = [moved, end].map((position, i) => ({ time: i * 1000, position, rotation: [0, 0, 0] }));
  await workspace.update({ projectId, expectedRevision: 1, requestId: 'animate',
    changes: [{ objectId: 'badge', position: moved }], cinematography: { shots: [], cameras: [], objects: [{ id: 'badge', keys }] } });
  await workspace.update({ projectId, expectedRevision: 2, requestId: 'replace',
    webChanges: [{ objectId: 'badge', content: card.content }] });
  await writePage([authored, { objectId: 'graph', name: 'Collision' }]);
  await assert.rejects(workspace.updateWebSource(projectId, 3, 'collide', html), /unique IDs/);
  await writePage([{ ...authored, name: 'Renamed' }]);
  await workspace.updateWebSource(projectId, 3, 'reload', html);
  const file = join(dir, projectId + '.json');
  const scene = await loadProject(file);
  assert.equal(scene.webScene.objects[0].name, 'Renamed');
  const saved = scene.webScene.objects.find(object => object.objectId === 'badge');
  assert.deepEqual(scene.webScene.areas, areas);
  assert.equal(scene.webScene.objects[0].areaId, 'studio');
  assert.equal(saved.areaId, 'studio');
  assert.equal(scene.webScene.objects.find(object => object.objectId === 'card').parentId, 'page');
  assert.deepEqual(saved.position, moved);
  assert.deepEqual(saved.content, card.content);
  assert.deepEqual(webFrame(scene, 1000).objects.find(object => object.objectId === 'badge').position, end);
  const exported = await webPlayer(scene);
  const data = JSON.parse(exported.match(/<script id="project" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(data.webScene.objects, scene.webScene.objects);
  assert.ok(!scene.webSource.includes(card.content.source));
  await workspace.update({ projectId, expectedRevision: 4, requestId: 'remove', removeObjects: ['badge'] });
  const removed = await loadProject(file);
  assert.ok(!removed.webScene.objects.some(object => object.objectId === 'badge'));
  assert.ok(!removed.cinematography.objects?.some(track => track.id === 'badge'));
  await workspace.restore(projectId, 5, 'undo');
  assert.deepEqual((await loadProject(file)).webScene.objects, scene.webScene.objects);
});

test('removing added Web owners promotes surviving children and keeps their area, pose and tracks on disk', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'popact-web-promotion-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const html = join(dir, 'set.html');
  const areas = [{ id: 'room', name: 'Room' }];
  await writeFile(html, '<script type="application/json" id="popact-web">' + JSON.stringify({
    version: 1, width: 800, height: 600, durationMs: 1000, areas, objects: [{ objectId: 'page', name: 'Original' }]
  }) + '</script>');
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.importProjectFile(html);
  const file = join(dir, projectId + '.json');
  const update = (expectedRevision, requestId, fields) => workspace.update({ projectId, expectedRevision, requestId, ...fields });
  const position = [4, 2, -1];
  const keys = [{ time: 0, position, rotation: [0, 0, 0] }];
  await update(0, 'family', { addWebObjects: [{ ...badge, areaId: 'room' }, { ...graph, parentId: 'badge' },
    { ...card, parentId: 'graph', position }], cinematography: { cameras: [], shots: [], objects: [{ id: 'card', keys }] } });
  await assert.rejects(update(1, 'remove-source', { removeObjects: ['page'] }), /source document/);
  await update(1, 'remove-middle', { removeObjects: ['graph'] });
  assert.equal((await loadProject(file)).webScene.objects.find(o => o.objectId === 'card').parentId, 'badge');
  await workspace.restore(projectId, 2, 'undo');
  await update(3, 'remove-both', { removeObjects: ['graph', 'badge'] });
  const saved = await loadProject(file);
  const child = saved.webScene.objects.find(o => o.objectId === 'card');
  assert.equal(child.parentId, undefined);
  assert.equal(child.areaId, 'room');
  assert.deepEqual(child.position, position);
  assert.deepEqual(saved.cinematography.objects.find(track => track.id === 'card').keys, keys);
});

// Run the exact injected document script and host message protocol without opening a browser.
test('content mounts once, draws at the sampled time and shares picking with the authored page', async () => {
  const handlers = {};
  const replies = [];
  const strokes = [];
  const ctx = { reset() {}, fillRect(x) { strokes.push(x); } };
  class Element {
    style = {};
    children = [];
    get parentElement() { return this.parent; }
    append(node) { this.children.push(node); node.parent = this; }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
    replaceWith(node) { this.parent.children.splice(this.parent.children.indexOf(this), 1, node); node.parent = this.parent; }
    attachShadow() { return this.shadow = new Element(); }
    set innerHTML(markup) { this.markup = markup; if (markup.startsWith('<svg')) this.firstElementChild = new Element(); }
    getBoundingClientRect() { return { left: 80, top: 60, right: 400, bottom: 300 }; }
    getContext() { return ctx; }
  }
  const parent = { postMessage: response => replies.push(response) };
  const window = { parent, addEventListener(name, handler) { handlers[name] = handler; } };
  const document = { body: new Element(), fonts: { ready: Promise.resolve() }, createElement: () => new Element() };
  const context = vm.createContext({ window, document, innerWidth: 800, innerHeight: 600, SVGSVGElement: Element,
    requestAnimationFrame: fn => fn() });
  document.head = { append(script) {
    if (!script.textContent) return;
    document.currentScript = script;
    vm.runInContext(script.textContent, context);
  } };
  const script = webDocument('', 'seekable').slice('<script>'.length, -'</script>'.length);
  vm.runInContext(script, context);
  window.PopAct.register({
    renderAt(_time, frame) { assert.equal(frame.objects.length, 0, 'the page receives only its own bindings'); },
    pick: () => 'page'
  });
  handlers.load();
  const send = async (type, fields = {}) => {
    await handlers.message({ source: parent, data: { version: 1, session: 'test', type, ...fields } });
    assert.notEqual(replies.at(-1).type, 'scene.error', replies.at(-1).message);
    return replies.at(-1);
  };
  await send('scene.init');
  const objects = [badge, graph, card].map(object => ({ ...object, position: [0, 0, 0], rotation: [0, 0, 0],
    scale: [1, 1, 1], visible: true }));
  const frame = { revision: 1, timeMs: 350, objects, camera: 'page', selectedId: 'badge' };
  const rendered = await send('frame.render', { frame });
  assert.deepEqual(Array.from(rendered.bounds), [0.1, 0.1, 0.5, 0.5]);
  const layer = document.body.children[0];
  const [svg, canvas, html] = layer.children;
  assert.equal(svg.shadow.firstElementChild.style.width, '100%');
  assert.equal(html.shadow.markup, card.content.source);
  assert.equal(canvas.shadow.children[0].width, 100);
  document.elementFromPoint = () => svg;
  assert.equal((await send('scene.pick', { x: 0.2, y: 0.2 })).objectId, 'badge');
  document.elementFromPoint = () => document.body;
  assert.equal((await send('scene.pick', { x: 0, y: 0 })).objectId, 'page');
  frame.timeMs = 100;
  frame.objects[0].position = [2, 1, 0];
  await send('frame.render', { frame });
  assert.equal(layer.children[1], canvas);
  assert.match(svg.style.transform, /translate3d\(200px,-100px,0px\)/);
  assert.deepEqual(strokes, [35, 10]);
  const framed = await send('frame.render', { frame: { ...frame, cameraSpace: '2d',
    canvasView: { center: [200, 150], zoom: 2 }, showObjectNames: true } });
  assert.deepEqual(Array.from(framed.bounds), [0.2, 0.2, 1, 1]);
  assert.deepEqual(Array.from(framed.labelAnchors[0]), ['badge', 0.6, 0.2]);
  document.elementFromPoint = (x, y) => x === 160 && y === 120 ? svg : document.body;
  assert.equal((await send('scene.pick', { x: 0.4, y: 0.4 })).objectId, 'badge');
  await send('frame.render', { frame: { ...frame, objects: [] } });
  assert.equal(document.body.children.length, 0);
});
