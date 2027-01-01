const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const pc = require('playcanvas/build/playcanvas/src/index.js');

require.extensions['.ts'] = (module, file) => {
  const load = module.require.bind(module);
  module.require = id => id === 'playcanvas' ? pc : id === '../export/video-png-encoder' ? {} : load(id);
  module._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, file);
};
const { frameKey, picturePoint, pictureRect, makeMark, noteInterval, noteText } = require('../src/renderer/preview/shot-note.ts');
const frame = { projectId: 'shift', revision: 3, cameraId: 'c4', cameraName: '4 · paddle', aspect: 2, timeMs: 5450,
  shot: { id: 's4', start: 4900, end: 6100 } };

test('3D history groups gestures, isolates sessions and drops invalid redo branches', () => {
  const { adjustmentHistory } = require('../src/renderer/preview/adjustment-history.ts');
  const history = adjustmentHistory(), target = new EventTarget();
  const unbind = history.listen(target);
  let value = 0;
  const edit = (to, kind = 'camera', time = 100) => {
    const before = value;
    history.record({ time, kind, undo: () => { value = before; }, redo: () => { value = to; } });
    value = to;
  };
  target.dispatchEvent(new Event('pointerdown'));
  edit(1); edit(2);
  target.dispatchEvent(new Event('pointerdown'));
  edit(3); edit(4);
  assert.equal(history.restore('undo'), 100);
  assert.equal(value, 2);
  history.restore('undo');
  assert.equal(value, 0);
  assert.equal(history.canUndo, false);
  history.restore('redo');
  assert.equal(value, 2);
  edit(5, 'rotation', 200);
  assert.equal(history.canRedo, false);
  edit(6, 'drawing', 200);
  assert.equal(history.restore('undo'), 200);
  assert.equal(value, 5);
  history.restore('redo');
  assert.equal(value, 6);
  assert.equal(adjustmentHistory().canUndo, false);
  history.clear();
  assert.equal(history.restore('undo'), undefined);
  assert.equal(history.canRedo, false);
  unbind();
});

test('object tools use ordered digits without intercepting text entry or modified shortcuts', () => {
  const { transformForKey } = require('../src/renderer/preview/note-shortcuts.ts');
  for (const prefix of ['Digit', 'Numpad']) {
    assert.deepEqual([1, 2, 3].map(n => transformForKey({ code: prefix + n })), ['position', 'rotation', 'scale']);
  }
  for (const flags of [{ repeat: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true },
    { target: { isContentEditable: true } }, { target: { closest: selector => selector.includes('input') } }]) {
    assert.equal(transformForKey({ code: 'Digit1', ...flags }), undefined);
  }
});

test('preview taps ignore both types of letterbox bars, including a portrait video in a wide view', () => {
  const tall = pictureRect(480, 640, 2);
  assert.deepEqual(tall, { left: 0, top: 200, width: 480, height: 240 });
  assert.equal(picturePoint(tall, 240, 199), undefined);
  assert.deepEqual(picturePoint(tall, 240, 320), { x: .5, y: .5 });
  const wide = pictureRect(640, 320, .5);
  assert.equal(picturePoint(wide, 230, 0), undefined);
  assert.deepEqual(picturePoint(wide, 280, 240), { x: .25, y: .75 });
  assert.deepEqual(picturePoint(wide, 440, -40, true), { x: 1, y: 0 });
  assert.equal(picturePoint(pictureRect(0, 0, 1), 0, 0), undefined);
});

test('backwards box drag is sorted, arrows preserve direction and click jitter creates no annotation', () => {
  const a = { x: .85, y: .7 }, b = { x: .25, y: .1 };
  assert.deepEqual(makeMark('box', a, b, 500, 300), { kind: 'box', from: b, to: a });
  assert.deepEqual(makeMark('arrow', a, b, 500, 300), { kind: 'arrow', from: a, to: b });
  assert.deepEqual(makeMark('box', a, { ...a, x: .851 }, 500, 300), undefined);
});

test('time selection cannot spill into the similarly named previous or next shot', () => {
  assert.deepEqual(noteInterval(frame, '4.900', '6.1'), { startMs: 4900, endMs: 6100 });
  for (const [start, end] of [['4.899','6'],['5','6.101'],['6','6'],['6','5'],['','6'],['5','nan']]) {
    assert.equal(noteInterval(frame, start, end), undefined);
  }
  for (const change of [{ projectId: 'other' }, { revision: 4 }, { cameraId: 'c1' },
    { timeMs: 5451 }, { aspect: 1 }, { shot: { ...frame.shot, id: 's1' } }]) {
    assert.notEqual(frameKey(frame), frameKey({ ...frame, ...change }));
  }
});

test('handoff includes the exact part, owning object, camera, shot and normalized arrow independently of viewport size', () => {
  const target = { kind: 'node', id: 'knob', ownerId: 'left', name: 'Knob', parts: ['face', 'dial'] };
  const arrow = { kind: 'arrow', from: { x: .4312544, y: .67 }, to: { x: .77, y: .02 } };
  const text = noteText(() => 'Preserve', frame, arrow, target, noteInterval(frame, '5.31', '5.9'), ' Shift left ');
  const [policy, refs, data, instruction] = text.split('\n');
  assert.equal(policy, 'Preserve');
  assert.match(refs, /cameraId="c4"/);
  assert.match(refs, /node="knob", objectId="left", parts=\["face","dial"\]/);
  assert.deepEqual(JSON.parse(data), { projectId: 'shift', revision: 3, shotId: 's4', frameTimeMs: 5450,
    startMs: 5310, endMs: 5900, origin: 'top-left', units: 'normalized image xy', aspect: 2,
    mark: 'arrow', from: [.43125, .67], to: [.77, .02] });
  assert.equal(instruction, 'Shift left');
});

test('a frame without a shot or mesh does not invent object or range identifiers', () => {
  const single = { ...frame, shot: undefined, timeMs: 0 };
  const text = noteText(() => 'Preserve', single, { kind: 'pin', from: { x: 0, y: .25 } },
    undefined, noteInterval(single, '0', '1'), 'Lighten this spot');
  assert.doesNotMatch(text, /shotId|objectId|startMs|endMs/);
  assert.match(text, /"frameTimeMs":0/);
});

test('the shooting pose and vertical lens are active only during the pick, even if it fails', () => {
  const { pickShotReference } = require('../src/renderer/preview/shot-preview.ts');
  const app = { graphicsDevice: { canvas: { clientWidth: 800, clientHeight: 600 } } };
  const camera = Object.assign(new pc.Entity(), {
    camera: { aspectRatioMode: pc.ASPECT_AUTO, aspectRatio: 4/3, nearClip: .1, farClip: 100,
      fov: 42, projectionOffset: new pc.Vec2(.3, .1) }
  });
  camera.setPosition(1, 2, 3);
  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 8, fov: 27, projectionOffset: [.2, -.2] };
  const pick = pickShotReference(app, camera, (x,y) => {
    assert.deepEqual([x, y], [200, 450]);
    assert.equal(camera.camera.aspectRatioMode, pc.ASPECT_MANUAL);
    assert.equal(camera.camera.aspectRatio, .5);
    assert.equal(camera.camera.fov, 27);
    assert.equal(camera.camera.projectionOffset.y, -.2);
    assert.equal(camera.getPosition().z, 8);
    throw new Error('readback');
  });
  assert.throws(() => pick(view, .5, { x: .25, y: .75 }), /readback/);
  assert.equal(camera.getPosition().z, 3);
  assert.equal(camera.camera.fov, 42);
  assert.equal(camera.camera.projectionOffset.y, .1);
  assert.equal(camera.camera.aspectRatio, 4/3);
  assert.equal(camera.camera.aspectRatioMode, pc.ASPECT_AUTO);
});

