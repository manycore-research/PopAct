const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');
const { runInNewContext } = require('node:vm');

const { outputText } = ts.transpileModule(readFileSync(require.resolve('../src/renderer/gallery-video-playback.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
});
const playback = {};
runInNewContext(outputText, { exports: playback, AbortController });

class Video extends EventTarget {
  currentTime = 0;
  readyState = 4;
  paused = true;
  constructor(duration) { super(); this.duration = duration; }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
  emit(type) { this.dispatchEvent(new Event(type)); }
}

test('compare playback shares transport, waits for both decoders and replays from the common end', () => {
  const left = new Video(10);
  const right = new Video(8);
  let state;
  const controls = playback.linkGalleryVideos(left, right, value => { state = value; }, assert.fail);
  assert.equal(state.duration, 8);
  controls.toggle();
  assert.deepEqual([left.paused, right.paused], [false, false]);
  controls.seek(3.5);
  assert.deepEqual([left.currentTime, right.currentTime], [3.5, 3.5]);
  right.readyState = 2;
  right.emit('waiting');
  assert.deepEqual([left.paused, right.paused], [true, true]);
  right.readyState = 4;
  right.emit('canplay');
  assert.deepEqual([left.paused, right.paused], [false, false]);
  left.currentTime = 4;
  left.emit('timeupdate');
  assert.equal(right.currentTime, 4);
  controls.toggle();
  right.emit('canplay');
  assert.deepEqual([left.paused, right.paused], [true, true]);
  controls.seek(9);
  assert.deepEqual([left.currentTime, right.currentTime], [8, 8]);
  controls.toggle();
  assert.deepEqual([left.currentTime, right.currentTime], [0, 0]);
  right.emit('ended');
  assert.deepEqual([state.time, state.playing], [8, false]);
  controls.dispose();
  left.currentTime = 5;
  left.emit('timeupdate');
  assert.equal(state.time, 8);
});

test('gallery comparison displays each side’s specs and toggles both videos with Space', async t => {
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const file = require.resolve('../src/renderer/gallery-comparison.tsx');
  const component = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  let slider, overlay, mediaSources, labels, visibility, onResize, showDialog, dialog, playhead;
  const progress = { valueAsNumber: 0 };
  const frames = new Map();
  let nextFrameId = 0;
  const videos = [];
  let surfaceWidth = 400;
  const mountedRefs = new WeakSet();
  function inspect(element) {
    if (!React.isValidElement(element)) return;
    if (element.props.role === 'slider') slider = element.props;
    if (element.type === 'input' && element.props.type === 'range') playhead = element.props;
    if (element.props.style?.clipPath) overlay = element.props.style;
    if (element.type === 'img' || element.type === 'video') mediaSources.push(element.props.src);
    const classes = element.props.className?.split(' ');
    const side = classes?.includes('left-0') ? 'left' : classes?.includes('right-0') ? 'right' : undefined;
    const ref = element.props.ref;
    if (ref && !mountedRefs.has(ref)) {
      mountedRefs.add(ref);
      const node = element.type === 'video' ? new Video(10) : element.type === 'input' ? progress : {
        getBoundingClientRect: () => ({ left: 100, width: side ? (side === 'left' ? 80 : 100) : surfaceWidth }),
      };
      if (element.type === 'video') videos.push(node);
      if (typeof ref === 'function') ref(node);
      else ref.current = node;
    }
    if (side) {
      visibility[side] = element.props.style.visibility;
      labels[side] = React.Children.toArray(element.props.children).map(badge => {
        const content = badge.props.children;
        return React.isValidElement(content) ? content.props.children : content;
      });
    }
    React.Children.forEach(element.props.children, inspect);
  }
  const modules = {
    './components/ui/dialog': { DialogTitle: 'h2', DialogContent: ({ children, ...props }) => {
      dialog = props;
      const [mounted, setMounted] = React.useState(false);
      showDialog = () => setMounted(true);
      React.useLayoutEffect(() => {
        if (!mounted) return;
        mediaSources = [];
        labels = {};
        visibility = {};
        React.Children.forEach(children, inspect);
      }, [children, mounted]);
      return null;
    } },
    '../shared/frame-render': require('../dist/node/shared/frame-render'),
    './components/ui/badge': { Badge: 'span' },
    './components/ui/button': { Button: 'button' },
    './language': { useLanguage: () => ({ t: key => key }) },
    './gallery-media-viewer': { useFrameImage: item => ({ src: item.id }) },
    './gallery-video-playback': playback
  };
  const exports = {};
  class ResizeObserver {
    constructor(callback) { onResize = callback; }
    observe() {}
    disconnect() {}
  }
  runInNewContext(component.outputText, {
    exports, ResizeObserver, require: id => modules[id] ?? require(id),
    requestAnimationFrame(callback) {
      const id = ++nextFrameId;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame: id => frames.delete(id),
  });
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { HTMLIFrameElement: class {} };
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  async function pressSpace(type, options = {}) {
    const event = {
      type,
      code: 'Space',
      nativeEvent: {},
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...options,
    };
    const handleKey = type === 'keydown' ? dialog.onKeyDownCapture : dialog.onKeyUpCapture;
    await React.act(() => handleKey(event));
    return [event.defaultPrevented, event.propagationStopped];
  }
  const local = { id: 'local-shot', source: 'local', state: 'ready', width: 1920, height: 1080 };
  const render = { id: 'ke-result', source: 'cloud', state: 'ready', width: 4096, height: 2304 };
  await React.act(() => root.render(React.createElement(exports.GalleryFrameComparison, { local, render })));
  await React.act(() => showDialog());
  assert.equal(typeof onResize, 'function', 'the delayed dialog mount starts measuring label widths');
  await React.act(() => onResize());
  assert.deepEqual(mediaSources, ['local-shot', 'ke-result']);
  assert.equal(dialog['data-gallery-preview'], 'image');
  assert.deepEqual(await pressSpace('keydown'), [undefined, undefined], 'image comparison leaves Space available');
  assert.deepEqual(labels, { left: ['gallery.localImage', '1080p'], right: ['gallery.keRender', '4K'] });
  assert.equal(overlay.clipPath, 'inset(0 0 0 50%)');
  let captured;
  const currentTarget = { setPointerCapture: id => { captured = id; }, hasPointerCapture: id => captured === id };
  const pointer = { isPrimary: true, button: 0, pointerId: 7, currentTarget };
  await React.act(() => slider.onPointerMove({ ...pointer, clientX: 200 }));
  assert.equal(slider['aria-valuenow'], 50);
  await React.act(() => slider.onPointerDown({ ...pointer, clientX: 300 }));
  for (const [clientX, split, left, right] of [
    [200, 25, 'visible', 'visible'],
    [490, 97.5, 'visible', 'hidden'],
    [630, 100, 'visible', 'hidden'],
    [110, 2.5, 'hidden', 'visible'],
    [60, 0, 'hidden', 'visible'],
    [300, 50, 'visible', 'visible'],
  ]) {
    await React.act(() => slider.onPointerMove({ ...pointer, clientX }));
    assert.equal(overlay.clipPath, 'inset(0 0 0 ' + split + '%)');
    assert.equal(slider.style.left, split + '%');
    assert.deepEqual(visibility, { left, right }, `label visibility at ${split}%`);
  }
  await React.act(() => slider.onPointerMove({ ...pointer, clientX: 380 }));
  assert.equal(visibility.right, 'visible');
  surfaceWidth = 300;
  await React.act(() => onResize());
  assert.equal(visibility.right, 'hidden', 'the right label no longer fits after the surface narrows');
  surfaceWidth = 1333;
  await React.act(() => onResize());
  await React.act(() => slider.onPointerMove({ ...pointer, clientX: 1262 }));
  assert.deepEqual(visibility, { left: 'visible', right: 'visible' }, 'the right label fits at an 87% split on a wide surface');

  await React.act(() => root.render(React.createElement(exports.GalleryVideoComparison, {
    localSrc: 'local-video',
    renderSrc: 'cloud-video',
    localSpecs: '1080P',
    renderSpecs: '1440P',
  })));
  await React.act(() => showDialog());
  assert.deepEqual(mediaSources, ['local-video', 'cloud-video']);
  assert.equal(dialog['data-gallery-preview'], 'video');
  assert.deepEqual(await pressSpace('keydown', { shiftKey: true }), [undefined, undefined]);
  assert.deepEqual(videos.map(video => video.paused), [true, true]);
  assert.deepEqual(await pressSpace('keydown'), [true, true]);
  assert.deepEqual(videos.map(video => video.paused), [false, false]);
  const [frameId, updateProgress] = frames.entries().next().value;
  frames.delete(frameId);
  videos[0].currentTime = 0.125;
  updateProgress();
  assert.equal(progress.valueAsNumber, 0.125, 'the playhead advances on a display frame without a timeupdate event');
  await React.act(() => playhead.onInput({ currentTarget: { valueAsNumber: 2 } }));
  assert.deepEqual(videos.map(video => video.currentTime), [2, 2], 'seeking from the range moves both videos');
  assert.equal(progress.valueAsNumber, 2, 'the playhead reflects a seek immediately');
  assert.deepEqual(await pressSpace('keydown', { repeat: true }), [true, true]);
  assert.deepEqual(await pressSpace('keyup'), [true, true]);
  assert.deepEqual(videos.map(video => video.paused), [false, false], 'holding and releasing Space only toggles once');
  assert.deepEqual(await pressSpace('keydown'), [true, true]);
  assert.deepEqual(videos.map(video => video.paused), [true, true]);
  assert.equal(frames.size, 0, 'pausing cancels the pending playhead update');
  assert.deepEqual(labels, {
    left: ['gallery.localVideo', '1080P'],
    right: ['gallery.keRender', '1440P'],
  });
});
