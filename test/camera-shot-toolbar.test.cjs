const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { createRoot } = require('react-dom/client');
const { cinematography } = require('../dist/node/runtime/edit');
const { eye, sampleRange } = require('../dist/node/shared/camera-sequence');
const { shotRanges, isTemplateShot } = require('../dist/node/shared/cinematography');

require.extensions['.ts'] = (module, file) => {
  module._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, file);
};
const { useSegmentEditing } = require('../src/renderer/viewport-controls/segment-editing.ts');
const { useStationPlacement } = require('../src/renderer/viewport-controls/station-placement.ts');
const { bindStationPlacementInput } = require('../src/renderer/viewport-controls/station-placement-input.ts');
const { placementTail } = require('../src/renderer/viewport-controls/station-placement-preview.ts');

function close(actual, expected) {
  assert.ok(actual.every((n, i) => Math.abs(n - expected[i]) < 1e-6), 'expected ' + expected + ', got ' + actual);
}

async function workspace(t) {
  // A null-rendering React root exercises state, layout effects and native input without a browser.
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { HTMLIFrameElement: class {} };
  const root = createRoot(Object.assign(new EventTarget(), {
    nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget()
  }));
  const canvas = Object.assign(new EventTarget(), { focus() {}, setPointerCapture() {}, style: {}, ownerDocument: { defaultView: new EventTarget() } });
  const camera = { aspect: 1.85, id: 'new', name: 'New camera', view: { yaw: 10, pitch: 12, distance: 4, target: [1, 2, 3] } };
  const live = { ...camera, view: { ...camera.view, yaw: 40 } };
  const sequence = { cameras: [camera], shots: [], objects: [] };
  const state = { t: key => key, selectedCameraBody: camera.id, selected: camera, selection: new Set(), project: { revision: 11 },
    visibleLayout: 'editor', showGuides: true, time: 700, shots: [], positioned: [], ranges: [], sequence,
    liveCameras: [live], editor: { current: { querySelector: () => canvas } }, seek: (...args) => seeks.push(args) };
  let actions, segment, pending, editing = false;
  const segmentChanges = [];
  const seeks = [];
  function Harness() {
    actions = useStationPlacement(state, {
      save(next, done) {
        assert.equal(pending, undefined, 'only one edit may be in flight');
        state.saving = state.locked = true;
        return new Promise(resolve => { pending = () => {
          const saved = cinematography.parse(next);
          state.sequence = saved;
          state.shots = state.positioned = saved.shots;
          state.ranges = shotRanges(saved.shots);
          live.hasTrack = saved.shots.some(shot => shot.cameraId === live.id);
          state.project = { revision: state.project.revision + 1 };
          state.saving = state.locked = false;
          done();
          resolve();
        }; });
      }
    }, editing, state.pathSelected);
    segment = useSegmentEditing(state, {
      applyGuide(next, preview, done) {
        segmentChanges.push({ next: cinematography.parse(next), preview });
        if (!preview) done();
      },
      save(next) { segmentChanges.push({ next: cinematography.parse(next) }); }
    }, state.range, editing, actions.warnBinding);
    return null;
  }
  const render = () => root.render(React.createElement(Harness));
  async function update(fn) { await React.act(async () => { fn?.(); render(); }); }
  async function save() {
    assert.ok(pending, 'a station should be waiting to be saved');
    await update(() => { pending(); pending = undefined; });
  }
  await update();
  t.after(async () => {
    await React.act(async () => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const controls = new AbortController();
  t.after(() => controls.abort());
  bindStationPlacementInput(canvas, () => actions.placing && {
    points: actions.placing.points, place: actions.place, finish: actions.finishPlacement
  }, (height, x, z) => [x, height, z], () => {}, controls.signal);
  function pointer(type, button, x, y) {
    canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      isPrimary: true, pointerId: 1, button, buttons: type === 'pointerup' ? 0 : 1 << button,
      clientX: x, offsetX: x, clientY: y, offsetY: y
    }));
  }
  return { get actions() { return actions; }, get segment() { return segment; }, segmentChanges, state, live, canvas, seeks, update, save, pointer,
    edit: value => { editing = value; } };
}