test('the standalone review button keeps annotations separate from Agent drafts and confirms clearing', async t => {
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { runInNewContext } = require('node:vm');
  const filename = require.resolve('../src/renderer/preview/shot-note-editor.tsx');
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const zh = require('../src/renderer/i18n/dict/zh-CN/workspace.ts').default;
  const modules = {
    '../../shared/editor-framing': require('../src/shared/editor-framing.ts'),
    '../../shared/shot-notes': require('../src/shared/shot-notes.ts'),
    './review-targets': require('../src/renderer/preview/review-targets.ts'),
    '../components/ui/dialog': { Dialog: 'dialog', DialogContent: 'body', DialogDescription: 'p', DialogTitle: 'h3', DialogFooter: 'footer' },
    './shot-annotation': { Annotation: 'annotation', FilmSelectionMask: 'film-selection' },
    './note-image': require('../src/renderer/preview/note-image.ts'),
    './review-buffer': require('../src/renderer/preview/review-buffer.ts'),
    '../../shared/timeline-time': require('../dist/node/shared/timeline-time'),
    '../i18n/language': { useLanguage: () => ({ t: (key, args) =>
      key === 'note.readPrompt' ? zh[key].replace(/\{(\w+)\}/g, (_, name) => args[name]) :
      key === 'note.selecting' ? zh[key].replace('{partKey}', args.partKey) : key }) },
    '../components/ui/button': { Button: 'button' },
    '../components/ui/toast': { WindowToast: 'toast' },
    '../components/ui/popover': { Popover: 'popover', PopoverTrigger: 'trigger', PopoverContent: 'popup' },
    './note-time-field': { NoteTimeField: 'note-time' },
    './inline-note': { InlineNote: 'inline-note' },
    '../components/ui/switch': { Switch: 'switch' },
    '../components/shortcut-panel': { ShortcutPanel: 'shortcuts' },
    './note-content': require('../src/renderer/preview/note-content.ts'),
    './note-shortcuts': require('../src/renderer/preview/note-shortcuts.ts'),
    './note-composer-tools': { NoteComposerTools: 'tools' },
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: 'div' },
    '../agents/agent-references': require('../src/renderer/agents/agent-references.ts'),
    './shot-note': require('../src/renderer/preview/shot-note.ts'),
    '../../shared/project': require('../src/shared/project.ts')
  };
  const drafts = [], copies = [];
  const window = Object.assign(new EventTarget(), {
    HTMLIFrameElement: class {},
    studio: { prepareAgentDraft: async (...args) => drafts.push(args) }
  });
  const exports = {};
  let resizeComposer;
  runInNewContext(compiled.outputText, {
    ResizeObserver: class {
      constructor(update) { resizeComposer = update; }
      observe() {}
      disconnect() {}
    },
    getComputedStyle: () => ({ minHeight: '36px' }),
    exports, window, crypto, setTimeout, clearTimeout, navigator: { clipboard: { writeText: async txt => copies.push(txt) } },
    require: id => modules[id] ?? require(id) });
  global.window = window;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const project = { projectId: 'shift', name: '草地 "电台"', revision: 3, agent: 'Codex',
    modeling: { objects: [{ objectId: 'wheel', name: 'Wheel', parts: [{ key: 'paddle' }] }] } };
  const { nextSelection } = require('../src/shared/object-selection.ts');
  window.studio.selectTargets = async (id, incoming, mode) => {
    project.selectedTargets = nextSelection(project.selectedTargets ?? [], incoming, mode, () => false);
  };
  project.modeling.softboxes = [{ objectId: 'light', name: 'Light' }];
  project.modeling.objects.push({ objectId: 'body', name: 'Body', parts: [] });
  const camera = { name: 'Wheel closeup', id: 'c4', activeShot: frame.shot, view: {} };
  const sceneView = { target: [0, 1, 2], distance: 5, yaw: 20, pitch: 40 };
  const port = { read: () => sceneView, objectPoints: () => [[0, 0, 0], [2, 1, 1]], referenceParts: { getSnapshot: () => new Map() },
    pickShot: (view, aspect, point) => {
      assert.ok(view === camera.view || view === sceneView);
      assert.equal(aspect, 2);
      if (point.x === .05) return;
      if (point.x === .6) return { kind: 'object', id: 'body' };
      assert.equal(point.x, .35);
      return { kind: 'part', id: 'paddle', ownerId: 'wheel' };
    } };
  let note, jump, previewCameras, jumped, film, seekTime;
  const inputKeys = [];
  function Harness({ time, playing }) {
    note = exports.useShotNote({
      editableProject: playing ? undefined : project, sourceProject: project, camera, timeMs: time,
      aspect: 2, port, jumpRequest: jump, previewCameras, jumpToNote: item => { jumped = item; }, film,
      clock: { duration: 6000, seek: ms => { seekTime = ms; } }
    });
    if (film && !playing) {
      find(note.composer, el => {
        if (el.type === 'inline-note') inputKeys.push(el.key);
        return false;
      });
    }
    return null;
  }
  function find(node, predicate) {
    if (Array.isArray(node)) return node.map(n => find(n, predicate)).find(Boolean);
    if (!React.isValidElement(node)) return;
    return predicate(node) ? node.props : find(node.props.children, predicate);
  }
  const composer = () => note.composer;
  const inline = () => find(composer(), el => el.type === 'inline-note');
  const orderedTags = () => inline()?.parts.filter(p => typeof p !== 'string') ?? [];
  const text = () => inline().parts.filter(p => typeof p === 'string').join('');
  const control = key => find([note.dialog, note.header, note.panel, composer()],
    el => el.props.children === key || el.props['aria-label'] === key);
  const render = (time, playing = false) => React.act(async () => root.render(React.createElement(Harness, { time, playing })));
  const change = value => React.act(async () => inline().change([...orderedTags().filter(tag => !('mark' in tag)), ...(value ? [value] : [])]));
  const { shotNotesSchema } = require('../src/shared/shot-notes.ts');
  window.studio.saveShotNotes = async (id, revision, version, items) => {
    assert.equal(id, project.projectId);
    assert.equal(revision, project.revision);
    assert.equal(version, project.shotNotes?.version ?? 0);
    project.shotNotes = shotNotesSchema.parse({ version: version + 1, items });
    return project.shotNotes;
  };
  previewCameras = [camera, { ...camera, id: 'other' }];
  await render(5450);
  assert.equal(note.open, true, 'film opens with its composer ready');
  const pendingPicks = [];
  const surface = { pick: (frame, point) => new Promise(resolve => pendingPicks.push({ frame, point, resolve })) };
  port.noteSurface = {};
  await render(5450);
  assert.equal(note.viewSwitch, false);
  assert.equal(note.layer.props.scene, undefined);
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }));
  assert.equal(project.selectedTargets?.length ?? 0, 0);
  port.noteSurface = surface;
  await render(5450);
  const inspect = () => note.layer.props.inspect({ x: .35, y: .54 });
  inspect();
  assert.equal(pendingPicks[0].frame.cameraId, camera.id);
  await render(5500);
  await React.act(async () => pendingPicks.shift().resolve({ kind: 'object', id: 'body' }));
  assert.equal(project.selectedTargets?.length ?? 0, 0, 'discard a pick from an earlier frame');
  await render(5450);
  inspect();
  inspect();
  await React.act(async () => pendingPicks.pop().resolve({ kind: 'object', id: 'wheel' }));
  await React.act(async () => pendingPicks.pop().resolve({ kind: 'object', id: 'body' }));
  assert.equal(project.selectedTargets[0].objectId, 'wheel');
  await render(5450);
  assert.equal(note.layer.props.addToNote.anchor.x, .35, 'no mask is required to offer the note action');
  await React.act(async () => note.filmSelection.clear());
  delete port.noteSurface;
  await render(5450);
  const sizes = new Map();
  const inputBox = { offsetHeight: 36 };
  const bar = { parentElement: { style: { setProperty: sizes.set.bind(sizes), removeProperty: sizes.delete.bind(sizes) } },
    offsetHeight: 82, querySelector: () => inputBox };
  const release = composer().props.ref(bar);
  assert.equal(sizes.get('--note-film-inset'), '102px');
  inputBox.offsetHeight = 84;
  bar.offsetHeight = 130;
  resizeComposer();
  assert.equal(sizes.get('--note-film-inset'), '102px', 'wrapping text keeps the same framing');
  assert.equal(sizes.get('--note-clearance'), '142px');
  release();
  assert.equal(sizes.size, 0);
  const saveButton = () => control('note.saveBrief');
  assert.equal(saveButton().disabled, true);
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }));
  await render(5450);
  assert.equal(project.selectedTargets[0].objectId, 'wheel');
  assert.equal(note.layer.props.selected[0].id, 'wheel');
  assert.ok(control('note.emptyHint'));
  assert.ok(control('note.empty'));
  assert.equal(note.items.length, 0, 'an idle selection is not an MCP note');
  const escapePreview = async () => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    Object.defineProperty(event, 'target', { value: { closest: selector => selector === '.framing-preview' } });
    await React.act(async () => { window.dispatchEvent(event); });
    await render(5450);
    return event.defaultPrevented;
  };
  assert.equal(await escapePreview(), true);
  assert.equal(note.layer.props.selected.length, 0);
  assert.equal(orderedTags().length, 0);
  assert.equal(await escapePreview(), false, 'a separate press can return to the original view');
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }, true));
  await render(5450);
  assert.equal(note.layer.props.selected[0].id, 'paddle');
  previewCameras = undefined;
  await render(5450);
  assert.equal(project.selectedTargets[0].part, 'paddle');
  previewCameras = [camera];
  await render(5450);
  assert.equal(note.layer.props.selected[0].id, 'paddle');
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }, false, true));
  await render(5450);
  assert.equal(note.layer.props.selected.length, 2);
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }, true));
  await render(5450);
  assert.equal(note.layer.props.selected.length, 1);
  assert.equal(note.items.length, 0);
  await render(5450);
  assert.equal(orderedTags().length, 0);
  await React.act(async () => inline().focus());
  assert.equal(orderedTags().length, 0, 'focusing the field does not insert selected objects');
  assert.equal(project.shotNotes, undefined);
  assert.equal(saveButton().disabled, true);
  assert.equal(note.layer.props.referenced.length, 0);
  assert.equal(note.layer.props.addToNote.target.id, 'body');
  await React.act(async () => note.layer.props.addToNote.confirm());
  assert.equal(note.layer.props.addToNote, undefined);
  assert.equal(inline().caret.current, 1);
  await React.act(async () => composer().props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null }));
  assert.equal(note.layer.props.referenced.length, 1);
  assert.doesNotMatch(inline().renderTag(orderedTags()[0]).props.className, /border-dashed|bg-blue-600/);
  assert.equal(saveButton().disabled, false);
  await change('First angle');
  await React.act(async () => inline().blur());
  await render(5500);
  assert.equal(note.items.length, 0, 'blur and seeking do not publish an unsaved note');
  assert.equal(saveButton().disabled, true);
  await render(5450);
  assert.equal(text(), 'First angle');
  assert.equal(saveButton().disabled, false);
  await React.act(async () => control('note.saveBrief').onClick());
  assert.equal(project.shotNotes.items[0].comment, 'First angle');
  assert.equal(note.saved, true);
  assert.equal(saveButton().disabled, true);
  const pickNote = async item => {
    jump = { projectId: project.projectId, id: item.id };
    await render(item.timeMs);
  };
  assert.ok(control('note.creating'));
  const original = note.items[0];
  assert.equal(text(), '');
  assert.equal(note.activeNote, undefined);
  await change('Another idea');
  await React.act(async () => saveButton().onClick());
  assert.equal(note.items.length, 2);
  assert.notEqual(note.items[1].id, original.id);
  assert.equal(note.items[1].timeMs, original.timeMs);
  assert.equal(text(), '');
  await change('Unfinished draft');
  await pickNote(note.items[1]);
  assert.equal(text(), 'Another idea');
  assert.ok(find(composer(), el => el.props.className === 'note-number' && el.props.children === '#2'));
  const useTool = name => React.act(async () => find(composer(), el => el.type === 'tools').choose(name));
  const pointA = { x: .1, y: .2 }, pointB = { x: .6, y: .8 };
  for (const mark of [{ kind: 'line', from: pointA, to: pointB }, { kind: 'ellipse', from: pointA, to: pointB },
    { kind: 'text', from: pointA, text: '向左' }, { kind: 'brush', from: pointA, strokes: [[pointA, pointB], [pointB, pointA]] }]) {
    await useTool(mark.kind);
    await React.act(async () => note.layer.props.commit(mark));
  }
  await useTool('eraser');
  await React.act(async () => note.layer.props.erase(3, 0));
  assert.equal(note.layer.props.marks[3].strokes.length, 1);
  await React.act(async () => note.layer.props.erase(0));
  assert.deepEqual(Array.from(note.layer.props.marks, m => m.kind), ['ellipse', 'text', 'brush']);
  assert.equal(note.items[1].comment, 'Another idea');
  await change('Discard this edit');
  await React.act(async () => control('note.rangeToggle').onCheckedChange(true));
  const closeHint = () => find(composer(), el => el.props.label === 'note.closeEdit');
  assert.equal(closeHint().children.type, 'trigger');
  assert.equal(closeHint().children.props.render.props['aria-label'], 'note.closeEdit');
  assert.ok(control('note.saveChanges'));
  assert.equal(control('note.clearCurrent'), undefined);
  assert.equal(note.items[1].comment, 'Another idea');
  assert.equal(find(composer(), el => el.props['aria-label'] === 'note.delete'), undefined);
  await React.act(async () => control('preview.discardChanges').onClick());
  assert.equal(text(), 'Unfinished draft');
  assert.equal(note.activeNote, undefined);
  assert.equal(note.items[1].comment, 'Another idea');
  assert.equal(control('preview.discardChanges'), undefined);
  await pickNote(note.items[1]);
  assert.equal(text(), 'Another idea');
  assert.equal(note.interval, undefined);
  await change('Another idea updated');
  await React.act(async () => control('note.update').onClick());
  assert.equal(note.items[0].comment, 'First angle');
  assert.equal(note.items[1].comment, 'Another idea updated');
  assert.equal(text(), 'Unfinished draft');
  assert.equal(control('note.clearCurrent'), undefined);
  await React.act(async () => find(composer(), el => el.props['aria-label'] === 'note.close').onClick());
  await pickNote(note.items[1]);
  const deleteRow = async id => React.act(async () => find(find(note.panel, el => el.key === id).children,
    el => el.props['aria-label'] === 'note.delete').onClick());
  await deleteRow(note.items[1].id);
  assert.equal(note.items[0].id, original.id);
  assert.equal(note.items.length, 1);
  await pickNote(original);
  assert.equal(closeHint().children.props['aria-label'], 'note.closeEdit');
  assert.equal(control('note.saveChanges'), undefined);
  await React.act(async () => control('note.closeEdit').onClick());
  assert.equal(text(), '');
  await pickNote(original);
  await change('Updated text');
  assert.equal(control('note.update').disabled, false);
  assert.equal(note.items[0].comment, 'First angle');
  await change('First angle');
  assert.equal(control('note.update').disabled, true, 'reverting text restores the clean state');
  await React.act(async () => note.switchView('scene'));
  await render(5500);
  assert.equal(note.alternate, sceneView, 'seeking keeps the scene view');
  await render(5450);
  await React.act(async () => note.switchView('film'));
  assert.equal(text(), '', 'seeking to the same time does not edit an existing note');
  await React.act(async () => { await note.flush(); });
  camera.id = 'other';
  await render(5450);
  assert.equal(text(), '', 'notes from another camera stay off this frame');
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }));
  await render(5450);
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }, false, true));
  await render(5450);
  assert.equal(note.items.length, 1, 'two temporary references stay out of MCP');
  const summary = () => find(composer(), el => el.props['aria-label'] === 'note.adjustments');
  assert.equal(orderedTags().length, 0);
  assert.equal(summary(), undefined, 'references alone are not modifications');
  await React.act(async () => note.layer.props.addToNote.confirm());
  assert.deepEqual(Array.from(orderedTags(), tag => tag.id), ['wheel', 'body']);
  assert.equal(inline().caret.current, 2);
  assert.equal(note.layer.props.referenced.length, 2);
  assert.equal(summary(), undefined);
  assert.equal(note.items.length, 1, 'pinned references stay local until saved');
  await React.act(async () => inline().focus());
  assert.equal(orderedTags().length, 2, 'repeated focus is idempotent');
  await change('Second angle');
  assert.deepEqual(Array.from(note.layer.props.referenced, ref => ref.id), ['wheel', 'body']);
  await React.act(async () => saveButton().onClick());
  assert.equal(project.shotNotes.items[1].references.length, 2);
  await render(5450);
  assert.equal(note.layer.props.saved.length, 0);
  assert.equal(note.layer.props.referenced.length, 0);
  assert.equal(note.layer.props.selected.length, 0);
  assert.equal(orderedTags().length, 0);
  assert.equal(saveButton().disabled, true);
  previewCameras = undefined;
  await render(5450);
  assert.equal(note.reviewing, false);
  await React.act(async () => { await note.flush(); });
  assert.equal(project.shotNotes.items.length, 2, 'entering detailed editing keeps both comments');
  camera.id = 'c4';
  previewCameras = [camera, { ...camera, id: 'other' }];
  await render(5450);
  assert.equal(text(), '', 'opening the preview starts a new note');
  assert.equal(note.layer.props.selected.length, 0, 'submitted references stay deselected');
  const list = () => find(note.noteList, el => el.props['aria-label'] === 'note.list');
  assert.equal(list(), undefined, 'open panel hides the tab');
  assert.equal(note.panel.type, 'aside');
  assert.equal(find(note.panel, el => el.props.role === 'status'), undefined);
  await React.act(async () => control('note.copyReadPrompt').onClick());
  const prompt = copies.pop();
  assert.ok(prompt.includes(JSON.stringify(project.name)));
  assert.ok(prompt.includes('projectId 为 "shift"'));
  assert.match(prompt, /studio-annotation-review/);
  assert.match(prompt, /Skill 不可用或项目 ID 不匹配，请停止/);
  assert.ok(control('note.promptCopied'));
  const rows = find(note.panel, el => el.props.className?.includes('overscroll-contain')).children;
  assert.equal(rows.length, 2);
  const filterBy = key => React.act(async () => find(note.panel, el => el.key === key).onClick());
  const visibleRows = () => find(note.panel, el => el.props.className?.includes('overscroll-contain'))?.children ?? [];
  assert.equal(control('note.complete'), undefined);
  assert.equal(control('note.reopen'), undefined);
  const agentStatus = async completed => {
    project.shotNotes = { version: project.shotNotes.version + 1,
      items: project.shotNotes.items.map((item, i) => i ? item : { ...item, completed }) };
    await render(5450);
  };
  project.shotNotes.items[0].number = 7;
  await agentStatus(true);
  assert.equal(project.shotNotes.items[0].completed, true);
  assert.equal(visibleRows().length, 1);
  assert.ok(find(visibleRows(), el => el.props.className === 'note-number' && el.props.children === '#2'), 'filtering keeps the original number');
  assert.equal(note.items.length, 2);
  assert.ok(control('note.copyReadPrompt'));
  assert.ok(control('note.clearPending'));
  await filterBy('completed');
  assert.equal(control('note.copyReadPrompt'), undefined);
  assert.ok(control('note.clearCompleted'));
  assert.equal(visibleRows()[0].key, rows[0].key);
  await filterBy('all');
  assert.equal(control('note.copyReadPrompt'), undefined);
  assert.ok(control('note.clearAll'));
  assert.equal(visibleRows().length, 2);
  const originalNote = note.items[0];
  await pickNote(originalNote);
  assert.equal(note.items[0].completed, true);
  await change('Edited after completion');
  await React.act(async () => control('note.update').onClick());
  assert.equal(project.shotNotes.items[0].completed, false);
  assert.equal(project.shotNotes.items[0].id, originalNote.id);
  assert.equal(project.shotNotes.items[0].number, 7);
  await filterBy('completed');
  assert.ok(control('note.noCompleted'));
  assert.equal(control('note.emptyHint'), undefined);
  await filterBy('pending');
  assert.equal(visibleRows().length, 2);
  await React.act(async () => visibleRows()[0].props.children[0].props.onClick());
  assert.equal(jumped.id, rows[0].key);
  assert.equal(list(), undefined, 'open panel hides the tab');
  let finishClose, finishOpen;
  let slide = new Promise(resolve => { finishClose = resolve; });
  note.drawerRef.current = { getAnimations: () => [{ transitionProperty: 'margin-right', finished: slide }] };
  await React.act(async () => control('common.close').onClick());
  assert.equal(note.layer.props.resizing, true);
  assert.equal(list()['aria-expanded'], false);
  assert.equal(note.panel.props.inert, true);
  assert.equal(note.panelOpen, false);
  assert.equal(list().children[1].props.children, 2);
  assert.match(list().children[1].props.className, /bg-blue-100 text-blue-700/);
  const tabPosition = list().className;
  assert.match(tabPosition, /inset-y-0 right-full.*my-auto h-fit/);
  assert.equal(list().style?.right, undefined, 'the tab follows its container without a separate width calculation');
  slide = new Promise(resolve => { finishOpen = resolve; });
  await React.act(async () => list().onClick());
  await React.act(async () => finishClose());
  assert.equal(note.layer.props.resizing, true, 'reversing the transition keeps selection hidden');
  await React.act(async () => finishOpen());
  assert.equal(note.layer.props.resizing, false);
  note.drawerRef.current = null;
  assert.equal(list(), undefined);
  assert.equal(note.panel.type, 'aside');
  assert.equal(note.panel.props.inert, false);
  assert.equal(note.panelOpen, true);
  await pickNote(jumped);
  assert.equal(text(), 'Edited after completion');
  await React.act(async () => control('note.delete').onClick());
  await React.act(async () => { await note.flush(); });
  assert.equal(project.shotNotes.items.length, 1, 'clear current leaves the other note intact');
  assert.equal(text(), '');
  await agentStatus(true);
  const completedNote = note.items[0];
  await change('pending only');
  await React.act(async () => saveButton().onClick());
  await React.act(async () => control('note.clearPending').onClick());
  await React.act(async () => find(note.dialog, el => el.props.variant === 'destructive').onClick());
  assert.equal(note.items.length, 1);
  assert.deepEqual(note.items[0], completedNote);
  await filterBy('completed');
  await React.act(async () => control('note.clearCompleted').onClick());
  assert.ok(control('note.clearHint'));
  const clear = find(note.dialog, el => el.props.variant === 'destructive');
  await React.act(async () => clear.onClick());
  await filterBy('pending');
  assert.equal(note.open, true);
  assert.equal(text(), '');
  assert.equal(project.shotNotes.items.length, 0);
  // Keep the same hook mounted while crossing playback, mode changes and persisted edits.
  const { adjustmentHistory } = require('../src/renderer/preview/adjustment-history.ts');
  const history = adjustmentHistory();
  film = { history, pending: [], saved() {}, reset() {}, review() {}, clearDraft: () => () => {} };
  const replay = async action => {
    let at;
    await React.act(async () => { at = await history.restore(action); });
    if (at !== undefined) await render(at);
    return at;
  };
  await render(5450);
  await React.act(async () => control('note.rangeToggle').onCheckedChange(true));
  assert.ok(control('note.start'));
  await replay('undo');
  assert.equal(control('note.start'), undefined);
  await replay('redo');
  assert.ok(control('note.start'));
  await replay('undo');
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }));
  await render(5450);
  await React.act(async () => note.layer.props.addToNote.confirm());
  assert.equal(orderedTags().length, 1);
  await replay('undo');
  assert.equal(orderedTags().length, 0);
  await replay('redo');
  assert.equal(orderedTags()[0].id, 'body');
  await replay('undo');
  project.webScene = { cameraSpace: '2d', camera: 'studio', objects: [] };
  port.noteSurface = { freeView: false };
  await render(5450);
  await React.act(async () => note.plane.enter());
  await React.act(async () => note.layer.props.panCanvas(.25, -.125));
  await useTool('box');
  await React.act(async () => note.layer.props.commit({ kind: 'box', from: pointA, to: pointB }));
  await change('Keep text');
  await React.act(async () => saveButton().onClick());
  assert.equal(history.undoLabel, 'note.saveBrief');
  assert.deepEqual(note.items[0].canvasPan, { x: .25, y: -.125 });
  await React.act(async () => note.resetView());
  await render(5450, true);
  previewCameras = undefined;
  await render(5450);
  previewCameras = [camera];
  await render(5600);
  assert.equal(await replay('undo'), 5450);
  assert.equal(note.plane.canvasPan.x, .25, 'undo restores the same framing as the drawing');
  await React.act(async () => note.resetView());
  delete port.noteSurface;
  delete project.webScene;
  await render(5450);
  assert.equal(text(), 'Keep text');
  assert.equal(note.items.length, 0);
  assert.equal(note.layer.props.marks.length, 1);
  await replay('undo');
  assert.equal(note.layer.props.marks.length, 0);
  assert.equal(text(), 'Keep text');
  await replay('redo');
  await replay('redo');
  assert.equal(note.items.length, 1);
  await pickNote(note.items[0]);
  await change('Updated');
  await React.act(async () => control('note.update').onClick());
  await agentStatus(true);
  await replay('undo');
  assert.equal(note.items[0].comment, 'Keep text');
  assert.equal(note.items[0].completed, true);
  await replay('redo');
  assert.equal(note.items[0].comment, 'Updated');
  if (control('note.closeEdit')) await React.act(async () => control('note.closeEdit').onClick());
  await change('Another note');
  await React.act(async () => saveButton().onClick());
  await filterBy('all');
  const both = note.items;
  assert.equal(both.length, 2);
  await React.act(async () => control('note.clearAll').onClick());
  await React.act(async () => find(note.dialog, el => el.props.variant === 'destructive').onClick());
  assert.equal(note.items.length, 0);
  const saveNotes = window.studio.saveShotNotes;
  window.studio.saveShotNotes = async () => { throw Error('conflict'); };
  assert.equal(await replay('undo'), undefined);
  assert.equal(history.undoLabel, 'note.clear');
  assert.equal(note.items.length, 0);
  window.studio.saveShotNotes = saveNotes;
  await replay('undo');
  assert.deepEqual(note.items, both);
  await replay('redo');
  assert.equal(note.items.length, 0);
  await filterBy('pending');
  film = undefined;
  await render(5450);
  await React.act(async () => find(composer(), el => el.type === 'tools').choose('box'));
  await React.act(async () => note.layer.props.commit({ kind: 'box', from: { x: .1, y: .2 }, to: { x: .4, y: .6 } }));
  assert.equal(note.items.length, 0, 'a drawing alone does not create a cue');
  film = { pending: [], saved() {}, reset() {}, review() {} };
  await render(5450);
  await React.act(async () => { assert.equal(note.prepareTimeChange(), false); });
  assert.equal(note.alert, undefined);
  assert.equal(note.lockToast.type, 'toast');
  assert.equal(note.lockToast.props.children[0], 'note.timeLocked');
  assert.ok(find(note.lockToast, el => el.props.children === 'preview.clearInk'));
  await React.act(async () => note.lockToast.props.onClose());
  assert.ok(!note.lockToast);
  assert.equal(note.layer.props.marks.length, 1);
  const clearInk = async () => {
    assert.equal(note.viewLocked, true);
    assert.equal(note.layer.props.inkLock.hint, 'preview.inkLockHint');
    assert.equal(note.layer.props.inkLock.clearLabel, 'preview.clearInk');
    await React.act(async () => note.resetTool());
    const layer = () => note.explore(sceneView, () => {});
    await React.act(async () => find(layer(), el => el.type === 'annotation').blocked());
    assert.equal(note.lockToast.props.children[0], 'preview.inkLocked');
    await React.act(async () => find(note.lockToast, el => el.props.children === 'preview.clearInk').onClick());
    assert.equal(note.viewLocked, false);
    assert.equal(note.layer.props.inkLock, undefined);
    assert.equal(note.layer.props.marks.length, 0);
  };
  await clearInk();
  await React.act(async () => note.setExploring(true));
  assert.equal(inline().context, 'view');
  await React.act(async () => note.setExploring(false));
  assert.notEqual(inline().context, 'view');
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }));
  await render(5450);
  assert.ok(note.layer.props.addToNote);
  assert.equal(note.selectionPulseId, 'body');
  const centerSelection = t.mock.fn();
  const normalLayer = find(note.explore(sceneView, assert.fail, 'locked', centerSelection), el => el.type === 'annotation');
  assert.equal(normalLayer.addToNote.locateLabel, 'preview.observe');
  await React.act(async () => normalLayer.addToNote.locate(800, 400));
  assert.deepEqual(centerSelection.mock.calls[0].arguments[0].target, [1, .5, .5]);
  const stop = t.mock.fn();
  const observing = find(note.explore(sceneView, assert.fail, 'orbit', centerSelection, stop), el => el.type === 'annotation');
  assert.equal(observing.addToNote.observing, true);
  assert.equal(observing.addToNote.observingLabel, 'preview.observing');
  observing.addToNote.locate(800, 400);
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(centerSelection.mock.callCount(), 1);
  assert.equal(project.selectedTargets[0].objectId, 'body');
  assert.equal(orderedTags().length, 0);
  await React.act(async () => { assert.equal(note.prepareTimeChange(), true); });
  await render(5450);
  assert.equal(orderedTags().length, 0);
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }));
  await render(5450);
  await React.act(async () => note.layer.props.addToNote.confirm());
  assert.equal(note.selectionPulseId, undefined);
  assert.equal(note.viewLocked, false);
  await React.act(async () => { assert.equal(note.prepareTimeChange(), true); });
  await render(5500);
  assert.equal(orderedTags()[0].id, 'body');
  assert.equal(composer().props['data-compact'], undefined);
  await change('入场');
  await render(5600, true);
  assert.equal(text(), '入场');
  await render(5700);
  assert.equal(orderedTags()[0].id, 'body');
  assert.equal(text(), '入场');
  await React.act(async () => inline().renderTag(orderedTags()[0]).props.onClick());
  await render(5450);
  assert.equal(text(), '入场');
  assert.equal(orderedTags().length, 0);
  await change('');
  await useTool('box');
  await React.act(async () => note.layer.props.commit({ kind: 'box', from: { x: .1, y: .2 }, to: { x: .4, y: .6 } }));
  assert.equal(note.layer.props.inkEdit, undefined);
  const box = note.layer.props.marks[0];
  await React.act(async () => note.layer.props.erase(0));
  assert.equal(note.layer.props.marks.length, 1, 'only the eraser can remove the drawing');
  await useTool('eraser');
  await React.act(async () => note.layer.props.erase(0));
  assert.equal(note.layer.props.marks.length, 0);
  await useTool('box');
  await React.act(async () => note.layer.props.commit(box));
  assert.equal(saveButton().disabled, false);
  await React.act(async () => control('note.rangeToggle').onCheckedChange(true));
  assert.equal(note.interval.startMs, 5450);
  assert.equal(note.interval.endMs, 5850);
  assert.equal(control('note.start').ms, 5450);
  await React.act(async () => control('note.rangeToggle').onCheckedChange(false));
  assert.equal(note.interval, undefined);
  assert.equal(control('note.start'), undefined);
  assert.equal(control('note.end'), undefined);
  assert.equal(orderedTags()[0].mark.kind, 'box');
  await React.act(async () => control('note.rangeToggle').onCheckedChange(true));
  assert.equal(note.interval.startMs, 5450);
  assert.equal(control('note.end').max, 6000);
  await React.act(async () => control('note.end').commit(6000));
  const persist = window.studio.saveShotNotes;
  window.studio.saveShotNotes = async () => { throw Error('write failed'); };
  await React.act(async () => saveButton().onClick());
  assert.equal(note.items.length, 0, 'failed saves do not add a marker');
  assert.equal(saveButton().disabled, false, 'the drawing remains available to retry');
  window.studio.saveShotNotes = persist;
  await React.act(async () => saveButton().onClick());
  assert.equal(note.items.length, 1);
  assert.equal(note.items[0].mark.kind, 'box');
  assert.equal(note.items[0].endMs, 6000);
  await pickNote(note.items[0]);
  await React.act(async () => control('note.rangeToggle').onCheckedChange(false));
  await React.act(async () => control('note.update').onClick());
  await pickNote(note.items[0]);
  const previousSeek = seekTime;
  await React.act(async () => control('timeline.playhead').commit(5500));
  assert.equal(seekTime, previousSeek, 'a saved drawing cannot be retimed to another frame');
  assert.equal(note.lockToast.props.children[0], 'note.timeLocked');
  await React.act(async () => note.lockToast.props.onClose());
  await React.act(async () => { assert.equal(note.prepareTimeChange(), true, 'timeline browsing is still allowed'); });
  await React.act(async () => control('note.rangeToggle').onCheckedChange(true));
  await React.act(async () => control('note.end').commit(6000));
  assert.equal(note.items[0].timeMs, 5450);
  assert.equal(note.items[0].endMs, 6000);
  await render(5500);
  assert.equal(note.interval, undefined);
  await render(5450);
  assert.equal(note.interval, undefined);
  await pickNote(note.items[0]);
  assert.equal(note.interval.endMs, 6000);
  await change('Temporary note');
  await clearInk();
  assert.equal(text(), 'Temporary note');

  await React.act(async () => control('preview.discardChanges').onClick());
  assert.equal(text(), '');
  assert.equal(note.items[0].mark.kind, 'box');
  await pickNote(note.items[0]);
  assert.equal(note.viewLocked, true);
  assert.equal(control('note.update').disabled, true);
  await React.act(async () => control('note.delete').onClick());
  assert.equal(note.items.length, 0);
  await React.act(async () => inline().focus());
  assert.equal(composer().props['data-compact'], undefined);
  await React.act(async () => find(composer(), el => el.props['aria-label'] === 'note.close').onClick());
  assert.equal(composer().props['data-compact'], true);
  await change('Discard this new note');
  await React.act(async () => find(composer(), el => el.props['aria-label'] === 'note.close').onClick());
  assert.equal(text(), '');
  assert.equal(composer().props['data-compact'], true);
  assert.equal(note.items.length, 0);
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }));
  await render(5450);
  await React.act(async () => note.layer.props.addToNote.confirm());
  await React.act(async () => inline().change([orderedTags()[0], '在']));
  inline().caret.current = 2;
  await React.act(async () => inline().blur());
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }));
  await render(5450);
  assert.ok(note.layer.props.addToNote);
  assert.deepEqual(Array.from(inline().parts, p => typeof p === 'string' ? p : p.id), ['wheel', '在']);
  assert.equal(inline().caret.current, 2, 'preview does not advance the saved caret');
  await React.act(async () => note.layer.props.addToNote.confirm());
  assert.deepEqual(Array.from(inline().parts, p => typeof p === 'string' ? p : p.id), ['wheel', '在', 'body']);
  assert.equal(inline().caret.current, 3);
  await React.act(async () => inline().change([...inline().parts, '旁边']));
  inline().caret.current = 5;
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }, false, false));
  await render(5450);
  assert.equal(note.layer.props.referenced.length, 2, 're-selecting a mentioned object only previews the new occurrence');
  await React.act(async () => note.layer.props.addToNote.confirm());
  assert.equal(note.layer.props.referenced.length, 3);
  await React.act(async () => inline().change([...inline().parts, '转动']));
  assert.equal(note.layer.props.referenced.length, 3);
  await React.act(async () => saveButton().onClick());
  assert.deepEqual(note.items[0].content, [{ reference: 0 }, '在', { reference: 1 }, '旁边', { reference: 2 }, '转动']);
  await pickNote(note.items[0]);
  assert.deepEqual(Array.from(orderedTags(), ref => ref.id), ['wheel', 'body', 'wheel']);
  await React.act(async () => inline().renderTag(orderedTags()[0]).props.onClick());
  assert.deepEqual(Array.from(orderedTags(), ref => ref.id), ['body', 'wheel']);
  await React.act(async () => control('note.delete').onClick());
  await render(5450);
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }));
  await render(5450);
  await useTool('eraser');
  await React.act(async () => note.layer.props.eraseTarget(note.layer.props.selected[0], false));
  await render(5450);
  assert.equal(orderedTags().length, 0);
  await useTool('eraser');
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }));
  await render(5450);
  await React.act(async () => note.layer.props.addToNote.confirm());
  await change('保留文字');
  await useTool('eraser');
  await React.act(async () => note.layer.props.eraseTarget(orderedTags()[0], true));
  await render(5450);
  assert.equal(orderedTags().length, 0);
  assert.equal(text(), '保留文字');
  await useTool('eraser');
  await change('让靠近');
  await React.act(async () => composer().props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null }));
  assert.equal(composer().props['data-compact'], undefined);
  inline().caret.current = 1;
  await React.act(async () => note.layer.props.inspect({ x: .35, y: .54 }, false, false));
  await render(5450);
  await React.act(async () => note.layer.props.inspect({ x: .6, y: .54 }, false, false));
  await render(5450);
  assert.equal(text(), '让靠近');
  await React.act(async () => note.layer.props.addToNote.confirm());
  assert.deepEqual(Array.from(inline().parts, p => typeof p === 'string' ? p : p.id), ['让', 'body', '靠近']);
  await React.act(async () => find(composer(), el => el.props['aria-label'] === 'note.close').onClick());
  await change('让@靠近');
  const mentions = () => find(composer(), el => el.type === 'tools');
  inline().caret.current = 2;
  const anchor = {};
  await React.act(async () => inline().mention(anchor));
  assert.equal(mentions().mention, anchor);
  assert.deepEqual(Array.from(mentions().choices, ref => ref.id).sort(), ['body', 'wheel']);
  assert.equal(text(), '让@靠近');
  await React.act(async () => mentions().insert(mentions().choices.find(ref => ref.id === 'wheel')));
  await render(5450);
  assert.equal(text(), '让靠近');
  await React.act(async () => mentions().open(false));
  assert.equal(note.layer.props.referenced.length, 1);
  assert.equal(inline().caret.current, 2);
  inline().caret.current = 4;
  await React.act(async () => mentions().insert(mentions().choices.find(ref => ref.id === 'body')));
  await render(5450);
  assert.equal(note.layer.props.referenced.length, 2);
  assert.equal(inline().caret.current, 5);
  await React.act(async () => saveButton().onClick());
  const related = note.items[0];
  assert.deepEqual(related.content, ['让', { reference: 0 }, '靠近', { reference: 1 }]);
  await pickNote(related);
  assert.deepEqual(Array.from(inline().parts, p => typeof p === 'string' ? p : p.id), ['让', 'wheel', '靠近', 'body']);
  await React.act(async () => control('note.delete').onClick());
  assert.equal(note.items.length, 0);
  const gesture = { kind: 'position', objectId: 'wheel', name: 'Wheel', timeMs: 5450, from: [0, 1, 0], to: [1, 1, 0] };
  const framing = { kind: 'framing', cameraId: camera.id, timeMs: 5450, from: { ...sceneView, yaw: 0 }, to: sceneView };
  film = { pending: [gesture, framing], view: sceneView, review(view) { film.view = view; },
    reset() { film.pending = []; film.view = undefined; }, saved() { film.reset(); } };
  await render(5450);
  inputKeys.length = 0;
  for (const ms of [5451, 5452, 5453, 5450]) await render(ms);
  assert.ok(inputKeys.length >= 4);
  assert.equal(new Set(inputKeys).size, 1, 'scrubbing keeps the input and its hint mounted');
  assert.equal(composer().props['data-compact'], true);
  assert.equal(summary(), undefined);
  await React.act(async () => inline().focus());
  assert.equal(composer().props['data-compact'], undefined);
  assert.equal(control('note.framing'), undefined);
  assert.equal(control('note.saveBrief').disabled, false);
  assert.equal(note.items.length, 0);
  await React.act(async () => control('note.saveBrief').onClick());
  assert.deepEqual(note.items[0].adjustments, [gesture, framing], 'the temporary view is saved without a badge');
  await agentStatus(true);
  const retimedNote = note.items[0];
  await pickNote(retimedNote);
  await change('Unsaved text');
  const headerFields = composer().props.children[0].props.children.filter(React.isValidElement);
  const fieldKeys = headerFields.map(el => el.key).filter(key => key != null);
  assert.equal(new Set(fieldKeys).size, fieldKeys.length, 'time and unsaved changes popup must have distinct keys');
  assert.equal(headerFields.filter(el => el.type === 'note-time').length, 1);
  await React.act(async () => control('timeline.playhead').commit(5500));
  await render(seekTime);
  assert.equal(note.items[0].timeMs, 5500);
  assert.equal(note.items[0].id, retimedNote.id);
  assert.equal(note.items[0].completed, false, 'moving the note reopens it for the Agent');
  assert.equal(note.items[0].comment, retimedNote.comment);
  assert.equal(text(), 'Unsaved text');
  await React.act(async () => control('timeline.playhead').commit(5450));
  await render(seekTime);
  await change('');
  assert.equal(control('note.update').disabled, true);
  await pickNote(note.items[0]);
  await React.act(async () => control('note.delete').onClick());
  assert.equal(note.items.length, 0);
  let located;
  const layer3d = find(note.explore(sceneView, v => { located = v; }), el => el.type === 'annotation');
  await React.act(async () => layer3d.locate({ x: .6, y: .4 }, 800, 400));
  assert.deepEqual(located.target, [1, .5, .5]);
  assert.equal(project.selectedTargets[0].objectId, 'body');
  await React.act(async () => layer3d.inspect({ x: .05, y: .4 }));
  film = undefined;
  previewCameras = undefined;
  await render(5450);
  const tools = () => find(composer(), el => el.type === 'tools');
  const choose = tool => React.act(async () => tools().choose(tool));
  const escape = () => React.act(async () => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })); });
  const openReview = () => React.act(async () => note.entry.props.onClick());
  assert.equal(note.open, false);
  assert.ok(!note.layer);
  await openReview();
  assert.equal(tools().tool, undefined);
  assert.equal(note.layer.props.textLabel, 'note.typeHint');
  assert.equal(note.layer.props.selected.length, 0);
  const shortcut = (code, flags = {}, target) => React.act(async () => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { code, ...flags });
    if (target) Object.defineProperty(event, 'target', { value: target });
    window.dispatchEvent(event);
  });
  for (const [code, kind] of [['KeyI', 'line'], ['KeyO', 'ellipse'], ['KeyT', 'text'], ['KeyX', 'eraser'], ['KeyF', 'box'], ['KeyL', 'arrow'], ['KeyB', 'brush']]) {
    await shortcut(code);
    assert.equal(tools().tool, kind);
  }
  for (const flags of [{ repeat: true }, { isComposing: true }, { metaKey: true }, { ctrlKey: true }]) await shortcut('KeyF', flags);
  await shortcut('KeyF', {}, { isContentEditable: true });
  await shortcut('KeyF', {}, { closest: selector => selector.includes('input') });
  assert.equal(tools().tool, 'brush');
  await shortcut('KeyB');
  assert.equal(tools().tool, undefined);
  const mentionObject = id => React.act(async () => tools().insert(tools().choices.find(ref => ref.id === id)));
  assert.equal(note.header.type, 'header');
  const viewSwitch = note.header.props.children[0];
  assert.equal(viewSwitch.props['aria-label'], 'preview.viewMode');
  assert.equal(find(viewSwitch, el => el.props.children === 'note.film'), control('note.film'));
  assert.equal(find(viewSwitch, el => el.props.children === 'note.scene'), control('note.scene'));
  assert.ok(find(note.header, el => el.type === 'shortcuts').reviewing);
  assert.equal(find(note.header, el => el.props['aria-label'] === 'note.close'), control('note.close'));
  assert.doesNotMatch(composer().props.className, /flex-col|flex-wrap|absolute/);
  assert.equal(find(tools().children, el => el.type === 'inline-note'), inline(), 'the editor sits inside the toolbar');
  assert.ok(!control('note.remark'), 'no fixed text prefix');
  assert.equal(inline().disabled, false, 'the text row remains editable during selection');
  await mentionObject('wheel');
  assert.equal(note.layer.props.selected.at(-1)?.id, 'wheel');
  assert.equal(note.layer.props.marks.length, 0);
  assert.equal(tools().targets[0].id, 'wheel');
  await choose('box');
  assert.equal(tools().tool, 'box');
  let focused = true;
  const trigger = { closest: selector => selector === 'button[data-note-tool]' ? trigger : null, blur: () => { focused = false; } };
  const exitTool = Object.assign(new Event('keydown'), { key: 'Escape' });
  Object.defineProperty(exitTool, 'target', { value: trigger });
  await React.act(async () => { window.dispatchEvent(exitTool); });
  assert.equal(focused, false, 'Escape clears focus left on a tool button');
  assert.equal(tools().tool, undefined);
  assert.equal(tools().targets.length, 1);
  await mentionObject('body');
  assert.equal(note.layer.props.selected.length, 2);
  await mentionObject('wheel');
  assert.equal(tools().targets.length, 3);
  assert.equal(project.selectedTargets.length, 2, 'repeated mentions do not duplicate the scene selection');
  const removeTag = tag => React.act(async () => inline().renderTag(tag).props.onClick());
  await removeTag(tools().targets[0]);
  assert.deepEqual(Array.from(orderedTags(), ref => ref.id), ['body', 'wheel']);
  await removeTag(tools().targets[1]);
  assert.equal(note.layer.props.selected.length, 1);
  assert.equal(note.layer.props.selected[0].id, 'body');
  await removeTag(tools().targets[0]);
  assert.equal(note.layer.props.selected.length, 0);
  await React.act(async () => tools().insert(note.layer.props.describe({ kind: 'part', ownerId: 'wheel', id: 'paddle' }, true)));
  assert.equal(tools().targets[0].id, 'paddle');
  assert.equal(control('note.codex'), undefined);
  for (const key of ['note.save', 'note.clearText', 'note.list', 'note.start', 'note.end', 'note.scope', 'note.update']) {
    assert.equal(control(key), undefined);
  }
  assert.ok(control('note.agentHint'));
  assert.ok(!find(composer(), el => el.props.children?.[1] === '0:05.45'));
  const click = key => React.act(async () => control(key).onClick());
  const commit = value => React.act(async () => note.layer.props.commit(value));
  const from = { x: .05, y: .54 }, to = { x: .9, y: .2 };
  await change('Turn');
  await change('Turn only this paddle');
  assert.equal(note.items.length, 1);
  assert.equal(note.activeNote, note.items[0].id);
  await render(5600);
  const first = project.shotNotes.items[0];
  assert.equal(first.timeMs, 5450);
  assert.equal(first.comment, 'Turn only this paddle');
  assert.equal(first.shot.id, frame.shot.id);
  assert.equal(first.reference.id, 'paddle');
  assert.equal(first.startMs, undefined);
  assert.equal(first.endMs, undefined);
  assert.equal(text(), '');
  assert.equal(tools().targets.length, 0);
  assert.equal(tools().tool, undefined);
  await change('Move together');
  await mentionObject('wheel');
  await mentionObject('body');
  assert.equal(project.shotNotes.items.length, 2);
  assert.equal(project.shotNotes.items[1].references.length, 2);
  assert.deepEqual(Array.from(tools().choices, ref => ref.id).sort(), ['body', 'wheel']);
  // Previously stored camera references still round-trip outside the @ menu.
  const cameraRef = { kind: 'camera', id: 'c4', name: '4 · paddle' };
  await React.act(async () => tools().insert(cameraRef));
  assert.equal(tools().targets.length, 3);
  assert.equal(note.layer.props.selected.length, 2);
  assert.equal(project.shotNotes.items[1].references[2].kind, 'camera');
  await choose('box');
  await commit({ kind: 'box', from, to });
  await React.act(async () => note.setSceneAspect(3));
  assert.equal(note.viewportAspect, 2);
  await click('note.scene');
  assert.equal(note.viewportAspect, 3);
  assert.equal(note.alternate, sceneView);
  await choose('brush');
  await React.act(async () => note.layer.props.navigate({ ...sceneView, pitch: 65 }));
  assert.equal(note.alternate, sceneView);
  await commit({ kind: 'brush', from, strokes: [[from, to], [to, from]] });
  await choose('eraser');
  await React.act(async () => note.layer.props.erase(0, 1));
  assert.equal(note.layer.props.marks.at(-1).strokes.length, 1);
  await click('note.film');
  await choose('arrow');
  await commit({ kind: 'arrow', from, to });
  const second = project.shotNotes.items[1];
  assert.equal(second.timeMs, 5600);
  assert.deepEqual(Array.from(second.annotations, d => d.mark.kind), ['box', 'brush', 'arrow']);
  assert.equal(second.annotations[1].guide.kind, 'scene');
  assert.equal(second.annotations[1].guide.aspect, 3);
  assert.equal(note.viewportAspect, 2);
  assert.equal(note.layer.props.marks.length, 2);
  await render(5700, true);
  assert.equal(tools().disabled, true);
  assert.ok(control('note.instruction'));
  assert.equal(note.reviewing, true);
  assert.equal(note.open, false);
  assert.ok(!find(composer(), el => el.props.children?.[1] === '0:05.70'));
  await render(5450);
  assert.equal(text(), first.comment);
  assert.equal(note.activeNote, first.id);
  assert.equal(tools().targets[0].id, 'paddle');
  await change('Turn faster');
  await React.act(async () => inline().blur());
  assert.equal(project.shotNotes.items[0].id, first.id);
  assert.equal(project.shotNotes.items[0].comment, 'Turn faster');
  assert.equal(project.shotNotes.items.length, 2);
  camera.id = 'different-preview';
  await render(5600);
  assert.equal(text(), 'Move together', 'an exact time restores the text even when the preview camera changes');
  camera.id = 'c4';
  jump = { id: second.id, projectId: project.projectId };
  await render(5600);
  assert.equal(note.activeNote, second.id);
  assert.equal(text(), 'Move together');
  assert.equal(tools().targets.length, 3);
  await click('note.scene');
  assert.equal(note.layer.props.marks[0].kind, 'brush');
  await click('note.film');
  if (tools().tool !== 'eraser') await choose('eraser');
  await React.act(async () => note.layer.props.erase(0));
  assert.equal(project.shotNotes.items[1].annotations.length, 2);
  await render(5450);
  await change('');
  assert.equal(note.items[0].reference.id, 'paddle');
  await escape();
  assert.equal(project.shotNotes.items.length, 1);
  assert.equal(project.shotNotes.items[0].id, second.id);
  await render(5800);
  await choose('box');
  await commit({ kind: 'box', from, to });
  assert.equal(project.shotNotes.items[1].timeMs, 5800);
  assert.equal(project.shotNotes.items[1].comment, '');
  await choose('arrow');
  await commit({ kind: 'arrow', from, to });
  await change('移到这');
  await render(5850);
  assert.deepEqual(project.shotNotes.items[1].content, [{ drawing: 0 }, { drawing: 1 }, '移到这']);
  await render(5800);
  assert.ok(!control('note.remark'), 'no fixed prefix alongside text and tags');
  assert.equal(text(), '移到这', 'only user text is saved');
  assert.equal(orderedTags()[1].mark.kind, 'arrow');
  if (tools().tool !== 'eraser') await choose('eraser');
  await React.act(async () => note.layer.props.erase(0));
  assert.deepEqual(project.shotNotes.items[1].content, [{ drawing: 0 }, '移到这']);
  await change('');
  assert.equal(orderedTags().length, 1);
  if (tools().tool !== 'eraser') await choose('eraser');
  await React.act(async () => note.layer.props.erase(0));
  await React.act(async () => inline().blur());
  assert.equal(project.shotNotes.items.length, 1);
  await change('One more');
  await click('note.close');
  assert.ok(control('note.exitHint'));
  assert.equal(control('note.keepExit'), undefined);
  await click('note.cancel');
  assert.equal(project.shotNotes.items.length, 2);
  assert.equal(text(), 'One more');
  const save = window.studio.saveShotNotes;
  window.studio.saveShotNotes = async () => { throw new Error('conflict'); };
  await click('note.close');
  await click('note.clearExit');
  assert.equal(note.reviewing, true);
  assert.ok(control('note.saveFailed'));
  window.studio.saveShotNotes = save;
  await click('note.close');
  await click('note.clearExit');
  assert.equal(project.shotNotes.items.length, 0);
  assert.equal(note.reviewing, false);
  assert.equal(drafts.length, 0);
  assert.equal(copies.length, 0);
  await openReview();
  assert.equal(text(), '');
  assert.equal(tools().targets.length, 0);
  assert.equal(note.layer.props.marks.length, 0);
  project.shotNotes = { version: project.shotNotes.version + 1, items: [
    { ...first, id: 'old', revision: 1, comment: 'First', content: undefined },
    { ...first, id: 'recent', revision: 2, comment: 'Most recent', content: undefined }
  ] };
  await render(5700);
  await render(5450);
  assert.equal(text(), 'Most recent');
  jump = { id: 'old', projectId: project.projectId };
  await render(5450);
  assert.equal(text(), 'First');
});

