const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { SkillRegistry } = require('../dist/node/runtime/skills');
const { productionRoutingSkillName } = require('../dist/node/shared/skills');

test('local imports snapshot the package, validate replacements and retain per-user state', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'studio-skill-import-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const directory = join(profile, 'installed');
  const source = join(profile, 'camera-detail');
  const file = join(source, 'SKILL.md');
  const name = 'camera-detail';
  await mkdir(join(source, 'references'), { recursive: true });
  await writeFile(join(source, 'references', 'cameras.md'), 'Camera notes');
  const header = '---\nname: camera-detail\ndescription: >-\n  Inspect a\n  camera angle.\n---\n';
  await writeFile(file, (header + 'See references/cameras.md.').replaceAll('\n', '\r\n'));
  const registry = await SkillRegistry.open(directory);
  const preview = await registry.preview(source);
  assert.equal(preview.update, false);
  assert.equal(preview.doc.description, 'Inspect a camera angle.');
  await registry.install(source, preview.doc);
  const first = await registry.read(name, true);
  assert.notEqual(first.directory, source);
  assert.equal(await readFile(join(first.directory, 'references/cameras.md'), 'utf8'), 'Camera notes');

  await registry.setEnabled(name, false);
  await writeFile(file, '---\nname: camera-detail\n---\nNo description.');
  await assert.rejects(registry.preview(source), /description/);
  await writeFile(file, header + 'Use the new camera notes.');
  const update = await registry.preview(source);
  assert.equal(update.update, true);
  await writeFile(file, header + 'Changed after preview.');
  await assert.rejects(registry.install(source, update.doc), /changed/);
  assert.equal((await registry.read(name, false)).instructions, first.instructions);
  await writeFile(file, header + 'Use the new camera notes.');
  await registry.install(source, update.doc);

  const restarted = await SkillRegistry.open(directory);
  assert.deepEqual((await restarted.list()).filter(skill => !skill.enabled).map(skill => skill.name), [name]);
  await assert.rejects(restarted.read(name, true), /unavailable/);
  await assert.rejects(restarted.read('studio-product-view', true), /unavailable/);
  await assert.rejects(restarted.read('studio-product-view', false), /unavailable/);
  await restarted.setEnabled(name, true);
  const updated = await restarted.read(name, true);
  assert.equal(updated.instructions, 'Use the new camera notes.');
  await assert.rejects(readFile(join(first.directory, 'SKILL.md')), { code: 'ENOENT' });
  await restarted.remove(name);
  await assert.rejects(readFile(join(updated.directory, 'SKILL.md')), { code: 'ENOENT' });
  assert.equal(await readFile(file, 'utf8'), header + 'Use the new camera notes.');
  await assert.rejects(restarted.remove('studio-product-view'), /Only local/);
});

test('local imports validate the name and reject external package links', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'studio-skill-validate-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const registry = await SkillRegistry.open(join(profile, 'installed'));
  const source = join(profile, 'local-view');
  await mkdir(source);
  const file = join(source, 'SKILL.md');
  await writeFile(file, '---\nname: wrong-name\ndescription: Preview the view.\n---\nRead the scene.');
  await assert.rejects(registry.preview(source), /directory name/);
  await writeFile(file, '---\nname: local-view\ndescription: Preview the view.\n---\nRead the scene.');
  const { doc } = await registry.preview(source);
  await registry.install(source, doc);
  await symlink(join(profile, 'installed'), join(source, 'outside'), 'junction');
  await assert.rejects(registry.install(source, doc), /Unsupported skill package entry/);
  assert.equal((await registry.read(doc.name, true)).instructions, doc.instructions);
});


test('legacy profiles preserve an explicit local import with a former built-in name', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-public-skills-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'installed');
  const name = 'studio-generate-model';
  const local = join(root, name);
  await mkdir(directory);
  await writeFile(join(directory, 'index.json'), JSON.stringify({ local: [], disabledBuiltins: [name] }));
  await mkdir(local);
  await writeFile(join(local, 'SKILL.md'), '---\nname: studio-generate-model\ndescription: My model workflow\n---\nMy steps.');
  const previous = await SkillRegistry.open(directory);
  await previous.install(local, (await previous.preview(local)).doc);
  const current = await SkillRegistry.open(directory);
  assert.deepEqual((await current.list()).filter(skill => skill.name === name).map(skill => skill.source), ['local']);
  assert.equal((await current.read(name, true)).instructions, 'My steps.');
  await current.setEnabled(name, false);
  await assert.rejects(current.read(name, true), /unavailable/);
  assert.equal((await current.preview(local)).update, true);
  await current.remove(name);
  assert.ok(!(await current.list()).some(skill => skill.name === name));
  await assert.rejects(current.read(name, true), /unavailable/);
});

