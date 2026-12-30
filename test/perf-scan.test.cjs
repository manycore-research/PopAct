const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { select } = require('../.agents/skills/studio-perf-scan/scripts/rules.cjs');
const { summarize } = require('../.agents/skills/studio-perf-scan/scripts/benchmark.cjs');
const { compare, conclude, save } = require('../.agents/skills/studio-perf-scan/scripts/report.cjs');

test('selects exclusive and shared cases, with a conservative default for unknown paths', () => {
  assert.deepEqual(select(['src/desktop/video-encoder.ts']).cases, ['export']);
  assert.deepEqual(select(['src/renderer/camera/camera-workspace.tsx']).cases, ['playback']);
  assert.deepEqual(select(['docs/specs/render.md']).cases, []);
  assert.deepEqual(select(['src/renderer/preview/shot-preview.ts']).cases, ['playback', 'export']);
  assert.deepEqual(select(['new-worker.ts']).cases, ['playback', 'export']);
  const routes = { 'new-worker.ts': { case: 'export', reason: 'only called by encoder' } };
  assert.deepEqual(select(['new-worker.ts'], routes).cases, ['export']);
});

function exportRun(renderTime, captureTime = 4) {
  const rows = [1100, 260, 240, 250].map((totalMs, run) => ({
    totalMs: totalMs - 7, run,
    events: { confirmedAt: 100, fileOpenedAt: 100 + totalMs, firstReadyAt: 110 + run, encoderExitedAt: 100 + totalMs - 30 },
    timing: { frames: 30, encoderTailMs: 20, encoderPipelineMs: 200,
      perFrame: { renderMs: { p50: renderTime / 2, p95: renderTime }, captureMs: { p50: captureTime / 2, p95: captureTime } } }
  }));
  rows.push({ run: 4, timing: { frames: 900 }, events: { inputFrames: 900, firstInputAt: 300, lastInputAt: 30266.666666666668 } });
  return { environment: { gpu: ['fixture'], dpr: 2 }, rows, summary: summarize('export', rows) };
}
test('compares warm medians and keeps the first export separate', () => {
  const run = exportRun(10);
  assert.equal(run.summary.repeatMs, 250);
  assert.equal(run.summary.coldMs, 1100);
  assert.equal(summarize('export', run.rows.slice(1)).coldMs, undefined);
  const incomplete = { ...run, summary: summarize('export', run.rows.map(row => ({ ...row, timing: { ...row.timing, perFrame: {} } }))) };
  const compared = compare('export', run, incomplete);
  assert.equal(compared.status, '扫描未完成');
  assert.equal(compared.coverage.find(item => item.label === '单帧捕获耗时').state, '未覆盖');
  assert.equal(compared.values.find(value => value.key === 'repeatMs').current, 250);
  assert.equal(run.summary.inputFps, 30);
  assert.equal(run.summary.firstReadyP95Ms, 13);
  assert.throws(() => summarize('playback', []), /缺少/);
});

test('both delta limits must be exceeded, and a candidate threshold stays advisory after a repeat', () => {
  const head = exportRun(10);
  const result = value => ({ comparison: compare('export', head, exportRun(value)) });
  assert.equal(result(12).comparison.status, '通过');
  assert.equal(compare('export', exportRun(100), exportRun(103)).status, '通过');
  const first = result(13);
  assert.equal(first.comparison.status, '提醒');
  assert.equal(conclude([first, result(14)]), '提醒（复测仍超线）');
  assert.equal(conclude([first, result(10)]), '通过（首次超线未复现）');
});

test('delivery P95 uses paired timestamps from all four short jobs and includes the two-second boundary', () => {
  const head = exportRun(10);
  const rows = structuredClone(head.rows);
  const events = rows[0].events;
  events.fileOpenedAt = events.encoderExitedAt + 1980;
  rows[1].timing.encoderTailMs = 1970;
  const compareDelivery = () => compare('export', head, { ...head, summary: summarize('export', rows) });
  const value = result => result.values.find(sample => sample.key === 'lastInputToFileP95Ms');
  assert.equal(value(compareDelivery()).current, 2000);
  assert.equal(compareDelivery().status, '通过');
  events.fileOpenedAt++;
  assert.equal(compareDelivery().status, '提醒');
  for (const invalid of [undefined, null, events.fileOpenedAt + 1]) {
    events.encoderExitedAt = invalid;
    assert.ok(value(compareDelivery()).missing);
    assert.equal(compareDelivery().status, '扫描未完成');
  }
  events.encoderExitedAt = head.rows[0].events.encoderExitedAt;
  delete rows[0].timing.encoderTailMs;
  assert.ok(value(compareDelivery()).missing);
  assert.equal(summarize('export', head.rows.slice(1)).lastInputToFileP95Ms, undefined);
  assert.equal(summarize('export', [head.rows[1], ...head.rows.slice(1)]).lastInputToFileP95Ms, undefined);
});