test('rapid typing and seeks serialize writes and exiting cannot resurrect a pending annotation', async () => {
  const { reviewBuffer } = require('../src/renderer/preview/review-buffer.ts');
  const calls = [];
  const first = Promise.withResolvers();
  const buffer = reviewBuffer(undefined, async (revision, version, items) => {
    calls.push([revision, version, items.map(n => n.timeMs)]);
    if (version === 0) await first.promise;
    return { version: version + 1, items };
  });
  buffer.change(4, [{ timeMs: 100 }], false);
  buffer.change(4, [{ timeMs: 100 }, { timeMs: 200 }], true);
  buffer.change(4, [{ timeMs: 100 }, { timeMs: 250 }], true);
  assert.equal(calls.length, 1);
  first.resolve();
  await buffer.flush();
  assert.deepEqual(calls, [[4, 0, [100]], [4, 1, [100, 250]]]);
  buffer.change(4, [{ timeMs: 300 }], true);
  assert.equal(await buffer.clear(4), true);
  await buffer.flush();
  assert.deepEqual(calls.at(-1), [4, 2, []]);
  assert.equal(buffer.read().items.length, 0);
});

test('freehand strokes preserve drawing order and endpoints, including closed loops', () => {
  const { appendDrawing, brushMark } = require('../src/renderer/preview/shot-note.ts');
  const points = Array.from({ length: 700 }, (_, i) => ({ x: i / 700, y: Math.sin(i / 80) * .3 + .5 }));
  const path = brushMark(points, 640, 480);
  assert.equal(path.kind, 'brush');
  assert.equal(path.strokes[0].length, 128);
  assert.deepEqual(path.strokes[0][0], points[0]);
  assert.deepEqual(path.strokes[0].at(-1), points.at(-1));
  assert.ok(path.strokes[0].every((p, i, a) => !i || p.x > a[i - 1].x));
  assert.equal(brushMark([...points, points[0]], 640, 480).kind, 'brush');
  assert.equal(brushMark(points.slice(0, 2), 640, 480), undefined);
  const two = appendDrawing([{ mark: path }], brushMark(points.slice(-10), 640, 480))[0].mark;
  const batch = Array.from({ length: 65 }).reduce(list => appendDrawing(list, path), []);
  assert.equal(batch.length, 2);
  assert.equal(batch[0].mark.strokes.length, 64);
  assert.equal(batch[1].mark.strokes.length, 1);
  assert.equal(two.strokes.length, 2);
  assert.equal(two.strokes[0], path.strokes[0]);
  assert.equal(two.from, path.from);
});

