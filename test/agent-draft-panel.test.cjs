const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const React = require('react');
const { createRoot } = require('react-dom/client');
const ts = require('typescript');

function rendererScript(name, extension = 'tsx') {
  const fileName = require.resolve('../src/renderer/' + name + '.' + extension);
  return ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
}

const barScript = rendererScript('agents/agent-connection-bar');
const panelScript = rendererScript('agents/agent-draft-panel');
const dialogScript = rendererScript('agents/agent-connection-dialog');
const promptScript = rendererScript('agents/agent-connection-prompt', 'ts');
const projectCopyScript = rendererScript('i18n/dict/zh-CN/project-connection', 'ts');
const mcpConnection = { command: '/Studio', args: ['mcp.js'], env: { STUDIO_USER_DATA: '/studio/profile' } };

function findElement(node, match) {
  if (React.isValidElement(node) && match(node)) return node;
  for (const child of Array.isArray(node) ? node : [node?.props?.children, node?.props?.trigger].filter(Boolean)) {
    const found = findElement(child, match);
    if (found) return found;
  }
}

async function composer(t, connections, agent, initial = 'Edit the scene') {
  const content = ({ children }) => children;
  const hidden = () => null;
  const popup = { Root: content, Portal: hidden };
  const draftCalls = [];
  const clipboard = [];
  let draftText = initial;
  let range;
  const window = Object.assign(new EventTarget(), {
    studio: {
      prepareAgentDraft: async (...args) => draftCalls.push(args),
      getMcpConnection: async () => mcpConnection
    },
    getSelection: () => ({
      rangeCount: range ? 1 : 0,
      getRangeAt: () => range,
      removeAllRanges() { range = undefined; },
      addRange(next) { range = next; }
    }),
    HTMLIFrameElement: class {}
  });
  const editor = { focus() {}, replaceChildren(...parts) { draftText = parts.join(''); }, contains: () => true };
  const document = {
    createTextNode: text => text,
    createRange: () => ({ selectNodeContents() {}, collapse() {} })
  };
  const modules = {
    '@base-ui/react/popover': { Popover: popup },
    '../components/ui/button': { Button: 'button' },
    '../components/ui/dialog': {
      Dialog: 'dialog', DialogContent: content, DialogDescription: 'description', DialogFooter: content,
      DialogTitle: content, DialogTrigger: content
    },
    '../components/ui/popover': { Popover: hidden },
    '../components/ui/toast': { Toast: hidden },
    './agent-reference-picker': { useReferencePreview() {} },
    './workbuddy-launch-dialog': { WorkBuddyLaunchDialog: hidden },
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: content },
    '../lib/preferences': { readPreference: () => null, removePreference() {}, savePreference() {} },
    './agent-references': {
      restoreDraft: () => initial ? [initial] : [], sceneReferences: () => [],
      readDraft: () => [draftText], serializeDraft: parts => parts.join('')
    },
    '../i18n/language': { useLanguage: () => ({ t(key, args) {
      if (key === 'agent.composeConnected') return `${args.status} · ${key}`;
      if (key === 'agent.connectedSessions') return `${key} ${args.agent} ${args.count}`;
      return args?.agent ? `${key} ${args.agent}` : key;
    } }) },
    './use-agent-connections': { useAgentConnections: () => connections },
    '../../shared/codex-launch': {},
    './codex-launch-message': {}
  };
  function load(script) {
    const exports = {};
    runInNewContext(script, {
      exports, window, document, Node: { TEXT_NODE: 3 },
      navigator: { clipboard: { writeText: async text => clipboard.push(text) } },
      require: id => Object.hasOwn(modules, id) ? modules[id] : require(id)
    });
    return exports;
  }
  modules['../i18n/dict/zh-CN/project-connection'] = load(projectCopyScript);
  modules['./agent-connection-prompt'] = load(promptScript);
  const { AgentConnectionDialog } = modules['./agent-connection-dialog'] = load(dialogScript);
  modules['./agent-connection-bar'] = load(barScript);
  const { AgentDraftPanel } = load(panelScript);
  const { AgentConnectionBar } = modules['./agent-connection-bar'];
  let bar;
  let dialog;
  function Harness() {
    const tree = AgentDraftPanel.type({ project: { projectId: 'project', agent }, pickingPaused: false });
    const connectionBar = findElement(tree, element => element.type === AgentConnectionBar);
    const textbox = findElement(connectionBar.props.draft, element => element.props.role === 'textbox');
    textbox.props.ref.current = editor;
    bar = AgentConnectionBar(connectionBar.props);
    if (!connections.length) {
      const entry = findElement(bar, element => element.type === AgentConnectionDialog);
      dialog = AgentConnectionDialog({ ...entry.props, onCopied: () => {} });
    }
    return null;
  }
  global.window = window;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  await React.act(() => root.render(React.createElement(Harness)));
  const badge = name => findElement(bar, element => element.type === content && element.key === name && typeof element.props.label === 'string');
  return {
    panel: () => findElement(bar, element => element.type === 'section'),
    type: text => React.act(() => {
      draftText = text;
      range = {
        commonAncestorContainer: editor, startContainer: { nodeType: 3, textContent: text }, collapsed: true,
        startOffset: text.length, cloneRange() { return { ...this }; }, setStart() {}
      };
      findElement(bar, element => element.props.role === 'textbox').props.onInput();
    }),
    select: name => React.act(() => badge(name).props.children.props.onClick()),
    badgeLabel: name => badge(name).props.label,
    button: label => findElement(bar, element => element.type === 'button' && element.props['aria-label'] === label),
    copyConnection: () => React.act(async () => findElement(dialog ?? bar,
      element => element.type === 'button' && element.props.children === 'home.copyPrompt').props.onClick()),
    openConnection: () => React.act(async () => findElement(dialog, element => element.type === 'dialog').props.onOpenChange(true)),
    dialogText: elementType => findElement(dialog, element => element.type === elementType)?.props.children,
    draftCalls, clipboard
  };
}