test('adding a shot on the timeline captures the live pose as an editable key after pending keys and clips', async t => {
  const { cameraWorkspaceEdits } = require('../src/renderer/camera/camera-workspace-edits.ts');
  const { state, live } = await workspace(t);
  const owner = state.sequence.cameras[0];
  owner.pending = [{ time: 800, framing: owner.view }];
  live.pending = owner.pending;
  const existing = { id: 'existing', cameraId: owner.id, motion: 'keyframes', keys: [], startMs: 3200, durationMs: 500 };
  const committed = { ...state.sequence, shots: [existing] };
  const receipt = Promise.withResolvers();
  global.window.studio = { saveCinematography(request) { receipt.resolve(request.cinematography); } };
  const edits = cameraWorkspaceEdits({ ...state, committed, cameras: committed.cameras, shots: committed.shots,
    positioned: committed.shots, ranges: shotRanges(committed.shots), project: { boxes: [] }, targets: () => undefined,
    savingRef: { current: false }, setSaving() {}, setFailed() {}, setPendingInspectorEdit() {} });
  edits.appendShot(owner.id);
  const saved = cinematography.parse(await receipt.promise);
  const shot = saved.shots[1];
  assert.deepEqual(saved.shots[0], existing);
  assert.deepEqual([shot.startMs, shot.durationMs, shot.motion], [3700, 3000, 'keyframes']);
  assert.deepEqual(shot.keys, [{ at: 0, view: live.view }]);
  assert.equal(isTemplateShot(shot), false);
  assert.equal(shot.framingTemplate, undefined);
});

test('selected empty camera creates a fixed station at the playhead with the displayed pose', async t => {
  const w = await workspace(t);
  assert.equal(w.actions.showShotToolbar, true);
  assert.equal(w.actions.canStartStations, true);
  await w.update(() => { w.live.pending = [{ time: 99, motion: w.live.view }]; });
  assert.equal(w.actions.showShotToolbar, false, 'Pending keys hide creation tools');
  assert.equal(w.actions.canStartStations, false);
  await w.update(() => w.actions.beginPlacement());
  assert.equal(w.actions.placing, undefined);
  await w.update(() => { w.live.pending = []; w.state.playing = true; });
  assert.equal(w.actions.showShotToolbar, false);
  await w.update(() => { w.state.playing = false; w.edit(true); });
  assert.equal(w.actions.creationDisabled, true);
  await w.update(() => { w.edit(false); w.state.selectedCameraBody = undefined; });
  assert.equal(w.actions.showShotToolbar, false);
  await w.update(() => { w.state.selectedCameraBody = w.live.id; });
  await w.update(() => w.actions.addFixed());
  await w.save();
  const [shot] = w.state.shots;
  assert.deepEqual([shot.cameraId, shot.startMs, shot.durationMs, shot.motion], ['new', 700, 3000, 'hold']);
  assert.equal(isTemplateShot(shot), false);
  assert.equal(shot.aspect, w.live.aspect);
  assert.deepEqual(shot.view, w.live.view);
  assert.deepEqual(w.seeks, [[700, shot, true, true]]);
  assert.equal(w.actions.showShotToolbar, false, 'An authored camera hides creation tools');
  assert.equal(w.actions.canStartStations, false);
  assert.deepEqual(w.state.sequence.objects, []);
});

