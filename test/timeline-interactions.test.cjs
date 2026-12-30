const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { createRoot } = require('react-dom/client');

require.extensions['.ts'] = (module, file) => {
  module._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, file);
};
const { startTimelineDrag } = require('../src/renderer/timeline/timeline-pointer-drag.ts');
const { useTimelineMarquee } = require('../src/renderer/timeline/timeline-marquee.ts');
const { usePlaybackShortcut } = require('../src/renderer/timeline/timeline-position.ts');
const { visibleSegment, layoutShotMode } = require('../src/renderer/viewport-controls/path-mode-position.ts');

const { shotKey, lightKey, objectKey } = require('../src/shared/timeline-clips.ts');
function timeline(t) {
  let frame, captured;
  t.mock.method(globalThis, 'requestAnimationFrame', callback => { frame = callback; return 1; });
  t.mock.method(globalThis, 'cancelAnimationFrame', () => { frame = undefined; });
  const head = { getBoundingClientRect: () => ({ bottom: 20 }), querySelector: () => axis };
  const scroll = { scrollLeft: 0, scrollTop: 0, querySelector: selector => selector === '.timeline-axis' ? axis : head,
    getBoundingClientRect: () => ({ left: 0, right: 340, top: 0, bottom: 140 }) };
  const axis = { getBoundingClientRect: () => ({ left: 40 - scroll.scrollLeft }) };
  const clip = { dataset: { shot: 'new' }, getBoundingClientRect: () => ({
    left: 342 - scroll.scrollLeft, right: 360 - scroll.scrollLeft, top: 143 - scroll.scrollTop, bottom: 155 - scroll.scrollTop
  }) };
  const rows = Object.assign(new EventTarget(), {
    closest: selector => selector === '.timeline-scroll' ? scroll : { focus() {} },
    querySelectorAll: () => [clip],
    setPointerCapture: id => { captured = id; }, hasPointerCapture: id => captured === id,
    releasePointerCapture: () => { captured = undefined; }
  });
  const down = { currentTarget: rows, target: { closest: selector => selector === '.timeline-lane' ? {} : null },
    pointerId: 1, clientX: 120, clientY: 60, button: 0, altKey: false };
  function pointer(type, x, y) {
    rows.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX: x, clientY: y, altKey: false }));
  }
  return { down, pointer, scroll, frame: () => frame?.(32), escape() {
    window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' }));
  } };
}

function installGlobals(t) {
  global.window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {} });
  global.requestAnimationFrame = () => {};
  global.cancelAnimationFrame = () => {};
  t.after(() => {
    delete global.window;
    delete global.requestAnimationFrame;
    delete global.cancelAnimationFrame;
  });
}

test('project Space owns both key events and toggles playback once per press outside text entry', async t => {
  installGlobals(t);
  global.HTMLElement = class { closest() { return null; } };
  global.HTMLInputElement = class extends HTMLElement {};
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(() => {
    delete global.HTMLElement;
    delete global.HTMLInputElement;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  let toggles = 0;
  function Harness({ canPlay }) {
    usePlaybackShortcut(canPlay, () => toggles++);
    return null;
  }
  const button = Object.assign(new HTMLElement(), { tagName: 'BUTTON' });
  function key(type, target, options = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), { code: 'Space', ...options });
    Object.defineProperty(event, 'target', { value: target });
    return window.dispatchEvent(event);
  }
  await React.act(() => root.render(React.createElement(Harness, { canPlay: true })));
  try {
    let delivered = 0;
    window.addEventListener('keydown', () => delivered++);
    window.addEventListener('keyup', () => delivered++);
    assert.equal(key('keydown', button), false);
    assert.equal(key('keydown', button, { repeat: true }), false);
    assert.equal(key('keyup', button), false);
    assert.equal(toggles, 1);
    assert.equal(delivered, 0, 'focused controls must receive neither half of the shortcut');
    assert.equal(key('keydown', Object.assign(new HTMLInputElement(), { type: 'checkbox' })), false);
    assert.equal(toggles, 2);
    const tile = Object.assign(new HTMLElement(), { closest: selector => selector.includes('.shooting-panel') ? button : null });
    const cameraOption = Object.assign(new HTMLInputElement(), { type: 'checkbox', closest: selector => selector.includes('.preview-camera-picker') ? button : null });
    const aspectOption = Object.assign(new HTMLElement(), { closest: selector => selector.includes('[role="listbox"]') ? button : null });
    const orientation = Object.assign(new HTMLElement(), { closest: selector => selector.includes('[data-editor-orientation]') ? button : null });
    for (const target of [tile, cameraOption, aspectOption, orientation]) {
      assert.equal(key('keydown', target), true, 'Space must reach the focused preview control');
      assert.equal(key('keyup', target), true, 'The native preview control must be able to complete activation');
    }
    const videoPreview = Object.assign(new HTMLElement(), {
      closest: selector => selector === '[data-gallery-preview="video"]' ? button : null,
    });
    assert.equal(key('keydown', videoPreview), true, 'the video preview receives Space before the timeline can toggle');
    assert.equal(key('keyup', videoPreview), true, 'the video preview also receives the release');
    for (const target of [
      Object.assign(new HTMLInputElement(), { type: 'text' }),
      Object.assign(new HTMLElement(), { tagName: 'TEXTAREA' }),
      Object.assign(new HTMLElement(), { isContentEditable: true })
    ]) assert.equal(key('keydown', target), true);
    assert.equal(key('keydown', button, { isComposing: true }), true);
    assert.equal(key('keydown', button, { ctrlKey: true }), true);
    await React.act(() => root.render(React.createElement(Harness, { canPlay: false })));
    assert.equal(key('keydown', button), false, 'an unavailable timeline still reserves Space');
    assert.equal(toggles, 2);
  } finally {
    await React.act(() => root.unmount());
  }
  assert.equal(key('keydown', button), true, 'leaving the project restores normal key handling');
});