test('reports thresholds and conclusions separately for each statistic, including record-only and missing data', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-report-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const head = exportRun(10), candidate = exportRun(10);
  delete candidate.summary.repeatMs;
  const comparison = compare('export', head, candidate);
  const suite = { status: comparison.status, rounds: [{ head, candidate, comparison }] };
  save(dir, { status: suite.status, scope: '暂存快照', results: { export: suite } });
  const md = fs.readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.match(md, /规范阈值 \| HEAD \| 本次值 \| 结论/);
  assert.match(md, /末帧送完 → 成片可用 合计 P95 \| 候选值 ≤ 2000 ms \| 50 ms \| 50 ms \| ✅通过/);
  assert.match(md, /短片重复导出完成耗时 \| 无阈值 \| 250 ms \| — \| 待补采样/);
  assert.match(md, /单帧渲染耗时 P50 \| 无阈值 \| 5 ms \| 5 ms \| 仅记录/);
  assert.match(md, /编码器退出 \| 无阈值 \| 20 ms \| 20 ms \| 仅记录/);
  assert.doesNotMatch(md, /无阈值[^\n]*通过/);
});

test('separates baseline failures, correctness failures and incomparable runs', () => {
  const run = exportRun(10);
  const failed = compare('export', run, { error: '校验失败' });
  assert.equal(failed.status, '扫描未完成');
  assert.match(failed.reason, /本次 校验失败/);
  assert.equal(compare('export', { error: '校验失败' }, run).status, '扫描未完成');
  const otherDisplay = { ...run, environment: { ...run.environment, dpr: 1 } };
  assert.equal(compare('export', run, otherDisplay).status, '扫描未完成');
});

test('effective fps counts distinct 30 fps timeline frames over the complete wall-clock window', () => {
  const { summarizePlayback } = require('../scripts/benchmark-video/playback-samples.cjs');
  const samples = [{ time: 0, rendered: 150 }, { time: 16, rendered: 166 }, { time: 34, rendered: 184 },
    { time: 69, rendered: 320 }, { time: 100, rendered: 351 }];
  const result = summarizePlayback(samples, 400, 0, 100);
  assert.equal(result.frames, 3, 'the final position and repeated display refreshes must not add frames');
  assert.equal(result.fps, 7.5, 'the denominator includes time before the first and after the last rendered frame');
  assert.equal(result.maxMs, 136);
});

test('both P0 pauses retain a one-round stall and fps uses total elapsed time', () => {
  function playback(times) {
    const passes = times.map((maxMs, i) => {
      const elapsedMs = [800, 1000, 1200][i];
      const view = { frames: 29, fps: 29000 / elapsedMs, p95Ms: 35, maxMs };
      return { elapsedMs, editor: view, shooting: { ...view } };
    });
    const rows = [{ dpr: 2, passes }];
    return { environment: { dpr: 2, gpu: ['fixture'] }, rows, summary: summarize('playback', rows) };
  }
  const base = playback([40, 40, 40]), candidate = playback([40, 150, 40]);
  const result = compare('playback', base, candidate);
  assert.equal(result.status, '提醒');
  assert.equal(candidate.summary['editor.fps'], 29);
  assert.deepEqual(result.values.filter(v => v.over).map(v => [v.key, v.priority, v.current]),
    [['editor.maxMs', 'P0', 150], ['shooting.maxMs', 'P0', 150]]);
  assert.equal(result.coverage.filter(item => item.state === '已覆盖').length, 6);
  assert.equal(result.coverage.length, 6);
});

test('all eight development export metrics require their matching samples', () => {
  const a = exportRun(10);
  const result = compare('export', a, a);
  assert.equal(result.status, '通过');
  assert.equal(result.coverage.length, 8);
  assert.ok(result.coverage.every(item => item.state === '已覆盖'));
  for (const item of result.coverage.filter(item => item.label.startsWith('单帧'))) {
    assert.deepEqual(item.samples.map(s => s.rule.kind), ['记录', '复测线']);
  }
  const shortOnly = summarize('export', a.rows.slice(0, 4));
  const missingLong = compare('export', a, { ...a, summary: shortOnly });
  assert.equal(missingLong.status, '扫描未完成');
  assert.deepEqual(missingLong.values.filter(v => v.missing).map(v => v.key), ['inputFps']);
  const missingOpen = structuredClone(a.rows);
  delete missingOpen[0].events.fileOpenedAt;
  assert.equal(summarize('export', missingOpen).coldMs, undefined);
});
