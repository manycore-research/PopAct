const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

function loadRenderer(name, studio, modules) {
  const file = require.resolve('../src/renderer/' + name + '.tsx');
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  runInNewContext(outputText, { exports, window: { studio }, require: id =>
    modules[id] ?? (id.startsWith('.') ? {} : require(id)) });
  return exports;
}

test('settings shows the short version and origin; only the official check action contacts the updater', async () => {
  const version = '1.0.1-20261222.1549';
  for (const [source, label] of [['source', 'sourceRun'], ['self-built', 'selfBuilt'], ['unknown', 'unknownSource'], ['official', 'official']]) {
    let checks = 0;
    const studio = { releaseVersion: version, releaseSource: source, checkClientUpdate: async () => {
      checks++;
      return { phase: 'current' };
    } };
    const actions = new Map();
    const content = ({ children }) => children;
    const button = ({ children, onClick }) => {
      actions.set(renderToStaticMarkup(children), onClick);
      return React.createElement('button', null, children);
    };
    const modules = {
      '../i18n/language': { useLanguage: () => ({ t: key => key }) },
      '../components/ui/popover': { Popover: content, PopoverContent: content, PopoverTrigger: () => null },
      '../components/ui/sidebar': { SidebarMenuButton: button },
      '../components/ui/label': { Label: content },
      '../i18n/language-select': { LanguageSelect: () => null },
      '../lib/utils': { cn: () => '' },
      'lucide-react': new Proxy({}, { get: () => () => null })
    };
    modules['./client-update-panel'] = loadRenderer('account/client-update-panel', studio, modules);
    const { AccountMenu } = loadRenderer('account/account-menu', studio, modules);
    const html = renderToStaticMarkup(React.createElement(AccountMenu, { collapsed: false }));
    assert.ok(html.includes('1.0.1 · updates.' + label), source);
    assert.ok(!html.includes(version), 'Keep the build stamp in version details');
    const info = [...actions.keys()].find(key => key.includes('updates.versionInfo'));
    actions.get(info)();
    assert.equal(checks, 0, 'Opening version details should work offline');
    assert.equal(actions.has('updates.check'), source === 'official', source);
    if (source === 'official') {
      actions.get('updates.check')();
      assert.equal(checks, 1);
    }
  }
});