test('bundled skills are available offline on first use and honor overrides and opt-out', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-bundled-skill-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const profile = join(root, 'profile');
  const name = 'studio-camera-motion';
  const registry = await SkillRegistry.open(profile);
  const builtin = await registry.read(name, true);
  const bundled = await registry.list();
  assert.deepEqual(bundled.map(item => item.name).sort(),
    ['product-video-orchestration', 'studio-annotation-review', name, productionRoutingSkillName, 'studio-scene-build', 'studio-web-scene']);
  assert.ok(bundled.every(item => item.bundled && item.enabled && item.source === 'local'));
  for (const skill of ['studio-scene-build', 'studio-web-scene']) {
    const { instructions } = await registry.read(skill, true);
    assert.match(instructions, /areas: \[\{id,name\}\]/, skill + ' documents how to declare locations');
    assert.match(instructions, /areaId/, skill + ' documents root membership');
    assert.match(instructions, /inherit.*area through parentId/i, skill + ' documents inherited membership');
  }
  for (const [skill, files] of [
    ['product-video-orchestration', ['references/hard-tech/index.md', 'references/hard-tech/production-handoff.md',
      'references/hard-tech/cards/product-palette.md', 'references/hard-tech/palette-library.js',
      'references/hard-tech/palette-examples.html', 'blender/preview_batch.py']],
    ['studio-camera-motion', ['references/shot-review.md', 'blender/workflow.md', 'blender/scripts/motion_handoff.py',
      'blender/references/blender-camera-template-v4/assets/rules.json',
      'blender/references/blender-camera-template-v4/workflow.md']],
    ['studio-scene-build', ['references/scene-review.md', 'references/profile-modeling.md', 'scripts/profile_parts.py',
      'references/configured-generation.md', 'references/product-decal.md', 'blender/workflow.md', 'blender/scripts/prepare_inputs.py',
      'blender/scripts/plan_generation.py', 'blender/references/asset-routes.json', 'blender/references/asset-review.md']]
  ]) {
    const doc = await registry.read(skill, true);
    for (const file of files) assert.ok((await readFile(join(doc.directory, file))).length > 0, file);
  }
  await assert.rejects(registry.remove(name), /Only local/);
  await registry.setEnabled(name, false);
  const restarted = await SkillRegistry.open(profile);
  await assert.rejects(restarted.read(name, true), /unavailable/);
  assert.equal((await restarted.read(name, false)).directory, builtin.directory);

  const override = join(root, name);
  await mkdir(override);
  await writeFile(join(override, 'SKILL.md'), '---\nname: ' + name + '\ndescription: Custom workflow\n---\nUse custom steps.');
  await restarted.install(override, (await restarted.preview(override)).doc);
  assert.equal((await restarted.read(name, true)).instructions, 'Use custom steps.');
  await assert.rejects(restarted.read(name, true, 'bundled'), /unavailable/);
  await restarted.remove(name);
  await assert.rejects(restarted.read(name, true), /unavailable/);
  await restarted.setEnabled(name, true);
  assert.equal((await restarted.read(name, true)).directory, builtin.directory);
});

test('desktop lists and manages both copies of optional bundled skills', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-shadowed-skills-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const profile = join(root, 'profile');
  const registry = await SkillRegistry.open(profile);
  const names = ['studio-scene-build', 'studio-camera-motion', 'product-video-orchestration', 'studio-annotation-review', 'studio-web-scene'];
  for (const name of names) {
    const source = join(root, name);
    await mkdir(source);
    await writeFile(join(source, 'SKILL.md'), `---\nname: ${name}\ndescription: Imported copy\n---\nImported ${name}`);
    await registry.install(source, (await registry.preview(source)).doc);
  }

  const installed = await registry.list('installed');
  assert.deepEqual(installed.filter(item => item.bundled).map(item => item.name).sort(), [...names, productionRoutingSkillName].sort());
  assert.deepEqual(installed.filter(item => !item.bundled).map(item => item.name).sort(), [...names].sort());
  assert.equal((await registry.list()).length, names.length + 1, 'Agent discovers one effective copy per name');

  const name = names[0];
  assert.match((await registry.read(name, false, 'bundled')).instructions, /update_scene/);
  assert.equal((await registry.read(name, false, 'imported')).instructions, 'Imported ' + name);
  await registry.setEnabled(name, false, 'bundled');
  const restarted = await SkillRegistry.open(profile);
  assert.equal((await restarted.read(name, true)).instructions, 'Imported ' + name);
  await assert.rejects(restarted.read(name, true, 'bundled'), /unavailable/);
  await restarted.setEnabled(name, true, 'bundled');
  await restarted.setEnabled(name, false, 'imported');
  await assert.rejects(restarted.read(name, true), /unavailable/);
  await restarted.remove(name);
  assert.match((await restarted.read(name, true)).instructions, /update_scene/);
  await assert.rejects(restarted.setEnabled(name, false, 'imported'), /Unknown skill/);
});

test('production routing stays enabled and takes precedence over a preexisting local copy', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'studio-required-skill-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const name = productionRoutingSkillName;
  const version = 'be3fbad5-f1e6-44ae-85d4-f92f5a79cc7b';
  const source = join(profile, version, name);
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'SKILL.md'), `---\nname: ${name}\ndescription: Local routing\n---\nUse local routing.`);
  await writeFile(join(profile, 'index.json'), JSON.stringify({
    local: [{ name, version, description: 'Local routing', enabled: false }],
    disabledBuiltins: [name]
  }));

  const registry = await SkillRegistry.open(profile);
  const builtin = await registry.read(name, true, 'bundled');
  assert.deepEqual(await registry.read(name, true), builtin);
  assert.deepEqual((await registry.list()).filter(item => item.name === name), [
    { name, description: builtin.description, enabled: true, source: 'local', bundled: true, alwaysEnabled: true }
  ]);
  await assert.rejects(registry.setEnabled(name, false, 'bundled'), /always enabled/);
  await assert.rejects(registry.setEnabled(name, false), /always enabled/);
  await assert.rejects(registry.preview(source), /reserved/);
  await assert.rejects(registry.install(source, await registry.read(name, false, 'imported')), /reserved/);
  await registry.remove(name);
  assert.deepEqual(await (await SkillRegistry.open(profile)).read(name, true), builtin);
});