test('scene annotation navigation moves only the temporary view', () => {
  const { panScene } = require('../src/renderer/preview/shot-note.ts');
  const view = { target: [0, 0, 0], distance: 5, yaw: 0, pitch: 0, fov: 90 };
  const pan = panScene(view, .1, .2, 2);
  assert.ok(Math.abs(pan.target[0] + 2) < 1e-6 && Math.abs(pan.target[1] - 2) < 1e-6);
  const { orbitView } = require('../src/renderer/viewport-controls/orbit-drag.ts');
  const turn = orbitView(view, -200, 125, 1000, 500);
  assert.equal(turn.yaw, 90);
  assert.ok(turn.pitch < 90);
  assert.deepEqual(view.target, [0, 0, 0]);
});

test('legacy top and side strokes match the temporary camera axes and start at zero world offset', () => {
  const { guideView } = require('../src/renderer/preview/shot-note.ts');
  const { guideOffsets } = require('../src/shared/shot-notes.ts');
  const { positionCamera } = require('../src/renderer/preview/shot-preview.ts');
  const mark = { kind: 'arrow', from: { x: .2, y: .4 }, to: { x: .7, y: .65 } };
  const camera = new pc.Entity();
  for (const kind of ['top', 'side']) {
    const guide = { kind, center: [2, 0, 0], height: 12 };
    const offsets = guideOffsets({ guide, aspect: 2, mark });
    assert.deepEqual(offsets, [[0, 0, 0], kind === 'top' ? [12, 0, 3] : [0, -3, -12]]);
    positionCamera(camera, guideView(guide));
    const delta = new pc.Vec3(...offsets.at(-1));
    assert.ok(Math.abs(camera.right.dot(delta) - 12) < .001);
    assert.ok(Math.abs(camera.up.dot(delta) + 3) < .001);
    assert.ok(Math.abs(camera.forward.dot(delta)) < .001);
  }
  assert.equal(guideOffsets({ aspect: 2, mark }), undefined);
});