test('switching connected agents replaces the inline composer and retains the draft', async t => {
  const draft = await composer(t, [
    { name: 'Codex', state: 'connected', connectedSessions: 2 },
    { name: 'Claude Code', state: 'connected', connectedSessions: 1 }
  ], 'Codex');
  assert.equal(draft.panel().props.hidden, true);
  assert.equal(draft.badgeLabel('Codex'), 'agent.connectedSessions Codex 2 · agent.composeConnected');
  assert.equal(draft.badgeLabel('Claude Code'), 'agent.connected Claude Code · agent.composeConnected');
  const panelId = draft.panel().props.id;
  await draft.select('Codex');
  assert.equal(draft.panel().props.hidden, false);
  assert.equal(draft.button('agent.sendToCodex').props.disabled, false);
  const textbox = () => findElement(draft.panel(), element => element.props.role === 'textbox');
  assert.equal(textbox().props['aria-placeholder'], 'agent.placeholder');
  await draft.type('Edit the scene @');
  assert.equal(textbox().props['aria-controls'], 'agent-reference-options');

  await draft.select('Claude Code');
  assert.equal(draft.panel().props.id, panelId);
  assert.equal(draft.button('agent.sendToCodex'), undefined);
  assert.equal(textbox().props['aria-controls'], undefined);
  const copy = draft.button('agent.copyToPaste Claude Code');
  assert.equal(copy.props.disabled, false);
  assert.equal(copy.props.children[0].type, require('lucide-react').Send);
  await React.act(() => copy.props.onClick());
  assert.deepEqual(draft.clipboard, ['Edit the scene @']);
  assert.deepEqual(draft.draftCalls, []);
  await React.act(() => draft.button('agent.collapse').props.onClick());
  assert.equal(draft.panel().props.hidden, true);
});

test('the localized placeholder reappears when the draft is cleared to a leftover line break', async t => {
  const draft = await composer(t, [{ name: 'Codex', state: 'connected', connectedSessions: 1 }], 'Codex', '');
  await draft.select('Codex');
  const placeholder = () => findElement(draft.panel(), element => element.type === 'span' && element.props.children === 'agent.placeholder');
  assert.ok(placeholder());
  await draft.type('Edit the scene');
  assert.equal(placeholder(), undefined);
  await draft.type('\n');
  assert.ok(placeholder());
  assert.equal(draft.button('agent.sendToCodex').props.disabled, true);
});

test('the project connection dialog previews and copies the same complete prompt with an older dictionary', async t => {
  const draft = await composer(t, []);
  assert.equal(draft.panel().props.hidden, true);
  assert.ok(draft.button('agent.noneConnected · home.connectAgent'));
  assert.match(draft.dialogText('description'), /复制提示词/);
  await draft.openConnection();
  const prompt = draft.dialogText('pre');
  assert.ok(prompt.includes(JSON.stringify({ popact: mcpConnection }, null, 2)));
  assert.match(prompt, /get_active_scene，传入 \{"projectId":"project"\}/);
  await draft.copyConnection();
  assert.deepEqual(draft.clipboard, [prompt]);
});

test('clicking a disconnected Codex badge offers a project connection prompt before opening another chat', async t => {
  const draft = await composer(t, [{ name: 'Codex', state: 'disconnected', connectedSessions: 0 }], 'Codex');
  await draft.select('Codex');
  await draft.copyConnection();
  assert.equal(draft.clipboard.length, 1);
  assert.ok(draft.clipboard[0].includes(JSON.stringify({ popact: mcpConnection }, null, 2)));
  assert.match(draft.clipboard[0], /get_active_scene，传入 \{"projectId":"project"\}/);
});

test('sending from the linked Codex composer still targets that project chat', async t => {
  const draft = await composer(t, [{ name: 'Codex', state: 'connected', connectedSessions: 1 }], 'Codex');
  await draft.select('Codex');
  await React.act(() => draft.button('agent.sendToCodex').props.onClick());
  assert.deepEqual(draft.draftCalls, [['project', 'Codex', 'Edit the scene']]);
  assert.deepEqual(draft.clipboard, []);
  assert.ok(findElement(draft.panel(), element => element.type === 'span' && element.props.children === 'agent.placeholder'));
});