test('clip drag includes horizontal edge scrolling and Escape discards the gesture before pointerup', t => {
  installGlobals(t);
  const ui = timeline(t);
  const preview = [];
  let commits = 0, cancellations = 0;
  const options = { scroll: 'horizontal', move: point => preview.push(point), end: () => commits++, cancel: () => cancellations++ };
  startTimelineDrag(ui.down, options);
  ui.pointer('pointermove', 340, 140);
  ui.frame();
  assert.ok(ui.scroll.scrollLeft > 0);
  assert.equal(ui.scroll.scrollTop, 0);
  assert.equal(preview.at(-1).dx, 220 + ui.scroll.scrollLeft);
  ui.escape();
  ui.pointer('pointerup', 340, 140);
  assert.deepEqual([commits, cancellations], [0, 1]);
  startTimelineDrag(ui.down, options);
  ui.pointer('pointermove', 0, 100);
  assert.equal(preview.at(-1).dx, -120, 'trimming past zero retains the unclamped pointer distance');
  ui.pointer('pointerup', 0, 100);
  assert.deepEqual([commits, cancellations], [1, 1]);
});

test('marquee previews clips reached by two-axis scrolling, restores on Escape and commits an additive release', async t => {
  installGlobals(t);
  const ui = timeline(t);
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  const previous = new Set([shotKey('old')]);
  let marquee;
  const commits = [];
  function Harness() {
    marquee = useTimelineMarquee(previous, false, ids => commits.push([...ids]));
    return null;
  }
  try {
    await React.act(() => root.render(React.createElement(Harness)));
    for (const finish of ['cancel', 'release']) {
      ui.scroll.scrollLeft = ui.scroll.scrollTop = 0;
      await React.act(() => marquee.start({ ...ui.down, shiftKey: true }));
      await React.act(() => ui.pointer('pointermove', 340, 140));
      assert.deepEqual([...marquee.selection], [shotKey('old')]);
      await React.act(() => ui.frame());
      assert.deepEqual([...marquee.selection], [shotKey('old'), shotKey('new')]);
      assert.ok(ui.scroll.scrollLeft > 0 && ui.scroll.scrollTop > 0);
      if (finish === 'cancel') {
        await React.act(() => ui.escape());
        assert.equal(marquee.selection, undefined);
        assert.deepEqual([...previous], [shotKey('old')]);
        assert.deepEqual(commits, []);
      } else await React.act(() => ui.pointer('pointerup', 340, 140));
    }
    assert.deepEqual(commits, [[shotKey('old'), shotKey('new')]]);
  } finally {
    await React.act(() => root.unmount());
    delete global.IS_REACT_ACT_ENVIRONMENT;
  }
});