test('hover maps bottom-up mesh IDs to the visible object or only its selected part', () => {
  const { ShotMask } = require('../src/renderer/preview/shot-picker.ts');
  const a = { kind: 'part', ownerId: 'pad', id: 'a' };
  const b = { ...a, id: 'b' };
  const mask = new ShotMask(2, 2, Uint32Array.from([0, 3, 1, 2]), new Map([[1, a], [2, b], [3, { kind: 'object', id: 'other' }]]));
  assert.deepEqual(mask.hit(0, 0), a);
  assert.deepEqual(mask.hit(1, 0), b);
  assert.equal(mask.hit(0, 1), undefined);
  let alpha;
  const canvas = { getContext: () => ({
    createImageData: (w, h) => ({ data: new Uint8Array(w * h * 4) }),
    putImageData: image => { alpha = [...image.data].filter((_, i) => i % 4 === 3); }
  }) };
  mask.paint(canvas, [{ kind: 'object', id: 'pad' }]);
  assert.deepEqual(alpha, [255, 255, 0, 0]);
  mask.paint(canvas, [a]);
  assert.deepEqual(alpha, [255, 0, 0, 0]);
  assert.deepEqual(mask.visibleBounds(a), { left: 0, top: 0, right: .5, bottom: .5 });
  assert.deepEqual(mask.anchor(a), { x: .25, y: .25 });
  mask.paint(canvas, [a], b, [{ kind: 'object', id: 'other' }]);
  assert.deepEqual(alpha, [255, 255, 0, 255]);
});

