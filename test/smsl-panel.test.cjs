const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { validateBytes } = require('gltf-validator');
const { runPanelExperiment } = require('../scripts/experiments/smsl-panel.cjs');

test('the SMSL panel keeps its slot and chamfer when the through hole moves', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'popact-smsl-'));
  try {
    const { original, rebuilt } = await runPanelExperiment(directory);
    for (const panel of [original, rebuilt]) {
      assert.ok(Math.abs(panel.stockVolume - panel.slottedVolume - 82 * 4 * 4) < 1e-6,
        'the slot removes the expected volume through the plate');
      assert.ok(Math.abs(panel.slottedVolume - panel.drilledVolume - Math.PI * 2.5 ** 2 * 4) < 1e-6,
        'the circular hole removes the expected volume through the plate');
      assert.ok(panel.drilledVolume - panel.finishedVolume > 70, 'the front edges were chamfered');
      assert.equal(panel.materialInSlot, 0, 'the center of the slot is empty');
    }
    assert.equal(original.materialAtOriginalHole, 0);
    assert.ok(original.materialAtMovedHole > 3, 'the new hole position starts solid');
    assert.ok(rebuilt.materialAtOriginalHole > 3, 'moving the hole restores material at the old position');
    assert.equal(rebuilt.materialAtMovedHole, 0);
    assert.ok(Math.abs(original.finishedVolume - rebuilt.finishedVolume) < 1e-6,
      'relocating the hole preserves the finished volume');
    for (const name of ['smsl-original.glb', 'smsl-rebuilt.glb']) {
      const bytes = await readFile(join(directory, name));
      const { issues } = await validateBytes(bytes);
      assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