test('one marquee adds camera, light, character and prop clips and ignores duplicate child rows', async t => {
  installGlobals(t);
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  const ui = timeline(t);
  let marquee, committed;
  const previous = new Set([shotKey('old')]);
  function Harness() {
    marquee = useTimelineMarquee(previous, false, ids => { committed = ids; });
    return null;
  }
  try {
    await React.act(() => root.render(React.createElement(Harness)));
    const datasets = [{ shot: 'cam' }, { lightStart: '0', refOwner: 'lamp' }, { characterPath: 'original', refOwner: 'prop' },
      { characterClip: 'walk', refOwner: 'actor' }, { characterClip: 'walk', refOwner: 'actor' }];
    ui.down.currentTarget.querySelectorAll = () => datasets.map(dataset => ({ dataset,
      getBoundingClientRect: () => ({ left: 130, right: 150, top: 70, bottom: 90 }) }));
    await React.act(() => marquee.start({ ...ui.down, shiftKey: true }));
    await React.act(() => ui.pointer('pointermove', 200, 110));
    const expected = new Set([shotKey('old'), shotKey('cam'), lightKey({ id: 'lamp', startMs: 0 }),
      objectKey({ id: 'prop', segmentId: 'original' }), objectKey({ id: 'actor', clipId: 'walk' })]);
    assert.deepEqual(marquee.selection, expected);
    await React.act(() => ui.pointer('pointerup', 200, 110));
    assert.deepEqual(committed, expected);
  } finally {
    await React.act(() => root.unmount());
    delete global.IS_REACT_ACT_ENVIRONMENT;
  }
});

test('the path mode toolbar follows visible path segments and hides after the last segment leaves the viewport', () => {
  const viewport = { left: 0, top: 0, width: 320, height: 190 };
  const geometry = { viewport, size: { width: 100, height: 28 }, obstacles: [], stations: [] };
  const segment = visibleSegment('move', { x: -80, y: 95 }, { x: 410, y: 95 }, 320, 190);
  assert.equal(segment.from.x, 0);
  assert.equal(segment.to.x, 320);
  const placed = layoutShotMode({ ...geometry, segments: [segment] });
  assert.equal(placed.anchorId, 'move');
  assert.ok(Math.abs(placed.center.y - 95) >= 14);
  assert.equal(visibleSegment('outside', { x: -3, y: 4 }, { x: 2, y: -8 }, 320, 190), undefined);
  assert.equal(layoutShotMode({ ...geometry, previous: placed, segments: [] }), undefined);
});

test('a group snaps using the far end of a second clip, bypasses snapping with Alt and cancels every preview', async t => {
  const { useClipGroup } = require('../src/renderer/timeline/timeline-clip-group.ts');
  const { timelineClipEdit, timelineClips } = require('../src/shared/timeline-clips.ts');
  installGlobals(t);
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  const range = (id, start, end) => ({ start, end, shot: { id, cameraId: id, startMs: start, durationMs: end - start } });
  const ranges = [range('a', 100, 200), range('b', 500, 635), range('fixed', 755, 935)];
  const entries = timelineClips(ranges, [], [], []);
  const selection = new Set([entries[0].key, entries[1].key]);
  let group, hint, saved = 0;
  const batch = { entries, selection, plan: (keys, focus) => timelineClipEdit(entries, keys, focus, ranges, [], [], []),
    commit() { saved++; } };
  function Harness() {
    group = useClipGroup(batch, selection, 1000, 1000, 20, ms => { hint = ms; });
    return null;
  }
  try {
    await React.act(() => root.render(React.createElement(Harness)));
    const drag = group.gesture(entries[0].key);
    const snapped = drag.timing(118, true);
    assert.equal(snapped.startMs, 220);
    assert.equal(hint, 755);
    assert.equal(drag.timing(118, false).startMs, 218);
    assert.equal(drag.timing(98, true).startMs, 198, 'Selected original endpoints do not attract their own drag');
    await React.act(() => drag.preview(snapped));
    assert.deepEqual([...group.shown.values()].map(s => s.startMs), [220, 620]);
    await React.act(() => drag.preview());
    assert.equal(group.shown.size, 0);
    assert.equal(saved, 0);
  } finally {
    await React.act(() => root.unmount());
    delete global.IS_REACT_ACT_ENVIRONMENT;
  }
});

test('deleting or opening the menu during a clip drag cancels its pending move exactly once', t => {
  installGlobals(t);
  const ui = timeline(t);
  for (const trigger of ['Delete', 'Backspace', 'contextmenu']) {
    const calls = [];
    startTimelineDrag(ui.down, { scroll: 'horizontal', cancelOnDelete: true,
      move() { calls.push('preview'); }, cancel() { calls.push('cancel'); }, end() { calls.push('commit'); } });
    ui.pointer('pointermove', 150, 60);
    if (trigger === 'contextmenu') ui.down.currentTarget.dispatchEvent(new Event('contextmenu'));
    else window.dispatchEvent(Object.assign(new Event('keydown'), { key: trigger }));
    ui.pointer('pointerup', 150, 60);
    assert.deepEqual(calls, ['preview', 'cancel'], trigger);
  }
});