test('motion placement previews a curve, saves connected stations and finishes on a right-click during save', async t => {
  const w = await workspace(t);
  await w.update(() => w.actions.beginPlacement());
  assert.ok(w.actions.placing);
  assert.equal(w.actions.showShotToolbar, false);
  const click = (x, y) => { w.pointer('pointerdown', 0, x, y); w.pointer('pointerup', 0, x, y); };
  await w.update(() => click(4, 7));
  await w.save();
  await w.update(() => {
    w.pointer('pointerdown', 2, 0, 0);
    w.pointer('pointermove', 2, 16, 8);
    w.pointer('pointerup', 2, 16, 8);
  });
  assert.ok(w.actions.placing, 'a navigation drag must keep placement active');
  const points = w.actions.placing.points;
  const target = [8, points[0][1], 4];
  const preview = placementTail(points, target);
  await w.update(() => click(8, 4));
  await w.update(() => { w.pointer('pointerdown', 2, 8, 4); w.pointer('pointerup', 2, 8, 4); });
  await w.save();
  const [first, second] = w.state.shots;
  assert.equal(first.groupId, second.groupId);
  assert.deepEqual(w.state.ranges.map(r => [r.start, r.end, r.shot.pathMode]), [[700, 3700, 'curve'], [3700, 6700, 'curve']]);
  assert.deepEqual(first.keys[1].view, second.keys[0].view);
  const midpoint = eye(sampleRange(w.state.ranges[1], w.state.ranges, w.live.view, 5200, () => undefined));
  assert.deepEqual(preview.at(-1), target);
  const previewMidpoint = preview[(preview.length - 1) * 3 / 4];
  assert.ok(Math.hypot(...previewMidpoint.map((v, i) => v - midpoint[i])) < 1e-6, 'the preview matches playback');
  assert.ok(Math.abs(midpoint[2] - (points[1][2] + target[2]) / 2) > 0.01, 'a turn bends the new segment');
  assert.equal(w.actions.placing, undefined);
  assert.deepEqual(w.seeks, [[6700, second, true, true]]);
});

