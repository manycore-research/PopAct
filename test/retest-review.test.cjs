const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');
const { writeProjectPackage } = require('../dist/node/runtime/project-package');

const execute = promisify(execFile);
const ffmpeg = process.env.STUDIO_TEST_FFMPEG || 'ffmpeg';
const helper = resolve('scripts/retest-chat.cjs');
const json = (file, value) => writeFile(file, JSON.stringify(value));

test('bound chat Stop reviews saved 4:5 frames, resumes for a correction and verifies the same frames', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-host-review-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { ...process.env, CODEX_HOME: root };
  const brief = '4:5 product video';
  const hash = value => createHash('sha256').update(value).digest('hex');
  await writeFile(join(root, 'brief'), brief);
  const source = join(root, 'input.jpg');
  await writeFile(source, 'input');
  const chatId = randomUUID();
  const dispatch = execute(process.execPath, [resolve('scripts/dispatch-retest.cjs')], { cwd: root, env });
  dispatch.child.stdin.end(JSON.stringify({ targets: [{ agent: 'Codex', chatId }], briefPath: 'brief', referencePaths: [source],
    confirmation: { status: 'confirmed', recordId: 'test', briefSha256: hash(brief) },
    review: { aspect: '4:5', ...(process.env.STUDIO_TEST_FFMPEG && { ffmpeg }) } }));
  const { reviewDirectory: directory } = JSON.parse((await dispatch).stdout);
  const binding = join(root, 'studio-retest-bindings', hash('Codex\n' + chatId));
  const ticket = await readFile(binding, 'utf8');
  const submit = await execute(process.execPath, [helper, 'verify', 'Codex', chatId, ticket, source], { env });
  assert.ok(submit.stdout.includes(directory));
  const stop = async (id = chatId) => {
    const child = execute(process.execPath, [helper, 'stop', 'Codex'], { env });
    child.child.stdin.end(JSON.stringify({ hook_event_name: 'Stop', session_id: id }));
    const { stdout } = await child;
    return stdout ? JSON.parse(stdout) : undefined;
  };
  assert.equal(await stop(randomUUID()), undefined);
  assert.match((await stop()).reason, /Missing first.json/);
  const view = { target: [0, 0, 0], distance: 8, yaw: 0, pitch: 0 };
  const projectId = randomUUID();
  async function exportsAt(revision, colour) {
    const packagePath = join(root, revision + '.o3studio');
    const scene = { schemaVersion: 1, projectId, revision, name: 'test', boxes: [], projectAspect: '4:5',
      cinematography: { cameras: [{ id: 'camera', name: 'camera', view }],
        shots: ['opening', 'ending'].map(id => ({ id, cameraId: 'camera', durationMs: 500,
          motion: 'keyframes', keys: [{ at: 0, view }] })) } };
    await writeProjectPackage(scene, 'no-external-assets', packagePath);
    const movie = join(root, revision + '.mp4');
    await execute(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=' + colour + ':s=64x80:r=24',
      '-t', '1', '-c:v', 'libx264', movie]);
    return { packagePath, video: { projectId, revision, id: randomUUID(), state: 'completed', total: 24, fps: 24, path: movie } };
  }
  await json(join(directory, 'first.json'), await exportsAt(2, 'red'));
  assert.match((await stop()).reason, /首稿已留存/);
  const receipt = async stage => JSON.parse(await readFile(join(directory, stage, 'receipt.json'), 'utf8'));
  const first = await receipt('draft');
  assert.deepEqual(first.frames, [0, 5, 11, 12, 17, 23]);
  assert.equal(first.clips.length, 1);
  const checks = [{ subject: '风嘴', frame: 12, observation: '出口被遮挡' }];
  await json(join(directory, 'review.json'), { outcome: 'revised', changes: '调整内壁', checks, motionChecks: [{ file: 'cut-12.mp4', observation: '切点两侧可定位风嘴' }], final: await exportsAt(3, 'blue') });
  assert.match((await stop()).reason, /返修画面/);
  assert.deepEqual((await receipt('final')).frames, first.frames);
  assert.notDeepEqual(await readFile(join(directory, 'draft/frame-12.png')), await readFile(join(directory, 'final/frame-12.png')));
  const recheck = { revision: 3, passed: true, checks: [{ subject: '风嘴', frame: 12, observation: '同机位出口可见' }] };
  await json(join(directory, 'recheck.json'), { ...recheck, revision: 2 });
  assert.match((await stop()).reason, /revision/);
  await json(join(directory, 'recheck.json'), recheck);
  assert.equal(await stop(), undefined);
  const completed = JSON.parse(await readFile(join(directory, 'completed.json'), 'utf8'));
  assert.deepEqual(completed, { projectId, firstRevision: 2, finalRevision: 3, outcome: 'revised', correctionChecked: true });
  assert.equal(await stop(), undefined);
});

test('new draft review ticket binds one chat and leaves unconfirmed briefs free to ask', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studio-review-draft-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { ...process.env, CODEX_HOME: root };
  const image = join(root, 'source.jpg');
  await writeFile(image, 'sample');
  const prepare = "require(process.argv[1]).prepareNewChatReview('Codex', 'task', undefined, [process.argv[2]], "
    + "{aspect: '4:5'}).then(ticket => console.log(JSON.stringify(ticket)))";
  const invitation = JSON.parse((await execute(process.execPath, ['-e', prepare, helper, image], { env })).stdout);
  const submit = async (chat, mode) => {
    const child = execute(process.execPath, [helper, mode, 'Codex'], { env });
    child.child.stdin.end(JSON.stringify({ hook_event_name: mode === 'hook' ? 'UserPromptSubmit' : 'Stop',
      session_id: chat, prompt: 'Studio review ticket: ' + invitation.id }));
    return (await child).stdout;
  };
  const id = randomUUID();
  assert.match(await submit(id, 'hook'), /review.json/);
  assert.equal(await submit(randomUUID(), 'hook'), '');
  assert.equal(await submit(id, 'stop'), '');
});
