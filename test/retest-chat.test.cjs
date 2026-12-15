const assert = require('node:assert/strict');
const { exec, execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const host = resolve('scripts/dispatch-retest.cjs');
const helper = resolve('scripts/retest-chat.cjs');
function send(run, input) {
  run.child.stdin.end(input);
  return run.then(result => result.stdout.trim());
}

for (const [agent, variable, config] of [
  ['Codex', 'CODEX_HOME', 'hooks.json'],
  ['Claude Code', 'CLAUDE_CONFIG_DIR', 'settings.json'],
  ['WorkBuddy', 'WORKBUDDY_CONFIG_DIR', 'settings.json']
]) {
  test(agent + ': bind existing chat, receive image only, verify and claim once', async t => {
    const cwd = await mkdtemp(join(tmpdir(), 'studio-target-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const profile = join(cwd, 'agent profile');
    await mkdir(profile);
    const env = { ...process.env, [variable]: profile };
    const original = process.env.STUDIO_TEST_REFERENCE_IMAGE
      ? await readFile(process.env.STUDIO_TEST_REFERENCE_IMAGE) : Buffer.from([255, 216, 255, 217]);
    const originalPath = join(cwd, 'host.jpg');
    const upload = join(cwd, 'chat attachment.jpg');
    const brief = '15 秒产品片，原图 SHA-256 ' + hash(original);
    await writeFile(originalPath, original);
    await writeFile(upload, original);
    await writeFile(join(cwd, 'brief.md'), brief);
    const existingHook = { hooks: [{ type: 'command', command: 'existing-hook' }] };
    await writeFile(join(profile, config), JSON.stringify({ hooks: { UserPromptSubmit: [existingHook] } }));
    const chatId = '71d9f093-9b22-40a6-8077-caecd195a8ea';
    const confirmation = { status: 'confirmed', briefSha256: hash(brief), recordId: 'host-event-19' };
    const manifest = { targets: [{ agent, chatId }], briefPath: 'brief.md', referencePaths: ['host.jpg'], confirmation };
    const bind = () => send(promisify(execFile)(process.execPath, [host], { cwd, env }), JSON.stringify(manifest));
    const receipt = JSON.parse(await bind());
    assert.deepEqual(receipt, { agent, chatId, decision: 'proceed', briefSha256: hash(brief), bound: true });
    const groups = JSON.parse(await readFile(join(profile, config), 'utf8')).hooks.UserPromptSubmit;
    assert.deepEqual(groups[0], existingHook);
    const hook = groups[1].hooks[0].command;
    const submit = id => send(promisify(exec)(hook, { cwd, env }),
      JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: id, prompt: '' }));
    assert.equal(await submit('other-chat'), '');
    const context = JSON.parse(await submit(chatId)).hookSpecificOutput;
    assert.equal(context.hookEventName, 'UserPromptSubmit');
    const binding = join(profile, 'studio-retest-bindings', hash(agent + '\n' + chatId));
    const ticket = await readFile(binding, 'utf8');
    assert.ok(context.additionalContext.includes(ticket));
    const verify = (id, file) => promisify(execFile)(process.execPath, [helper, 'verify', agent, id, ticket, file], { env });
    await assert.rejects(verify('other-chat', upload), /binding changed/);
    await writeFile(originalPath, 'changed after dispatch');
    await assert.rejects(verify(chatId, originalPath), /SHA-256 mismatch/);
    const verifyCommand = context.additionalContext.match(/先运行 (.+?) 并在命令末尾/u)[1];
    const stdout = await send(promisify(exec)(verifyCommand + ' -', { cwd, env }), await readFile(upload));
    assert.match(stdout, /直接开工.*per-item scores, actual routes and tool receipts/s);
    assert.equal(await submit(chatId), '');
    await assert.rejects(verify(chatId, upload));
    // An updated brief cannot inherit the old confirmation, even with identical uploaded bytes.
    await writeFile(join(cwd, 'brief.md'), brief + ' 改为30秒。');
    await writeFile(originalPath, original);
    assert.equal(JSON.parse(await bind()).decision, 'ask');
    assert.equal(JSON.parse(await readFile(join(profile, config), 'utf8')).hooks.UserPromptSubmit.length, 2);
    await assert.rejects(verify(chatId, upload), /binding changed/);
    const updatedTicket = await readFile(binding, 'utf8');
    const reviewed = await send(promisify(execFile)(process.execPath,
      [helper, 'verify', agent, chatId, updatedTicket, '-'], { env }), original);
    assert.match(reviewed, /等待用户确认/);
  });
}
