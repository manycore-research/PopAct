const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolveCodexDraftUrl } = require('../dist/node/desktop/codex-launch');

test('an archived Codex chat opens a prompt-only new-chat link with the original references', async () => {
  const threadId = '019f0042-0000-7000-8000-000000000001';
  const linked = new URL('codex://threads/' + threadId);
  const text = '@右后玫瑰轮廓灯 [objectId="rim"] 改成紫色\n@炭黑环形摄影棚 去掉 & 保留 5% + #2';
  linked.searchParams.set('prompt', text);
  const draft = new URL(await resolveCodexDraftUrl(linked.href, async id => {
    assert.equal(id, threadId);
    return true;
  }));
  assert.equal(draft.protocol, 'codex:');
  assert.equal(draft.host, 'threads');
  assert.equal(draft.pathname, '/new');
  assert.deepEqual([...draft.searchParams], [['prompt', text]]);
});

test('an active Codex chat or unavailable archive lookup keeps the linked draft', async () => {
  const linked = 'codex://threads/019f0042-0000-7000-8000-000000000001?prompt=edit';
  assert.equal(await resolveCodexDraftUrl(linked, async () => false), linked);
  assert.equal(await resolveCodexDraftUrl(linked, async () => { throw new Error('CLI unavailable'); }), linked);
});
