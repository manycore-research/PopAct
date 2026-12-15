const { test } = require('node:test');
const assert = require('node:assert/strict');
const { maxProjectNameLength, maxProjectNameDisplayLength, projectNameLabel } = require('../dist/node/shared/project');

test('project name labels keep short names and cap the visible characters', () => {
  assert.equal(maxProjectNameLength, 100);
  assert.equal(maxProjectNameDisplayLength, 20);
  assert.equal(projectNameLabel('桌面音箱'), '桌面音箱');
  assert.equal(projectNameLabel('11.213745' + '0'.repeat(40)), '11.21374500000000000…');
  assert.equal(projectNameLabel('项目'.repeat(20)), '项目'.repeat(10) + '…');
  assert.equal(Array.from(projectNameLabel('🙂'.repeat(21))).length, 21);
});