test('Enter finishes placement on the canvas and adds no empty clip', async t => {
  const w = await workspace(t);
  await w.update(() => w.actions.beginPlacement());
  await w.update(() => w.canvas.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' })));
  assert.equal(w.actions.placing, undefined);
  assert.equal(w.actions.showShotToolbar, true);
  assert.deepEqual(w.state.shots, []);
});

test('camera toolbar follows the body, stays within the canvas and hides when its anchor disappears', t => {
  const { positionViewportToolbar } = require('../src/renderer/viewport-controls/toolbar-position.ts');
  global.HTMLElement = class { getBoundingClientRect() { return { left: 10, top: 30 }; } };
  t.after(() => { delete global.HTMLElement; });
  const toolbar = { offsetParent: new HTMLElement(), offsetWidth: 80, offsetHeight: 30, style: {} };
  const canvas = { clientWidth: 400, clientHeight: 200, getBoundingClientRect: () => ({ left: 20, top: 40 }) };
  positionViewportToolbar(toolbar, canvas, { left: 140, right: 180, top: 40, bottom: 80 });
  assert.deepEqual(toolbar.style, { left: '130px', top: '102px', visibility: 'visible' });
  positionViewportToolbar(toolbar, canvas, { left: 365, right: 400, top: 170, bottom: 199 });
  assert.ok(parseInt(toolbar.style.left) + toolbar.offsetWidth < 365 + 10, 'menu moves to the left of the body');
  assert.ok(parseInt(toolbar.style.top) + toolbar.offsetHeight <= 200 + 10, 'bottom stays on the canvas');
  positionViewportToolbar(toolbar, canvas);
  assert.equal(toolbar.style.visibility, 'hidden');
});

async function selectStation(w, shot, end = false) {
  await w.update(() => {
    const item = w.state.ranges.find(r => r.shot.id === shot.id);
    Object.assign(w.state, { selectedCameraBody: undefined, selection: new Set([shot.id]), range: item,
      time: end ? item.end : item.start, targets: () => undefined });
  });
}

test('selecting a single-key fixed clip from the timeline exposes both ends and no midpoint', async t => {
  const w = await workspace(t);
  const fixed = { id: 'timeline-fixed', cameraId: w.live.id, startMs: 500, durationMs: 3000,
    motion: 'keyframes', keys: [{ at: 0, view: w.live.view }] };
  await w.update(() => {
    const [range] = shotRanges([fixed]);
    Object.assign(w.state, { range, ranges: [range], shots: [fixed], selectedCameraBody: undefined,
      selection: new Set([fixed.id]), time: 1500, pathSelected: true, targets: () => undefined });
    w.state.sequence.shots = [fixed];
  });
  assert.equal(w.segment, undefined, 'a fixed clip has no midpoint insertion tool');
  assert.deepEqual([w.actions.station.first, w.actions.station.last], [true, true]);
  assert.equal(w.actions.extensionReason, undefined);
  await w.update(() => w.actions.beginExtension('append'));
  await w.update(() => w.actions.place([3, 2, 4]));
  await w.save();
  const [hold, move] = w.state.ranges;
  assert.equal(move.start, hold.end);
  assert.deepEqual(hold.shot.keys, fixed.keys, 'adding after a fixed clip preserves its single pose');
});

test('a fixed station extends in either direction; continuous prepend preserves the original group start', async t => {
  const w = await workspace(t);
  await w.update(() => w.actions.addFixed());
  await w.save();
  const fixed = w.state.shots[0];
  await selectStation(w, fixed);
  assert.equal(w.actions.station.first && w.actions.station.last, true);
  await w.update(() => w.actions.beginExtension('prepend'));
  const origin = eye(w.live.view);
  const a = [1, origin[1], 4], b = [-4, origin[1], 2];
  for (const point of [a, b]) {
    await w.update(() => w.actions.place(point));
    await w.save();
  }
  await w.update(() => w.actions.finishPlacement());
  const [first, middle, hold] = w.state.ranges;
  assert.deepEqual(w.state.ranges.map(r => [r.start, r.end, r.shot.groupId]), [
    [700, 3700, fixed.groupId], [3700, 6700, fixed.groupId], [6700, 9700, fixed.groupId]
  ]);
  close(eye(first.shot.keys[0].view), b);
  close(eye(first.shot.keys[1].view), a);
  close(eye(middle.shot.keys[1].view), origin);
  assert.equal(hold.shot.id, fixed.id);
  assert.deepEqual(w.seeks.at(-1), [700, first.shot, true, true]);
  await selectStation(w, first.shot);
  assert.deepEqual([w.actions.station.first, w.actions.station.last], [true, false]);
  await selectStation(w, first.shot, true);
  assert.deepEqual([w.actions.station.first, w.actions.station.last], [false, false]);
  await w.update(() => w.actions.beginExtension('append'));
  assert.equal(w.actions.placing, undefined, 'a middle station must not start an extension');
  await selectStation(w, fixed);
  assert.deepEqual([w.actions.station.first, w.actions.station.last], [false, true]);
  await w.update(() => w.actions.beginExtension('append'));
  const tail = [7, origin[1], 3];
  await w.update(() => w.actions.place(tail));
  await w.save();
  await w.update(() => w.actions.finishPlacement());
  const last = w.state.ranges.at(-1);
  assert.equal(last.start, hold.end);
  close(eye(last.shot.keys[0].view), origin);
  close(eye(last.shot.keys[1].view), tail);
  assert.deepEqual(w.seeks.at(-1), [12700, last.shot, true, true]);
});

for (const direction of ['prepend', 'append']) {
  for (const mode of ['local', 'world']) {
    test(direction + ' explains the ' + mode + ' gaze binding before starting placement', async t => {
      const w = await workspace(t);
      const camera = w.live;
      const gaze = { mode, point: [0.25, 0.5, -1] };
      const source = { id: 'orbit-light-sweep', cameraId: camera.id, startMs: 7000, durationMs: 2667,
        motion: 'keyframes', lookAt: mode === 'local' ? 'screen' : undefined, gaze, rate: 1.5,
        keys: [{ at: 0, view: camera.view }, { at: 1, view: { ...camera.view, yaw: -16 } }] };
      await w.update(() => {
        Object.assign(w.state, { shots: [source], positioned: [source], ranges: shotRanges([source]),
          sequence: { cameras: [camera], shots: [source] } });
      });
      await selectStation(w, source, direction === 'append');
      assert.equal(w.actions.extensionReason, 'camera.bindingWarning');
      await w.update(() => w.actions.beginExtension(direction));
      assert.equal(w.actions.notice.text, 'camera.bindingWarning');
      assert.equal(w.actions.placing, undefined);
      assert.deepEqual(w.state.shots, [source]);
    });
  }
}

test('clicking a station extension explains timeline constraints and retries when they clear', async t => {
  const w = await workspace(t);
  await w.update(() => w.actions.addFixed());
  await w.save();
  const shot = w.state.shots[0];
  await selectStation(w, shot, true);
  const end = w.state.time;
  await w.update(() => { w.state.selected.pending = [{ time: end + 1000, motion: w.live.view }]; });
  await w.update(() => w.actions.beginExtension('append'));
  assert.equal(w.actions.notice.text, 'camera.noPlacementRoom');
  assert.equal(w.actions.placing, undefined);
  await w.update(() => { w.state.selected.pending = []; w.edit(true); });
  await w.update(() => w.actions.beginExtension('append'));
  assert.equal(w.actions.notice.text, 'camera.extensionBusy');
  await w.update(() => w.edit(false));
  await w.update(() => w.actions.beginExtension('append'));
  assert.equal(w.actions.notice.text, 'camera.placementHint');
  assert.equal(w.actions.placing.extension.direction, 'append');
});

test('editing a shared station inserts, resizes and removes only its hold', async t => {
  const w = await workspace(t);
  await w.update(() => w.actions.beginPlacement());
  for (const point of [[1, 3, 5], [4, 3, 6]]) {
    await w.update(() => w.actions.place(point));
    await w.save();
  }
  await w.update(() => w.actions.finishPlacement());
  const [a, b] = w.state.shots;
  await selectStation(w, a, true);
  await w.update(() => w.actions.setHoldDuration(1250));
  await w.save();
  const hold = w.state.shots.find(s => s.motion === 'hold');
  assert.equal(hold.groupId, a.groupId);
  assert.deepEqual(w.state.ranges.map(r => [r.start, r.end]), [[700, 3700], [3700, 4950], [4950, 7950]]);
  await selectStation(w, hold);
  assert.deepEqual([w.actions.station.number, w.actions.station.first, w.actions.station.last], [2, false, false]);
  await w.update(() => w.actions.setHoldDuration(500));
  await w.save();
  assert.equal(w.state.shots.find(s => s.id === hold.id).durationMs, 500);
  await selectStation(w, hold);
  await w.update(() => w.actions.setHoldDuration(0));
  await w.save();
  assert.deepEqual(w.state.shots, [a, b]);
  assert.deepEqual(w.seeks.at(-1), [3700, b, true, true]);
});

test('group retiming respects other clips, pending keys, locked clips and unrelated camera tracks', () => {
  const { changeStationHold, stationAt } = require('../dist/node/shared/station-timing');
  const view = { target: [1, 2, 3], distance: 4, yaw: 15, pitch: 5 };
  const fixed = { id: 'fixed', cameraId: 'cam', startMs: 1000, durationMs: 500, motion: 'hold', keys: [], view };
  const other = { ...fixed, id: 'other', cameraId: 'other-camera', startMs: 1400 };
  const cut = { ...fixed, id: 'cut', startMs: 3500 };
  const ranges = shotRanges([fixed, other, cut]);
  const camera = { id: 'cam', view, pending: [{ time: 3100, motion: view }] };
  const station = stationAt(ranges, ranges[0], 1100, camera);
  assert.equal(station.room, 1599);
  assert.equal(changeStationHold(ranges, station, 2100, view), undefined, 'an edit cannot cover a pending key');
  const resized = changeStationHold(ranges, station, 2000, view);
  assert.deepEqual(resized.shots.filter(s => s.id !== 'fixed'), [other, cut]);
  const removed = changeStationHold(ranges, station, 0, view);
  assert.equal(removed.focus, undefined, 'zero removes a standalone fixed shot');
  assert.deepEqual(removed.shots, [other, cut]);
  const locked = shotRanges([{ ...fixed, sourceLocked: true }]);
  assert.equal(changeStationHold(locked, stationAt(locked, locked[0], 1000, camera), 0, view), undefined);
});

function stationComponents() {
  const { Module } = require('node:module');
  const file = require.resolve('../src/renderer/viewport-controls/station-tools.tsx');
  const component = new Module(file, module);
  component.filename = file;
  component.paths = module.paths;
  const labels = { 'camera.bindingWarning': '请先解除镜头绑定', 'camera.station': '机位', 'camera.stationHold': '拍摄', 'camera.prependShot': '向前延长镜头',
    'camera.appendShot': '向后延长镜头', 'camera.holdDuration': '停留时长' };
  component.require = id => {
    if (id === '../i18n/language') return { useLanguage: () => ({ t: (key, args) => labels[key] ?? args.seconds + 's' }) };
    if (id === './viewport-tooltip') return { ViewportTooltip: ({ children }) => children };
    if (id === './viewport-panel-grip') return { ViewportPanelGrip: () => React.createElement('span', { 'data-test-grip': true }) };
    if (id === '../../shared/timeline-time') return require('../dist/node/shared/timeline-time');
    if (id === './viewport-panel-position') return require('../src/renderer/viewport-controls/viewport-panel-position.ts');
    return require(id);
  };
  component._compile(ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, file);
  return component.exports;
}

test('the station label and the eligible extension buttons render for single, first, middle and last stations', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { StationTools, layoutExtension } = stationComponents();
  for (const [first, last] of [[true, true], [true, false], [false, false], [false, true]]) {
    const html = renderToStaticMarkup(React.createElement(StationTools, { menu: { current: null }, disabled: false,
      extensionReason: 'Locked', maxHoldMs: 600000, station: { first, last, number: 2, hold: { shot: { durationMs: 1500 } } } }));
    const buttons = [...html.matchAll(/<button[^>]+aria-label="向[前后]延长镜头"[^>]*>/g)];
    for (const [button] of buttons) {
      assert.match(button, /aria-disabled="true"/);
      assert.doesNotMatch(button, /\sdisabled[\s=>]/, 'blocked buttons must receive clicks to explain the restriction');
    }
    assert.match(html, /拍摄 0:01\.50/);
    assert.match(html, /data-draggable-viewport-panel="true".*data-test-grip="true"/);
    assert.equal(html.includes('aria-label="向前延长镜头"'), first);
    assert.equal(html.includes('aria-label="向后延长镜头"'), last);
  }
  const origin = { x: 6, y: 8 };
  const before = layoutExtension(origin, undefined, 'prepend', 300, 180, []);
  const after = layoutExtension(origin, undefined, 'append', 300, 180,
    [{ left: before.x - 16, top: before.y - 16, width: 32, height: 32 }]);
  assert.ok(before.x >= 17 && before.y >= 17 && after.x >= 17 && after.y >= 17);
  assert.ok(Math.hypot(before.x - after.x, before.y - after.y) >= 32, 'both hit areas stay clear at a canvas edge');
});