test('shot mask shares the installed PlayCanvas picker decoder and leaves single picks intact', () => {
  const { ShotPicker } = require('../src/renderer/preview/shot-picker.ts');
  const mesh = Object.create(pc.MeshInstance.prototype);
  const mapping = new Map([[12, mesh]]);
  const picker = Object.assign(Object.create(ShotPicker.prototype), {
    deviceValid: true, prepare() {},
    getSelection(x, y, w, h) {
      const pixels = new Uint8Array(4 * w * h).fill(255);
      pixels.set([0, 0, 12, 0], (h - 1) * w * 4);
      return this.decodePixels(pixels, mapping);
    }
  });
  const root = { kind: 'object', id: 'wheel' };
  const frame = picker.snapshot({ scene: {} }, {}, {}, 2, instance => instance === mesh ? root : undefined);
  const live = picker.snapshot({ scene: {} }, {}, {}, 2, () => root, 384);
  assert.equal(live.width, 384);
  assert.equal(live.height, 192);
  assert.equal(frame.width, 960);
  assert.equal(frame.hit(0, 0), root);
  assert.equal(frame.hit(.5, .5), undefined);
  assert.equal(picker.decodePixels(new Uint8Array([0, 0, 12, 0]), mapping)[0], mesh);
});

test('inserting a tag at the caret preserves both sides of text and keeps indices in drawing order', () => {
  const { editContent, saveContent, loadContent } = require('../src/renderer/preview/note-content.ts');
  const box = { mark: { kind: 'box' } }, arrow = { mark: { kind: 'arrow' } };
  const ref = { kind: 'object', name: 'Wheel', id: 'wheel' };
  const insert = editContent([ref, '从这里到这里', arrow], 4, [ref, box, arrow], box);
  assert.equal(insert.caret, 5);
  assert.deepEqual(insert.parts, [ref, '从这里', box, '到这里', arrow]);
  const content = saveContent(insert.parts, [arrow, box], [ref]);
  assert.deepEqual(content, [{ reference: 0 }, '从这里', { drawing: 1 }, '到这里', { drawing: 0 }]);
  assert.deepEqual(loadContent({ content }, [arrow, box], [ref]), insert.parts);
});

