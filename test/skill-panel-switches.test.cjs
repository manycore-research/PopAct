const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const React = require('react');
const { createRoot } = require('react-dom/client');
const jsx = require('react/jsx-runtime');
const ts = require('typescript');

test('saving one skill leaves the other switches enabled', async t => {
  let skills = ['first-skill', 'second-skill'].map(name => ({ name, enabled: true, bundled: true }));
  const saves = new Map();
  const switches = new Map();
  const pass = ({ children }) => React.Children.toArray(children);
  const withoutHostNodes = ({ children }) => React.Children.map(children, child => React.isValidElement(child) ? child : null);
  const render = (create, type, props, key) => create(typeof type === 'string' ? withoutHostNodes : type, props, key);
  const modules = {
    'react/jsx-runtime': { jsx: render.bind(null, jsx.jsx), jsxs: render.bind(null, jsx.jsxs), Fragment: React.Fragment },
    './language': { useLanguage: () => ({ t: (key, values) => values?.name ?? key }) },
    './components/ui/sidebar': { SidebarInset: pass },
    './components/ui/tabs': {
      TabsRoot: pass, TabsList: () => null,
      TabsPanel: ({ value, children }) => value === 'bundled' ? children : null
    },
    './components/ui/button': { Button: () => null },
    './components/ui/switch': { Switch: props => { switches.set(props['aria-label'], props); return null; } },
    './components/ui/dialog': {},
    './components/ui/empty': { Empty: () => null },
    './skill-details': {}
  };
  const studio = {
    listSkills: async () => skills,
    onSkillsChanged: () => () => {},
    setSkillEnabled: t.mock.fn((name, enabled) => new Promise(resolve => {
      saves.set(name, () => {
        skills = skills.map(skill => skill.name === name ? { ...skill, enabled } : skill);
        resolve();
      });
    }))
  };
  const fileName = require.resolve('../src/renderer/skills-panel.tsx');
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  });
  const exports = {};
  const window = { studio, HTMLIFrameElement: class {} };
  runInNewContext(outputText, { exports, window, require: id => modules[id] ?? require(id) });
  global.window = window;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    try {
      await React.act(() => root.unmount());
    } finally {
      delete global.window;
      delete global.IS_REACT_ACT_ENVIRONMENT;
    }
  });

  const first = () => switches.get('first-skill');
  const second = () => switches.get('second-skill');
  await React.act(() => root.render(React.createElement(exports.default)));
  assert.deepEqual([first().disabled, second().disabled], [false, false]);
  await React.act(() => first().onCheckedChange(false));
  assert.deepEqual([first().disabled, second().disabled], [true, false]);
  assert.equal(second().checked, true);
  await React.act(() => second().onCheckedChange(false));
  assert.deepEqual(studio.setSkillEnabled.mock.calls.map(call => Array.from(call.arguments)), [
    ['first-skill', false, 'bundled'],
    ['second-skill', false, 'bundled']
  ]);
  await React.act(() => saves.get('second-skill')());
  assert.deepEqual([first().disabled, second().disabled], [true, false]);
  assert.equal(second().checked, false);
  await React.act(() => saves.get('first-skill')());
  assert.deepEqual([first().disabled, second().disabled], [false, false]);
  assert.deepEqual([first().checked, second().checked], [false, false]);
});