test('a dragged viewport panel stays in place when its anchor changes and stays inside the canvas', t => {
  const { positionViewportPanel, startViewportPanelDrag } = require('../src/renderer/viewport-controls/viewport-panel-position.ts');
  class PanelParent {
    left = 140;
    top = 90;
    getBoundingClientRect() { return { left: this.left, top: this.top }; }
  }
  const original = global.HTMLElement;
  global.HTMLElement = PanelParent;
  t.after(() => { if (original) global.HTMLElement = original; else delete global.HTMLElement; });
  const parent = new PanelParent();
  const canvas = { clientWidth: 300, clientHeight: 180, getBoundingClientRect: () => ({ left: 100, top: 60 }) };
  const panel = { offsetParent: parent, offsetWidth: 100, offsetHeight: 24, style: {},
    getBoundingClientRect() {
      return { left: parent.left + parseFloat(this.style.left), top: parent.top + parseFloat(this.style.top) };
    } };
  assert.deepEqual(positionViewportPanel(panel, canvas, { x: 60, y: 40 }), { x: 60, y: 40 });
  const move = startViewportPanelDrag(panel, { x: 168, y: 108 });
  move({ x: 200, y: 153 });
  assert.deepEqual(panel.style, { left: '52px', top: '55px' });
  parent.left = 130;
  parent.top = 95;
  assert.deepEqual(positionViewportPanel(panel, canvas, { x: 40, y: 50 }), { x: 92, y: 85 });
  assert.deepEqual(panel.getBoundingClientRect(), { left: 192, top: 145 });
  move({ x: 600, y: 400 });
  assert.deepEqual(positionViewportPanel(panel, canvas), { x: 198, y: 154 });
  canvas.clientWidth = 210;
  assert.deepEqual(positionViewportPanel(panel, canvas), { x: 108, y: 154 });
});


