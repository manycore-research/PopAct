const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const React = require('react');
const { createRoot } = require('react-dom/client');
const ts = require('typescript');

test('an open gallery stays mounted while completed exports refresh the video list', async t => {
  const file = require.resolve('../src/renderer/project-gallery.tsx');
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  let exportChanged;
  let dialog;
  let loads = 0;
  const off = () => {};
  const window = { HTMLIFrameElement: class {}, setTimeout, clearTimeout, studio: {
    listFrames: async () => [],
    listGalleryVideos: async id => {
      assert.equal(id, 'project');
      loads++;
      return [];
    },
    onVideoExport: callback => {
      exportChanged = callback;
      return () => { exportChanged = undefined; };
    },
    onCloudVideosChanged: () => off,
    onFramesChanged: () => off
  } };
  const modules = {
    '../shared/frame-render': require('../dist/node/shared/frame-render'),
    './offline-gallery': { useOfflineGallery: () => offlineGallery },
    './gallery-arrival': { useGalleryArrivals: () => ({ unseen: 0 }) },
    './components/ui/dialog': { Dialog: props => { if (props.open) dialog = props; return null; } },
    './language': { useLanguage: () => ({ t: key => key, language: 'en' }) },
    './session': { useSession: () => ({}) },
    './card-time': { cardTimeRefreshDelay: () => 60_000 }
  };
  const offlineGallery = { videos: [], markSeen: off };
  const exports = {};
  runInNewContext(outputText, { exports, window, document: new EventTarget(), require: id =>
    modules[id] ?? (id.startsWith('.') ? {} : require(id)) });
  t.mock.method(console, 'error');
  const previousWindow = global.window;
  const previousAct = global.IS_REACT_ACT_ENVIRONMENT;
  global.window = window;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(() => root.unmount());
    global.window = previousWindow;
    global.IS_REACT_ACT_ENVIRONMENT = previousAct;
  });
  const open = () => root.render(React.createElement(exports.ProjectGallery, { projectId: 'project', onClose: off }));
  await React.act(open);
  assert.equal(dialog.open, true);
  assert.equal(loads, 1);
  await React.act(() => exportChanged({ projectId: 'project', state: 'completed' }));
  assert.equal(loads, 2);
  await React.act(() => root.render(null));
  assert.equal(exportChanged, undefined);
  await React.act(open);
  assert.equal(dialog.open, true);
  assert.equal(loads, 3);
  assert.equal(console.error.mock.callCount(), 0);
});
