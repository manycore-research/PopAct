const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { posix } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const React = require('react');
const { createRoot } = require('react-dom/client');
const ts = require('typescript');

const noop = () => {};
const listen = () => noop;
const sources = new Map();

function find(node, type) {
  if (React.isValidElement(node) && node.type === type) return node.props;
  const children = Array.isArray(node) ? node : [node?.props?.children].filter(Boolean);
  for (const child of children) {
    const match = find(child, type);
    if (match) return match;
  }
}

// Run real React effects without mounting the desktop UI or touching the system clipboard.
async function render(t, file, name, props, studio, globals = {}) {
  const fileName = require.resolve('../src/renderer/' + file + '.tsx');
  if (!sources.has(file)) sources.set(file, ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText);
  const window = Object.assign(new EventTarget(), { studio, setTimeout, clearTimeout, HTMLIFrameElement: class {} });
  const modules = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    './i18n/language': { useLanguage: () => ({ t: key => key }) },
    './components/ui/button': { Button: 'button' },
    './components/ui/toast': { Toast: 'toast', WindowToast: 'warning' },
    './viewport-controls/viewport-tooltip': { ViewportTooltip: 'tooltip' },
    './components/ui/dialog': { Dialog: 'dialogRoot', DialogContent: 'dialog' },
    './home/home-page': { HomePage: 'home' },
    './account/use-star-activity': { useStarActivity: noop },
    './lib/preferences': { readPreference: () => null },
    '../shared/recent-projects': require('../dist/node/shared/recent-projects'),
    '../shared/scene-subscription': require('../dist/node/shared/scene-subscription'),
    '../shared/workspace-tabs': require('../dist/node/shared/workspace-tabs')
  };
  const exports = {};
  runInNewContext(sources.get(file), { exports, window, clearTimeout, setTimeout, ...globals,
    require(id) {
      if (!id.startsWith('.')) return modules[id] ?? {};
      const path = posix.join(posix.dirname(file), id);
      return modules[path.startsWith('../') ? path : './' + path] ?? {};
    }
  });
  let tree;
  function Harness() {
    tree = exports[name](props);
    return null;
  }
  const previous = { window: global.window, act: global.IS_REACT_ACT_ENVIRONMENT };
  global.window = window;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(() => root.unmount());
    if (previous.window === undefined) delete global.window;
    else global.window = previous.window;
    if (previous.act === undefined) delete global.IS_REACT_ACT_ENVIRONMENT;
    else global.IS_REACT_ACT_ENVIRONMENT = previous.act;
  });
  await React.act(() => root.render(React.createElement(Harness)));
  return type => find(tree, type);
}

for (const error of ['getActiveScene', 'listUnavailableProjectFiles', 'listLocalProjects']) {
  test('only a catalog failure blocks project actions: ' + error, async t => {
    const catalog = Promise.withResolvers();
    const files = Promise.withResolvers();
    const studio = {
      onProjectDeleted: listen, onProjectSummaryChanged: listen, onSceneInteraction: listen, onSceneChanged: listen,
      getActiveScene: async () => { if (error === 'getActiveScene') throw new Error(error); return null; },
      listLocalProjects: () => catalog.promise, listUnavailableProjectFiles: () => files.promise
    };
    const get = await render(t, 'app', 'App', {}, studio);
    const project = { projectId: 'p', updatedAt: 1 };
    await React.act(async () => {
      if (error === 'listLocalProjects') catalog.reject(new Error(error));
      else catalog.resolve([project]);
    });
    await React.act(async () => {
      if (error === 'listUnavailableProjectFiles') files.reject(new Error(error));
      else files.resolve([]);
    });
    if (error === 'listLocalProjects') {
      assert.equal(get('home').status, 'failed');
      studio.listLocalProjects = async () => [project];
      await React.act(async () => get('home').onRetry());
    } else assert.ok(get('warning'));
    assert.equal(get('home').status, 'ready');
    assert.equal(get('home').recent[0].projectId, 'p');
  });
}
