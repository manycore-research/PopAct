const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, readdir, realpath, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');
const { startStudioServer } = require('../dist/node/runtime/server');
const { prepareRetest } = require('../dist/node/runtime/retest');
const { desktopAgentLaunchUrl } = require('../dist/node/desktop/desktop-agent-launch');
const { CodexLauncher } = require('../dist/node/desktop/codex-launch');

const hash = text => createHash('sha256').update(text).digest('hex');

test('the host dispatches the same frozen brief and confirmation through all three native drafts', async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'studio-retest-')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, 'packets');
  const drafts = new Map();
  const codex = new CodexLauncher(async () => ({ ready: true, threadId: 'test-thread' }),
    async url => drafts.set('Codex', new URL(url)));
  const clients = ['Codex', 'Claude Code', 'WorkBuddy'];
  const connection = { command: 'node', args: ['studio.js'], env: {} };
  async function launch(request) {
    const task = await prepareRetest(target, request);
    if (request.agent === 'Codex') await codex.start(false, task.prompt);
    else drafts.set(request.agent, new URL(desktopAgentLaunchUrl(request.agent, connection, task.prompt)));
    return { agent: request.agent, decision: task.decision, briefSha256: task.briefSha256 };
  }
  const server = await startStudioServer({}, () => {}, ...Array(13).fill(undefined), launch);
  t.after(() => server.close());
  await writeFile(join(directory, 'runtime-session.json'), JSON.stringify({ port: server.port, token: server.token }));
  const brief = '白底产品片 & 手柄字标\r\n';
  await writeFile(join(directory, 'brief.md'), brief);
  const record = { status: 'confirmed', briefSha256: hash(brief), recordId: 'event-27', scope: '仅询价' };
  const run = promisify(execFile)(process.execPath, [resolve('scripts/dispatch-retest.cjs')], {
    cwd: directory, env: { ...process.env, STUDIO_USER_DATA: directory }
  });
  run.child.stdin.end(JSON.stringify({ agents: clients, briefPath: 'brief.md', referencePaths: ['原图.jpg'], confirmation: record }));
  const { stdout } = await run;
  assert.deepEqual(stdout.trim().split('\n').map(line => JSON.parse(line)), clients.map(agent =>
    ({ agent, decision: 'proceed', briefSha256: hash(brief) })));
  await writeFile(join(directory, 'brief.md'), 'changed after dispatch');
  const packets = await readdir(target);
  assert.equal(packets.length, clients.length);
  for (const filename of packets) {
    const bytes = await readFile(join(target, filename));
    const packet = JSON.parse(bytes);
    assert.equal(packet.brief, brief);
    assert.deepEqual(packet.confirmation, record);
    assert.deepEqual(packet.referencePaths, [join(directory, '原图.jpg')]);
    const prompt = drafts.get(packet.agent).searchParams.get(packet.agent === 'Claude Code' ? 'q' : 'prompt');
    assert.ok(prompt.includes(JSON.stringify(join(target, filename))));
    assert.ok(prompt.includes(hash(bytes)));
    assert.match(prompt, /直接开工.*per-item scores, actual routes and tool receipts/s);
    assert.doesNotMatch(prompt, /first reference image|发送参考图即可开始/);
  }
});

test('missing, unconfirmed and stale confirmations require confirmation of the current brief', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-retest-review-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const confirmation of [undefined, { status: 'unconfirmed', briefSha256: hash('A'), recordId: 'pending' },
    { status: 'confirmed', briefSha256: hash('A\n'), recordId: 'old' }]) {
    const task = await prepareRetest(directory, { agent: 'Codex', brief: 'A', referencePaths: [], confirmation });
    assert.equal(task.decision, 'ask');
    assert.match(task.prompt, /展示当前条款并等待用户确认/);
  }
});