test('segment controls insert and drag the same midpoint while preserving adjacent shots and duration', async t => {
  const w = await workspace(t);
  await w.update(() => w.actions.beginPlacement());
  for (const point of [[2, 3, 5], [3, 3, 7]]) {
    await w.update(() => w.actions.place(point));
    await w.save();
  }
  await w.update(() => w.actions.finishPlacement());
  const [first, neighbor] = w.state.shots;
  await selectStation(w, first);
  const split = w.segment;
  assert.ok(split && !split.insertDisabled);
  const nextPoint = split.point.map((n, i) => n + i + 1);
  split.insert(nextPoint, true);
  split.insert(nextPoint, false);
  const [preview, commit] = w.segmentChanges;
  assert.equal(preview.preview, true);
  assert.equal(commit.preview, false);
  assert.deepEqual(preview.next, commit.next, 'releasing the handle commits the previewed split');
  const [left, right, rest] = shotRanges(commit.next.shots);
  assert.deepEqual(rest.shot, neighbor);
  assert.deepEqual([left.shot.pathMode, right.shot.pathMode], [first.pathMode, first.pathMode]);
  const { cameraPathLength } = require('../src/shared/camera-path-display.ts');
  const track = shotRanges(commit.next.shots);
  const lengths = [left, right].map(r => cameraPathLength(r, track, w.live, w.state.targets));
  assert.equal(left.shot.durationMs, Math.round(first.durationMs * lengths[0] / (lengths[0] + lengths[1])));
  assert.notEqual(left.shot.durationMs, first.durationMs / 2, 'moving the midpoint redistributes time');
  assert.equal(left.shot.durationMs + right.shot.durationMs, first.durationMs);
  for (const member of [left, right]) {
    close(eye(sampleRange(member, shotRanges(commit.next.shots), w.live.view, right.start, w.state.targets, w.live.aspect)), nextPoint);
  }
  assert.equal(w.seeks.at(-1)[0], right.start);
  split.insert();
  const clicked = shotRanges(w.segmentChanges.at(-1).next.shots);
  close(eye(sampleRange(clicked[0], clicked, w.live.view, clicked[0].end, w.state.targets, w.live.aspect)), split.point);
  split.resize(1450);
  const [resized, shifted] = shotRanges(w.segmentChanges.at(-1).next.shots);
  assert.equal(resized.shot.id, first.id);
  assert.equal(resized.shot.durationMs, 1450);
  assert.equal(shifted.start, resized.end);
  assert.deepEqual(shifted.shot.keys, neighbor.keys);
  const count = w.segmentChanges.length;
  split.resize(0);
  assert.equal(w.segmentChanges.length, count, 'a motion segment must keep a positive duration');
});

