const { mkdir, stat, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { characterAnimation } = require('../../test/fixtures/character-animation.cjs');

exports.writeLargeScene = async function(directory, count) {
  const example = characterAnimation();
  const model = example.modeling.objects[0];
  const objects = Array.from({ length: count }, (_, index) => ({
    ...model, objectId: 'model-' + index, position: [index * 2, 0, 0],
    parts: model.parts.map(part => ({ ...part, geometry: { kind: 'primitive', form: 'box', size: [.5, .5, .5] } }))
  }));
  const scene = { ...example, cinematography: undefined, modeling: { ...example.modeling, objects } };
  const file = join(directory, 'scene.json');
  await writeFile(file, JSON.stringify(scene));
  return { scene, file };
};

// Workspace.update includes validation, history, serialization and the atomic disk commit.
exports.benchmarkCommits = async function(root, temporary) {
  const { Workspace } = require(join(root, 'dist/node/runtime/workspace'));
  const results = [];
  for (const count of [100, 500]) {
    const directory = join(temporary, 'commit-' + count);
    await mkdir(directory);
    const { scene, file } = await exports.writeLargeScene(directory, count);
    const workspace = new Workspace(directory, undefined, () => {});
    await workspace.init();
    await workspace.open(scene.projectId);
    await workspace.select(scene.projectId, 'model-0');
    const samples = [];
    for (let index = 0; index < 9; index++) {
      const start = performance.now();
      await workspace.update({
        projectId: scene.projectId, expectedRevision: scene.revision + index, requestId: 'move-' + index,
        expectedSelectedObjectId: 'model-0', changes: [{ objectId: 'model-0', position: [index + 1, 0, 0] }]
      }, true);
      if (index >= 2) samples.push(performance.now() - start);
    }
    results.push({ count, bytes: (await stat(file)).size, medianMs: samples.toSorted((a, b) => a - b)[3], samples });
  }
  return results;
};
