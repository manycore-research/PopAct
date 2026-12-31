const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, file) => {
  module._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, file);
};
const { parameterPanelOpen, scenePanelSelectionKey } = require('../src/renderer/inspector/parameter-panel-state.ts');

test('the parameter panel stays closed after a manual collapse until the scene selection changes', () => {
  assert.equal(parameterPanelOpen(null, false, ''), false);
  assert.equal(parameterPanelOpen(null, false, 'lamp'), true);
  assert.equal(parameterPanelOpen(null, true, ''), true);
  assert.equal(parameterPanelOpen(false, false, 'lamp'), false);
  assert.equal(parameterPanelOpen(true, false, ''), true);
});

test('camera body and timeline shot selections produce distinct panel selection keys', () => {
  assert.equal(scenePanelSelectionKey({ cameraId: 'cam' }), 'cam');
  assert.equal(scenePanelSelectionKey({ cameraId: 'cam', shotId: 'shot-a' }), 'cam|shot-a');
  assert.notEqual(
    scenePanelSelectionKey({ cameraId: 'cam', shotId: 'shot-a' }),
    scenePanelSelectionKey({ cameraId: 'cam', shotId: 'shot-b' }),
  );
  assert.equal(scenePanelSelectionKey({ selectedObjectId: 'lamp' }), 'lamp');
  assert.equal(scenePanelSelectionKey({}), '');
});