test('placement previews do not save a shot and returning to an existing station takes over the pointer press', async t => {
  const w = await workspace(t);
  await w.update(() => w.actions.beginPlacement());
  const candidate = [3, 4, 9];
  await w.update(() => w.actions.previewPoint(candidate));
  close(eye(w.actions.previewView), candidate);
  assert.equal(w.state.shots.length, 0);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const canvas = Object.assign(new EventTarget(), { ownerDocument: {}, style: {}, focus() {}, setPointerCapture() {} });
  let presses = 0;
  let invalid = 0;
  bindStationPlacementInput(canvas, () => ({
    points: [candidate], place: () => assert.fail('neither a station hit nor an invalid point creates a shot'),
    invalidPoint: () => invalid++, finish() {}
  }), () => undefined, () => {}, controller.signal, e => {
    if (e.offsetX !== 4) return false;
    presses++;
    return true;
  });
  for (const offsetX of [4, 100]) canvas.dispatchEvent(Object.assign(new Event('pointerdown'), {
    pointerId: 1, isPrimary: true, button: 0, buttons: 1, offsetX, offsetY: 2
  }));
  assert.equal(presses, 1);
  assert.equal(invalid, 1);
  await w.update(() => w.actions.finishPlacement(false));
  assert.equal(w.actions.previewView, undefined);
  assert.equal(w.state.shots.length, 0);
});


