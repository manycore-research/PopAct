const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const React = require('react');
const { createRoot } = require('react-dom/client');
const jsx = require('react/jsx-runtime');
const ts = require('typescript');
const generationProfiles = require('../dist/node/shared/generation-profiles');

function loadRenderer(t, fileName, studio, modules) {
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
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
  return { exports, root };
}

async function mount(t, { signedIn, officialGeneration }) {
  let action;
  let error;
  const calls = [];
  const profile = { id: 'custom-model', provider: 'Tripo' };
  const initialGeneration = {
    profiles: [profile], defaultId: profile.id, enabledIds: officialGeneration ? [profile.id, null] : [profile.id]
  };
  const services = ['generation', 'image', 'video'].map(id => ({ id, name: id, description: id, icon: () => null }));
  const studio = {
    generationProfiles: async () => initialGeneration,
    mediaProfiles: async () => [],
    officialMediaSettings: async () => ({ image: { enabled: false, model: null }, video: { enabled: false, model: null } }),
    async selectOfficialGeneration(access) {
      calls.push(['generation', access]);
      return { ...initialGeneration, enabledIds: [profile.id, null] };
    },

  };
  const withoutHostNodes = ({ children, role }) => {
    if (role === 'alert') error = children;
    return React.Children.map(children, child => React.isValidElement(child) ? child : null);
  };
  const wrap = create => (type, props, key) => create(typeof type === 'string' ? withoutHostNodes : type, props, key);
  const modules = {
    'react/jsx-runtime': { ...jsx, jsx: wrap(jsx.jsx), jsxs: wrap(jsx.jsxs) },
    './public-services': { publicServices: services },
    './components/ui/button': { Button: props => {
      if (props.children === 'api.enableOfficialApis') action = props;
      return null;
    } },
    './components/ui/sidebar': { SidebarInset: ({ children }) => {
      action = undefined;
      error = undefined;
      return React.Children.toArray(children);
    } },
    './lib/preferences': { readPreference: () => null },
    './language': { useLanguage: () => ({ t: key => key }) },
    './api-service-icon': { ApiServiceIcon: () => null },
    './plugin-editor': {},
    './media-api-editor': {},
    './plugin-settings': { legacyGenerationSettings: () => initialGeneration },
    '../shared/generation-profiles': generationProfiles,
    './session': { useSession: () => ({
      signedIn, changeSession: async signIn => { calls.push(['sign-in', signIn]); }
    }) }
  };
  const { exports, root } = loadRenderer(t, require.resolve('../src/renderer/plugins-page.tsx'), studio, modules);
  await React.act(async () => root.render(React.createElement(exports.default)));
  return { action: () => action, error: () => error, calls };
}

test('the API shortcut opens sign-in when the user is signed out', async t => {
  const { action, calls } = await mount(t, { signedIn: false, officialGeneration: true });
  assert.equal(action().disabled, false);
  await React.act(async () => { await action().onClick(); });
  assert.deepEqual(calls, [['sign-in', true]]);
});

test('the API shortcut enables official model generation and then hides', async t => {
  const { action, calls } = await mount(t, { signedIn: true, officialGeneration: false });
  await React.act(async () => { await action().onClick(); });
  assert.deepEqual(calls, [['generation', 'enabled']]);
  assert.equal(action(), undefined);
});

async function mountMediaEditor(t, { kind, model, catalog, tab }) {
  let submit;
  let sources;
  let modelSelect;
  const access = new Map();
  const calls = [];
  const childrenOnly = ({ children }) => React.Children.map(children, child => React.isValidElement(child) ? child : null);
  const wrap = create => (type, props, key) => {
    if (type === 'form') submit = props.onSubmit;
    return create(typeof type === 'string' ? childrenOnly : type, props, key);
  };
  const modules = {
    'react/jsx-runtime': { ...jsx, jsx: wrap(jsx.jsx), jsxs: wrap(jsx.jsxs) },
    '@base-ui/react/tabs': { Tabs: { Root: childrenOnly, List: () => null, Tab: () => null,
      Panel: props => props.value === tab ? childrenOnly(props) : null } },
    './api-config-dialog': { ApiConfigDialog: props => {
      sources = [...props.enabledSources];
      return childrenOnly(props);
    } },
    './components/ui/input': {},
    './components/ui/label': { Label: childrenOnly },
    './components/ui/button': {},
    './components/ui/select': { Select: props => { modelSelect = props; return null; } },
    './gateway-model-picker': {},
    './plugin-editor': { SkillAccess: props => { access.set(props.label, props); return null; } },
    './language': { useLanguage: () => ({ t: (key, args) => args ? key + ' ' + args.model : key }) },
    './session': { useSession: () => ({ signedIn: true }) },
    '../shared/media-generation': require('../dist/node/shared/media-generation')
  };
  const studio = { officialMediaCatalog: async () => catalog };
  const { exports, root } = loadRenderer(t, require.resolve('../src/renderer/media-api-editor.tsx'), studio, modules);
  await React.act(async () => root.render(React.createElement(exports.MediaApiEditor, {
    kind, profiles: [], official: { enabled: false, model },
    onOfficial: async change => { calls.push(change); },
    onClose: () => {}
  })));
  return {
    submit: () => submit({ preventDefault() {} }),
    sources: () => sources,
    modelSelect: () => modelSelect,
    access,
    calls
  };
}

test('video enhancement remains selectable through the official provider', async t => {
  const { submit, sources, access, calls } = await mountMediaEditor(t, {
    kind: 'video', model: 'video:16', catalog: { items: [] }, tab: 'connection'
  });
  assert.deepEqual(sources(), []);
  assert.equal(access.get('api.videoEnhancement').enabled, false);
  await React.act(() => access.get('api.videoEnhancement').onChange(true));
  assert.deepEqual(sources(), ['official']);
  await React.act(submit);
  assert.equal(calls.length, 1);
  assert.deepEqual({ ...calls[0] }, { kind: 'video', enabled: true, model: 'video:16' });
});

test('the official media default uses a catalog name or a generic label and saves as site-managed', async t => {
  for (const { kind, defaultId, items, label } of [
    {
      kind: 'image', defaultId: 'image:11',
      items: [{ model_id: 'image:11', display_name: 'Catalog image model' }],
      label: 'api.officialDefaultWithModel Catalog image model'
    },
    {
      kind: 'video', defaultId: 'video:16',
      items: [{ model_id: 'video:20', display_name: 'Catalog video model' }],
      label: 'api.followOfficialDefault'
    }
  ]) {
    await t.test(kind, async t => {
      const { submit, modelSelect, calls } = await mountMediaEditor(t, {
        kind, model: items[0].model_id, catalog: { items, default_model_id: defaultId }, tab: 'models'
      });
      const select = modelSelect();
      const siteDefault = select.items[0];
      assert.equal(siteDefault.label, label);
      assert.equal(select.items[1].label, items[0].display_name);
      await React.act(() => select.onChange(siteDefault.value));
      assert.equal(modelSelect().value, siteDefault.value);
      await React.act(submit);
      assert.deepEqual({ ...calls[0] }, { kind, enabled: false, model: null });
    });
  }
});
