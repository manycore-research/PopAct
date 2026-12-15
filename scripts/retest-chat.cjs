// The native UserPromptSubmit event supplies session_id even when the message has no text.
const { createHash, randomUUID } = require('node:crypto');
const { homedir } = require('node:os');
const { link, mkdir, readFile, realpath, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { buffer, text } = require('node:stream/consumers');

const profiles = {
  Codex: ['CODEX_HOME', '.codex', 'hooks.json'],
  'Claude Code': ['CLAUDE_CONFIG_DIR', '.claude', 'settings.json'],
  WorkBuddy: ['WORKBUDDY_CONFIG_DIR', '.workbuddy', 'settings.json']
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function paths(agent, chatId) {
  const [variable, folder, settings] = profiles[agent];
  const profile = process.env[variable] || join(homedir(), folder);
  const directory = join(profile, 'studio-retest-bindings');
  return { settings: join(profile, settings), directory, binding: join(directory, hash(agent + '\n' + chatId)) };
}

function shellArg(value) {
  if (process.platform !== 'win32') return "'" + value.replaceAll("'", "'\\''") + "'";
  if (/["%!\r\n]/.test(value)) throw new Error('Cannot quote this path for a Windows hook');
  return '"' + value + '"';
}

function command(...args) {
  return [process.execPath, __filename, ...args].map(shellArg).join(' ');
}

async function readOptional(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}

async function installHook(settings, agent, writeAtomicText, event = 'UserPromptSubmit') {
  const { applyEdits, modify, parse } = require('jsonc-parser');
  const hookCommand = command(event === 'Stop' ? 'stop' : 'hook', agent);
  const errors = [];
  const path = await realpath(settings).catch(error => {
    if (error.code === 'ENOENT') return settings;
    throw error;
  });
  const original = await readOptional(path);
  const source = original ?? '{}';
  const config = parse(source, errors, { allowTrailingComma: true });
  if (errors.length || !config || typeof config !== 'object') throw new Error('Invalid hook settings: ' + path);
  const groups = config.hooks?.[event] ?? [];
  if (groups.some(group => group.hooks?.some(hook => hook.command === hookCommand))) return;
  const entry = { hooks: [{ type: 'command', command: hookCommand, ...(event === 'Stop' && { timeout: 600 }) }] };
  const edits = modify(source, ['hooks', event], [...groups, entry], {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: source.includes('\r\n') ? '\r\n' : '\n' }
  });
  if (await readOptional(path) !== original) throw new Error('Hook settings changed during registration');
  await writeAtomicText(path, applyEdits(source, edits));
}

function reviewInstructions(reviewDirectory, review) {
  const { reviewBrief } = require('./retest-review.cjs');
  return '\n' + reviewBrief(reviewDirectory, review)
      + '\n备图命令：python3 ' + JSON.stringify(resolve(__dirname, 'prepare-retest-inputs.py'))
      + ' 原图 scores.json receipts.json ' + JSON.stringify(join(reviewDirectory, 'prepared'))
      + ' --skill 建场Skill目录。receipts.json 填 assetScope（reference-only 或 library-allowed）、实际 localModels/generationApis 回执，'
      + '有提交时记录任务 ID。先与授权范围核对；不要提交未授权的生成任务。';
}

async function prepareNewChatReview(agent, brief, confirmation, referencePaths, review) {
  const { writeAtomicText } = require('../dist/node/runtime/project-library');
  const { directory, settings } = paths(agent, '');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await installHook(settings, agent, writeAtomicText);
  await installHook(settings, agent, writeAtomicText, 'Stop');
  const id = randomUUID();
  const ticket = join(directory, id + '.new');
  const reviewDirectory = ticket + '.review';
  await mkdir(reviewDirectory, { mode: 0o700 });
  const confirmed = confirmation?.status === 'confirmed' && confirmation.briefSha256.toLowerCase() === hash(brief);
  const inputs = await Promise.all(referencePaths.map(async path => ({ path, sha256: hash(await readFile(path)) })));
  await writeFile(ticket, JSON.stringify({ review, confirmed, inputs }), { flag: 'wx', mode: 0o600 });
  return { id, directory: reviewDirectory };
}

async function bindChatRetest(request, chatId, review) {
  const { writeAtomicText } = require('../dist/node/runtime/project-library');
  const { prepareRetest } = require('../dist/node/runtime/retest');
  const { directory, binding, settings } = paths(request.agent, chatId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Capture the input bytes at dispatch. A later change to the host's file cannot approve a different upload.
  const hashes = await Promise.all(request.referencePaths.map(async path => hash(await readFile(path))));
  const task = await prepareRetest(directory, request);
  const ticket = join(directory, randomUUID() + '.pending');
  await installHook(settings, request.agent, writeAtomicText);
  const reviewDirectory = ticket + '.review';
  let prompt = task.prompt;
  if (review) {
    await installHook(settings, request.agent, writeAtomicText, 'Stop');
    await mkdir(reviewDirectory, { mode: 0o700 });
    prompt += reviewInstructions(reviewDirectory, review);
  }
  await writeFile(ticket, JSON.stringify({ hashes, prompt, review, confirmed: task.decision === 'proceed' }), { flag: 'wx', mode: 0o600 });
  await writeAtomicText(binding, ticket);
  return { agent: request.agent, chatId, briefSha256: task.briefSha256, decision: task.decision, bound: true, ...(review && { reviewDirectory }) };
}

async function onSubmit(agent, event) {
  if (event.hook_event_name !== 'UserPromptSubmit' || !event.session_id || event.agent_id || event.is_internal_continuation) return;
  const { binding } = paths(agent, event.session_id);
  const invitation = typeof event.prompt === 'string' && event.prompt.match(/(?:^|\n)Studio review ticket: ([a-f0-9-]{36})\s*$/);
  if (invitation) {
    const ticket = join(paths(agent, event.session_id).directory, invitation[1] + '.new');
    const saved = await readOptional(ticket);
    if (!saved) return;
    const task = JSON.parse(saved);
    for (const input of task.inputs) {
      if (hash(await readFile(input.path)) !== input.sha256) throw new Error('Dispatched reference SHA-256 mismatch');
    }
    // Reserve the invitation for this chat. A redelivered event may repair an interrupted binding.
    try { await writeFile(ticket + '.claimed', event.session_id, { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (await readOptional(ticket + '.claimed') !== event.session_id) return;
    const { writeAtomicText } = require('../dist/node/runtime/project-library');
    await writeAtomicText(binding, ticket);
    return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit',
      additionalContext: reviewInstructions(ticket + '.review', task.review) } };
  }
  const ticket = await readOptional(binding);
  if (!ticket || await readOptional(ticket + '.claimed') !== undefined) return;
  const verify = command('verify', agent, event.session_id, ticket);
  const additionalContext = '此聊天有待领取的 PopAct 复测委托。若本条用户消息附带原图，先运行 ' + verify
    + ' 并在命令末尾按委托输入顺序追加本条消息的实际附件路径（单图也可用 - 从标准输入传入原始字节）。'
    + '使用这次附件的原始字节，不使用宿主文件、预览或历史图片代替。校验成功后按返回的委托执行；'
    + '校验失败或取不到原始字节时说明原因，不开始该复测。没有附件则继续处理当前消息，不领取委托。';
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } };
}

async function verify(agent, chatId, ticket, inputs) {
  const { binding } = paths(agent, chatId);
  if (await readOptional(binding) !== ticket) throw new Error('This chat binding changed');
  const task = JSON.parse(await readFile(ticket, 'utf8'));
  if (inputs.length !== task.hashes.length) throw new Error('Reference count mismatch');
  for (const [index, path] of inputs.entries()) {
    const bytes = path === '-' && inputs.length === 1 ? await buffer(process.stdin) : await readFile(path);
    if (hash(bytes) !== task.hashes[index]) throw new Error('Reference SHA-256 mismatch');
  }
  // Publishing the claim atomically makes concurrent deliveries one-shot.
  await link(ticket, ticket + '.claimed');
  if (await readOptional(binding) !== ticket) throw new Error('This chat binding changed');
  return task.prompt;
}

async function onStop(agent, event) {
  if (event.hook_event_name !== 'Stop' || !event.session_id || event.agent_id) return;
  const { binding } = paths(agent, event.session_id);
  const ticket = await readOptional(binding);
  if (!ticket || await readOptional(ticket + '.claimed') === undefined) return;
  const task = JSON.parse(await readFile(ticket, 'utf8'));
  if (!task.review) return;
  const directory = ticket + '.review';
  if (await readOptional(join(directory, 'cancelled.json')) !== undefined) return;
  try {
    const { reviewAtStop } = require('./retest-review.cjs');
    return await reviewAtStop(directory, task.review, task.confirmed);
  }
  catch (error) {
    return { decision: 'block', reason: '验收未完成：' + error.message
      + '。核对 ' + directory + ' 下的交付文件后重试。若用户取消或遇到无法恢复的失败，记录原因到 cancelled.json 并结束制作。' };
  }
}

if (require.main === module) {
  (async () => {
    const [mode, agent, chatId, ticket, ...inputs] = process.argv.slice(2);
    if (mode === 'verify') console.log(await verify(agent, chatId, ticket, inputs));
    else if (mode === 'hook' || mode === 'stop') {
      const event = JSON.parse(await text(process.stdin));
      const result = mode === 'hook' ? await onSubmit(agent, event) : await onStop(agent, event);
      if (result) console.log(JSON.stringify(result));
    } else throw new Error('Unknown retest hook operation');
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { bindChatRetest, prepareNewChatReview };
