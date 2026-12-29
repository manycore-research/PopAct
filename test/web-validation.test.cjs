const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deliveryPrompt } = require('../dist/node/runtime/web-validation');
const { checkDelivery } = require('../dist/node/shared/web-delivery');
const { webManifest } = require('../dist/node/shared/web-scene');

const scene = { projectId: 'case', revision: 4, webScene: { sourceHash: 's', ...webManifest.parse({
  version: 1, width: 100, height: 100, durationMs: 1000, effects: ['Scatter'],
  objects: [{ objectId: 'a', name: 'mesh', assetId: 'asset.glb' }, { objectId: 'b', name: 'generated' }]
}) } };

test('delivery report distinguishes missing visuals, lost editing, unknown logic and empty conversions', () => {
  const result = checkDelivery(scene, 'blend');
  assert.equal(result.visualVerified, false);
  assert.equal(result.findings.find(f => f.objectId === 'b').visual, 'missing');
  assert.equal(result.findings.find(f => f.objectId === 'a').editable, 'converted');
  assert.equal(result.findings.find(f => f.name === 'Scatter').visual, 'missing');
  assert.ok(result.findings.some(f => f.visual === 'unknown'));
  assert.equal(checkDelivery(scene, 'glb', 'b').blocked, true);
  assert.equal(checkDelivery(scene, 'o3studio').needsConfirmation, false);
  assert.equal(checkDelivery(scene, 'mp4').findings[0].editable, 'missing');
});

test('acceptance is tied to revision, source, format and output settings', () => {
  const options = { revision: 4, fps: 30 };
  const accepted = { ...options, acceptReport: deliveryPrompt(scene, 'mp4', options).acceptReport };
  assert.equal(deliveryPrompt(scene, 'mp4', accepted), undefined);
  for (const result of [
    deliveryPrompt(scene, 'mov', accepted), deliveryPrompt(scene, 'mp4', { ...accepted, fps: 24 }),
    deliveryPrompt({ ...scene, revision: 5 }, 'mp4', accepted),
    deliveryPrompt({ ...scene, webScene: { ...scene.webScene, sourceHash: 'new' } }, 'mp4', accepted)
  ]) assert.equal(result.status, 'needs_confirmation');
});