test('Option switches a stationary hover without filling the film or changing selection', t => {
  const { ShotMask } = require('../src/renderer/preview/shot-picker.ts');
  const { bindPartModifier } = require('../src/renderer/viewport-controls/model-clicks.ts');
  const { selectedRGB, hoverRGB } = require('../src/renderer/viewport-controls/selection-colors.ts');
  assert.notDeepEqual(selectedRGB, hoverRGB);
  const a = { kind: 'part', ownerId: 'pad', id: 'a' };
  const b = { ...a, id: 'b' };
  const selected = [{ kind: 'object', id: 'pad' }];
  const mask = new ShotMask(6, 5, Uint32Array.from(Array(5).fill([1,1,1,2,2,2]).flat()), new Map([[1,a],[2,b]]));
  let pixels;
  const canvas = { getContext: () => ({
    createImageData: (w, h) => ({ data: new Uint8Array(w * h * 4) }),
    putImageData: image => { pixels = image.data; }
  }) };
  global.window = new EventTarget();
  const controller = new AbortController();
  t.after(() => { controller.abort(); delete global.window; });
  bindPartModifier(active => mask.paint(canvas, selected, active ? a : selected[0]), controller.signal);
  const press = type => window.dispatchEvent(Object.assign(new Event(type), { key: 'Alt' }));
  press('keydown');
  assert.deepEqual([...pixels.slice(0,4)], [...hoverRGB, 255]);
  assert.equal(pixels[7 * 4 + 3], 0);
  assert.equal(pixels[5 * 4 + 3], 0);
  press('keyup');
  assert.deepEqual([...pixels.slice(20,24)], [...selectedRGB, 255]);
  assert.equal(pixels[7 * 4 + 3], 0, 'Selection uses the thin scene outline');
  assert.equal(pixels[14 * 4 + 3], 0, 'The interior stays transparent');
  mask.paint(canvas, selected, undefined, [], [...selected, ...selected]);
  assert.equal(mask.selectedAt(.2, .5, selected), selected[0]);
  assert.equal(mask.selectedAt(.8, .5, [a]), undefined);
  const boxes = mask.referenceBoxes([...selected, ...selected], 200, 100);
  assert.deepEqual(boxes, [{ target: selected[0], kind: 'box', from: { x: .01, y: .02 }, to: { x: .99, y: .98 } }]);
  const { inkPaths } = require('../src/renderer/preview/note-ink.ts');
  assert.ok(inkPaths(boxes[0], 200, 100).length > 0);
  assert.equal(mask.referenceBoxes([a], 200, 100)[0].to.x, .52);
  assert.deepEqual(selected, [{ kind: 'object', id: 'pad' }]);
});

test('film gestures preview screen-plane changes and reuse prop keys without changing other tracks', () => {
  const { adjustedRest, adjustedTrack, shiftValue } = require('../src/renderer/preview/film-adjustment.ts');
  const { objectPose } = require('../src/shared/object-animation.ts');
  const from = [0, 0, 0], scale = [1, 1, 1];
  const view = { target: from, distance: 10, pitch: 0, yaw: 0, fov: 90 };
  const to = shiftValue('position', from, from, view, 50, -50, 1000);
  assert.ok(Math.abs(to[0] - 1) < 1e-6 && Math.abs(to[1] - 1) < 1e-6 && to[2] === 0);
  const rest = { position: from, rotation: from, scale };
  const root = { id: 'ear', keys: [{ ...rest, time: 0 }, { ...rest, time: 1000, position: [2, 0, 0] }] };
  const items = [{ kind: 'position', timeMs: 500, to: [2, 1, 0] }, { kind: 'scale', timeMs: 500, to: [2, 2, 2] }];
  const result = adjustedTrack(root, items, scale);
  assert.deepEqual(objectPose(result, 500).position, [2, 1, 0]);
  assert.deepEqual(objectPose(result, 500).scale, [2, 2, 2]);
  assert.deepEqual(objectPose(result, 1000).scale, scale);
  assert.deepEqual(adjustedRest(rest, objectPose(root, 500), items).position, [1, 1, 0]);
  assert.equal(root.keys.length, 2);
  assert.equal(adjustedTrack({ ...root, facePath: true }, [{ kind: 'rotation', timeMs: 500, to }], scale), undefined);
});

test('tool hints sample only the selected root and restore the exact preview including pending edits', () => {
  const { sampleToolHint } = require('../src/renderer/preview/film-adjustment.ts');
  const base = { position: [0, 0, 0], rotation: [0, 10, 0], scale: [1, 2, 3] };
  const view = { target: base.position, distance: 5, pitch: 5, yaw: 10, fov: 60 };
  const frames = [{ ...base, id: 'ear', part: 'tip' }, { ...base, id: 'ear', position: [1, 0, 0] }, { ...base, id: 'case' }];
  const before = structuredClone(frames);
  const pulse = t => sampleToolHint(frames, 'ear', base, view, 'selection', t, [1, 2, 0]);
  const peak = pulse(100 / 360)[1];
  assert.equal(peak.scale[0], 1.04);
  assert.equal(peak.scale[1], 2 * peak.scale[0]);
  assert.ok(Math.abs(peak.position[1] + peak.scale[1] - 2) < 1e-10);
  assert.ok(Math.abs(peak.rotation[1] - 15) < 1e-5);
  const rebound = pulse(240 / 360)[1];
  assert.ok(Math.abs(rebound.rotation[1] - 9) < 1e-5);
  assert.equal(rebound.scale[0], .992);
  const tilted = { ...base, rotation: [30, 15, 40] };
  const orientation = new pc.Quat().setFromEulerAngles(...tilted.rotation);
  const offset = new pc.Vec3(2, 1, -3);
  const center = orientation.transformVector(offset);
  for (const t of [.1, .3, .6, .9]) {
    const [frame] = sampleToolHint([], 'ear', tilted, view, 'selection', t, [center.x, center.y, center.z]);
    const turn = new pc.Quat().setFromEulerAngles(...frame.rotation);
    assert.ok(turn.transformVector(pc.Vec3.UP).distance(orientation.transformVector(pc.Vec3.UP)) < 1e-5);
    const pivot = turn.transformVector(offset).mulScalar(frame.scale[0]).add(new pc.Vec3(...frame.position));
    assert.ok(pivot.distance(center) < 1e-5);
  }
  assert.equal(pulse(0), frames);
  assert.equal(pulse(1), frames);
  assert.equal(pulse(.25)[2], frames[2]);
  for (const kind of ['position', 'rotation', 'scale']) {
    const sample = t => sampleToolHint(frames, 'ear', base, view, kind, t);
    assert.equal(sample(0), frames);
    const middle = sample(.5);
    assert.notDeepEqual(middle[1][kind], frames[1][kind]);
    assert.equal(middle[0], frames[0]);
    assert.equal(middle[2], frames[2]);
    assert.equal(sample(1), frames);
    const [staticPreview] = sampleToolHint([], 'ear', base, view, kind, .5);
    assert.notDeepEqual(staticPreview[kind], base[kind]);
  }
  assert.deepEqual(frames, before);
});

test('film handles scale uniformly from all corners and rotate in the camera plane', () => {
  const { controlFrame, handleAt, cornerFactor, ballTurn, projectRing } = require('../src/renderer/preview/film-handles.ts');
  const { shiftValue } = require('../src/renderer/preview/film-adjustment.ts');
  const frame = controlFrame({ left: .25, right: .75, top: .25, bottom: .75 }, 800, 400);
  const pivot = [0,0,0], view = { target: pivot, distance: 10, yaw: 0, pitch: 0, fov: 60 };
  for (const point of frame.corners) {
    const grip = handleAt(frame, false, point);
    assert.equal(grip.kind, 'corner');
    const factor = cornerFactor(grip, grip.x/2, grip.y/2);
    assert.deepEqual(shiftValue('scale', [1,2,3], pivot, view, 0, 0, 400, factor), [1.5,3,4.5]);
    assert.equal(cornerFactor(grip, -2*grip.x, -2*grip.y), .1);
  }
  assert.equal(handleAt(frame, false, frame), undefined);
  assert.equal(handleAt(frame, true, { x: 0, y: 0 }), undefined);
  const ball = handleAt(frame, true, frame);
  const turn = ballTurn(ball, frame.radius/2, 0);
  const rotation = shiftValue('rotation', pivot, pivot, view, 0, 0, 400, turn);
  assert.ok(Math.abs(rotation[1] - 30) < 1e-5);
  assert.ok(Math.abs(projectRing([1,0,0], turn).ratio + .5) < 1e-6);
});

test('hand-drawn paths are deterministic, leaving exact annotation geometry intact', () => {
  const { inkPaths } = require('../src/renderer/preview/note-ink.ts');
  const { makeMark, sceneMark } = require('../src/renderer/preview/shot-note.ts');
  const from = { x: .8, y: .75 }, to = { x: .2, y: .1 };
  const line = makeMark('line', from, to, 800, 400);
  assert.deepEqual(line, { kind: 'line', from, to });
  assert.deepEqual(makeMark('ellipse', from, to, 800, 400), { kind: 'ellipse', from: to, to: from });
  assert.equal(makeMark('line', from, from, 800, 400), undefined);
  assert.equal(sceneMark({ kind: 'text', from, text: '备注' }, 1, 2).from.x, .65);
  for (const mark of [line, makeMark('ellipse', from, to, 800, 400), makeMark('box', from, to, 800, 400),
    makeMark('arrow', from, to, 800, 400), { kind: 'brush', from, strokes: [[from, to, from]] }]) {
    const original = structuredClone(mark);
    const paths = inkPaths(mark, 800, 400);
    assert.ok(paths.length);
    assert.doesNotMatch(JSON.stringify(paths), /NaN|Infinity/);
    assert.deepEqual(paths, inkPaths(mark, 800, 400));
    assert.deepEqual(original, mark);
  }
});