test('both extension buttons expose the binding reason and forward clicks for feedback', async t => {
  const { StationTools } = stationComponents();
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { HTMLIFrameElement: class {} };
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(async () => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  let widget;
  const extensions = [];
  function Harness() {
    widget = StationTools({ menu: { current: null }, disabled: true, maxHoldMs: 600000,
      extensionReason: '请先解除镜头绑定', station: { number: 1, bound: true, first: true, last: true },
      extend(direction) { extensions.push(direction); }
    });
    return null;
  }
  await React.act(async () => root.render(React.createElement(Harness)));
  const handles = widget.props.children[1];
  assert.equal(handles.length, 2);
  for (const handle of handles) {
    const tooltip = handle.props.children[1];
    assert.equal(tooltip.props.label, '请先解除镜头绑定');
    const button = tooltip.props.children;
    assert.equal(button.props['aria-disabled'], true);
    button.props.onClick();
  }
  assert.deepEqual(extensions, ['prepend', 'append']);
});

test('station duration input keeps the unit, changes in tenths, and commits Enter or blur only once', async t => {
  const { DurationControl } = stationComponents();
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { HTMLIFrameElement: class {} };
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(async () => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  let control;
  const saved = [];
  function Harness() {
    control = DurationControl({ value: 1500, min: 0, max: 3000, label: '1.5s', title: 'Duration', disabled: false,
      commit: ms => saved.push(ms) });
    return null;
  }
  await React.act(() => root.render(React.createElement(Harness)));
  async function start() {
    await React.act(() => control.props.children.props.onClick());
    const [field, unit] = control.props.children;
    assert.equal(field.props.step, '0.1');
    assert.equal(unit.props.children, 's');
  }
  const input = () => control.props.children[0].props;
  await start();
  await React.act(() => input().onChange({ target: { value: '1.75' } }));
  const first = input();
  await React.act(() => {
    first.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    first.onBlur();
  });
  assert.deepEqual(saved, [1750]);
  await start();
  await React.act(() => input().onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
  assert.deepEqual(saved, [1750], 'Escape restores the previous duration');
  await start();
  await React.act(() => input().onChange({ target: { value: '0' } }));
  await React.act(() => input().onBlur());
  assert.deepEqual(saved, [1750, 0], 'zero removes a hold');
});

test('camera creation toolbar avoids scene labels and holds its position while hovered or manually placed', t => {
  const { positionCameraToolbar } = require('../src/renderer/viewport-controls/toolbar-position.ts');
  global.HTMLElement = class {};
  global.getComputedStyle = () => ({ visibility: 'visible' });
  t.after(() => { delete global.HTMLElement; delete global.getComputedStyle; });
  const bounds = { left: 0, top: 0, right: 420, bottom: 240 };
  const obstacle = { left: 170, top: 140, right: 260, bottom: 176 };
  const label = { getClientRects: () => [obstacle], getBoundingClientRect: () => obstacle };
  const parent = Object.assign(new HTMLElement(), { getBoundingClientRect: () => bounds, querySelectorAll: () => [label] });
  const canvas = { clientWidth: 420, clientHeight: 240, getBoundingClientRect: () => bounds };
  let hovered = false;
  const bar = { offsetParent: parent, offsetWidth: 80, offsetHeight: 28, style: {}, dataset: {}, matches: () => hovered,
    getBoundingClientRect() { return { left: parseInt(this.style.left), top: parseInt(this.style.top), width: 80, height: 28 }; } };
  const anchor = { left: 170, top: 90, right: 260, bottom: 128 };
  positionCameraToolbar(bar, canvas, anchor);
  assert.ok(parseInt(bar.style.top) + 28 < obstacle.top, 'the toolbar must clear the label beneath the camera');
  const position = { ...bar.style };
  hovered = true;
  const moved = { ...anchor, right: 360, left: 270 };
  positionCameraToolbar(bar, canvas, moved);
  assert.deepEqual(bar.style, position);
  hovered = false;
  positionCameraToolbar(bar, canvas, moved);
  assert.notEqual(bar.style.left, position.left);
  bar.dataset.manual = 'true';
  bar.style.left = '12px';
  positionCameraToolbar(bar, canvas, moved);
  assert.equal(bar.style.left, '12px', 'keep the dragged position while the camera anchor is unchanged');
});