test('a note and its drawing order give each shape a repeatable hand-drawn contour', () => {
  const { inkPaths } = require('../src/renderer/preview/note-ink.ts');
  for (const kind of ['ellipse', 'box', 'line', 'arrow']) {
    const mark = { kind, from: { x: .1, y: .2 }, to: { x: .7, y: .8 } };
    const draw = (id, order) => inkPaths(mark, 640, 360, id, order);
    const first = draw('draft-a', 0);
    assert.notDeepEqual(first, draw('draft-a', 1));
    assert.notDeepEqual(first, draw('draft-b', 0));
    assert.deepEqual(first, draw('draft-a', 0));
  }
});

test('ink shapes use rounded corners, a short overlap and precise arrow endpoints', () => {
  const { inkPaths } = require('../src/renderer/preview/note-ink.ts');
  const shape = kind => inkPaths({ kind, from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }, 200, 100);
  const [box, edge] = shape('box');
  assert.match(box.d, /^M15.00 0.00 Q.*Z$/);
  assert.ok(edge.echo);
  assert.equal(shape('ellipse').length, 1);
  assert.match(shape('ellipse')[0].d, /Q.*L/);
  assert.match(shape('arrow')[0].d, /^M0.00 0.00C.*200.00 100.00$/);
});

test('text near the lower right wraps back into the frame without changing its source', () => {
  const { inkLabel } = require('../src/renderer/preview/note-ink.ts');
  const text = '音响往画面左上角移动一点，给下方的文字留出更多空间。';
  const label = inkLabel(text, { x: .99, y: .995 }, 480, 270);
  assert.equal(label.x, inkLabel('', { x: .99, y: .995 }, 480, 270).x);
  assert.ok(label.x + label.span <= 480);
  for (const value of ['', 'A', 'A新', text]) {
    assert.equal(inkLabel(value, { x: .7, y: .5 }, 480, 270).x, 336);
  }
  assert.equal(label.lines.join(''), text);
  assert.ok(label.lines.length > 1 && label.y + label.lines.length * 22 <= 270);
});


test('legacy resized text remains readable', () => {
  const { shotNotesSchema } = require('../src/shared/shot-notes.ts');
  const mark = { kind: 'text', from: { x: .25, y: .25 }, text: '焦点', fontSize: 36 };
  const item = { id: 'ink', revision: 1, cameraId: 'one', cameraName: 'one', aspect: 2, timeMs: 0, comment: '', mark };
  assert.equal(shotNotesSchema.parse({ version: 1, items: [item] }).items[0].mark.fontSize, 36);
});

test('cue menus keep creation numbers regardless of playhead order or zoom', () => {
  const { noteCueGroups } = require('../src/renderer/preview/shot-note.ts');
  const notes = [500, 100, 500].map((timeMs, id) => ({ timeMs, id }));
  const group = noteCueGroups(notes, 450, 600).get(500);
  assert.deepEqual(group.map(({ note, number }) => [note.id, number]), [[0, 1], [2, 3]]);
  assert.equal(group[0].note, notes[0]);
});

test('permanent review numbers survive legacy migration, removal, clearing and reload', () => {
  const { nextShotNotes } = require('../src/shared/shot-notes.ts');
  const { numberedNotes } = require('../src/renderer/preview/shot-note.ts');
  const items = [900, 100, 100].map((timeMs, i) => ({
    id: String(i), cameraId: 'c', cameraName: 'test', revision: 1, timeMs, aspect: 2, comment: 'note'
  }));
  const old = { version: 4, items };
  const kept = nextShotNotes(old, [{ ...items[1], completed: true, number: 99 }]);
  assert.deepEqual(numberedNotes(kept.items).map(n => n.number), [2]);
  const next = nextShotNotes(JSON.parse(JSON.stringify(kept)), [...kept.items, { ...items[2], id: 'new' }]);
  assert.deepEqual(next.items.map(n => n.number), [2, 4]);
  const empty = nextShotNotes(next, []);
  assert.equal(nextShotNotes(JSON.parse(JSON.stringify(empty)), [items[0]]).items[0].number, 5);
  assert.equal(items[1].number, undefined);
});

test('rotating an offset asset holds its world centre in place', () => {
  const { rotatedPosition } = require('../src/renderer/preview/film-adjustment.ts');
  const pose = { position: [2, 1, 0], rotation: [0, 0, 90] };
  const next = rotatedPosition(pose, [0, 0, 180], [2, 2, 0]);
  assert.ok(Math.hypot(next[0] - 3, next[1] - 2, next[2]) < 1e-6);
  assert.deepEqual(rotatedPosition(pose, [0, 90, 0], pose.position), pose.position);
});

test('one Backspace removes only the reference immediately before the caret', () => {
  const { removeBeforeCaret } = require('../src/renderer/preview/note-content.ts');
  const tag = { id: 'radio' }, repeated = { ...tag };
  const parts = ['让', tag, repeated, '进来'];
  assert.deepEqual(removeBeforeCaret(parts, 3, 'reference'), ['让', tag, '进来']);
  assert.equal(removeBeforeCaret(parts, 2, 'reference')[1], repeated);
  assert.equal(removeBeforeCaret(parts, 4, 'reference'), undefined);
  assert.equal(removeBeforeCaret(parts, 0, 'reference'), undefined);
  assert.deepEqual(removeBeforeCaret([tag, '@@进入'], 3, '@'), [tag, '@进入']);
});

test('reopening a free-view box keeps it visible for capture after adding an object mention', () => {
  const { sameView } = require('../src/renderer/preview/shot-note.ts');
  const { shotNotesSchema } = require('../src/shared/shot-notes.ts');
  const { projectId, ...fields } = frame;
  const view = { target: [-1.22, .85, -.03], distance: 30.53, yaw: -57.74, pitch: 32.2, fov: 42,
    up: [1, 0, 0], rectified: false, projectionOffset: [.1, .2], clippingEnabled: false };
  const guide = { kind: 'scene', aspect: 2, view };
  const note = { ...fields, id: 'five', guide, comment: 'Move',
    mark: { kind: 'box', from: { x: .1, y: .2 }, to: { x: .4, y: .6 } },
    reference: { kind: 'object', id: 'shell', name: 'PA-Shell' },
    content: [{ drawing: 0 }, 'Move', { reference: 0 }] };
  const saved = shotNotesSchema.parse({ version: 1, items: [note] }).items[0];
  assert.equal(sameView(saved.guide, guide), true);
  assert.equal(sameView(saved.guide, { ...guide, aspect: 1 }), true);
  for (const change of [{ target: [0, 0, 0] }, { yaw: 0 }, { pitch: 0 }, { fov: 41 },
    { distance: 30 }, { near: 0 }, { far: 100 }, { up: [0, 1, 0] }, { rectified: true },
    { projectionOffset: [0, 0] }, { clippingEnabled: true }]) {
    assert.equal(sameView(saved.guide, { ...guide, view: { ...view, ...change } }), false);
  }
  assert.equal(sameView(saved.guide, undefined), false);
});

test('capture ignores a different playhead, revision, camera or incomplete overlay', async t => {
  const { captureNoteImage } = require('../src/renderer/preview/note-image.ts');
  const original = global.document;
  t.after(() => { global.document = original; });
  const canvas = { dataset: { camera: frame.cameraId, noteRevision: '3', noteTime: '5450' },
    width: 1920, height: 1080, clientWidth: 960, clientHeight: 540 };
  const output = { getContext: () => ({ drawImage: (...args) => assert.deepEqual(args, [canvas, 0, 0, 1280, 720]) }),
    toDataURL: () => 'data:image/jpeg;base64,example' };
  global.document = { querySelectorAll: selector => selector.startsWith('canvas') ? [canvas] : [], createElement: () => output };
  for (const change of [{ revision: 4 }, { timeMs: 5451 }, { cameraId: 'other' }])
    assert.equal(await captureNoteImage({ ...frame, ...change }, 'note', 0), undefined);
  assert.equal(await captureNoteImage(frame, 'note', 1), undefined);
  assert.deepEqual(await captureNoteImage(frame, 'note', 0), { noteId: 'note', data: 'example' });
});

test('a custom capture uses only its visible crop and never falls through to the native canvas', async t => {
  const { captureNoteImage } = require('../src/renderer/preview/note-image.ts');
  const original = global.document;
  t.after(() => { global.document = original; });
  const source = { width: 2000, height: 1600 };
  const crop = { left: 100, top: 200, width: 1600, height: 800 };
  const calls = [];
  global.document = {
    querySelectorAll(selector) {
      assert.ok(selector.startsWith('svg'));
      return [];
    },
    createElement: () => ({
      getContext: () => ({ drawImage: (...args) => calls.push(args) }),
      toDataURL: () => 'data:image/jpeg;base64,example'
    })
  };
  assert.equal(await captureNoteImage(frame, 'id', 0, {}), undefined);
  const surface = { capture: async request => {
    assert.equal(request, frame);
    return { source, crop };
  } };
  assert.deepEqual(await captureNoteImage(frame, 'id', 0, surface), { noteId: 'id', data: 'example' });
  assert.deepEqual(calls, [[source, 100, 200, 1600, 800, 0, 0, 1280, 640]]);
  crop.left = 500;
  assert.equal(await captureNoteImage(frame, 'id', 0, surface), undefined);
  assert.equal(calls.length, 1);
});

test('pending note history is single-flight and a new scene revision drops only frame-bound gestures', async () => {
  const { adjustmentHistory } = require('../src/renderer/preview/adjustment-history.ts');
  const history = adjustmentHistory();
  let release;
  history.record({ kind: 'notes', persisted: true, time: 80, redoTime: 90,
    undo: () => new Promise(resolve => { release = resolve; }), redo: async () => true });
  history.record({ kind: 'camera', time: 90, undo() {}, redo() {} });
  history.invalidateFrame();
  const undo = history.restore('undo');
  assert.equal(history.canUndo, false);
  assert.equal(history.restore('undo'), undefined);
  release(true);
  assert.equal(await undo, 80);
  assert.equal(await history.restore('redo'), 90);
  assert.equal(history.canRedo, false);
});

test('replaying a note diff never overwrites concurrent annotations or Agent status', () => {
  const { notePatch } = require('../src/renderer/preview/review-buffer.ts');
  const a = { id: 'a', comment: 'old' }, b = { id: 'b' }, c = { id: 'c' };
  const edit = { ...a, comment: 'new' };
  const patch = notePatch([a, b], [edit, b]);
  assert.deepEqual(patch([{ ...edit, completed: true }, c], true), [{ ...a, completed: true }, c]);
  assert.equal(patch([{ ...edit, comment: 'external' }, b], true), undefined);
  assert.equal(patch([b], true), undefined);
  assert.equal(notePatch([], [a])([{ ...a, completed: true }], true), undefined);
});

test('undoing a reopened note restores completion and redo puts it back in the pending list', () => {
  const { notePatch } = require('../src/renderer/preview/review-buffer.ts');
  const done = { id: 'a', number: 5, completed: true, comment: 'first' };
  const edited = { ...done, completed: false, comment: 'second' };
  const patch = notePatch([done], [edited]);
  assert.deepEqual(patch([edited], true), [done]);
  assert.deepEqual(patch([done], false), [edited]);
});
