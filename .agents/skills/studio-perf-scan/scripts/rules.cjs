const cases = ['playback', 'export'];
const routes = [
  [/^(scripts\/benchmark-video\/|test\/fixtures\/|\.agents\/skills\/studio-perf-scan\/|src\/(shared\/|renderer\/(preview|island|viewport)\/))/, 'both', '共享渲染、采样脚本或固定样本'],
  [/^(package(-lock)?\.json|yarn\.lock|\.npmrc|\.yarnrc)$/, 'both', '构建或依赖'],
  [/^src\/(desktop\/(timeline-video|video-encoder|viewport-export|video-export-diagnostics|web-scene-capture)\.ts|renderer\/(export\/|timeline\/timeline-export-range\.tsx))/, 'export', '视频导出、捕获或编码'],
  [/^src\/renderer\/(timeline\/|camera\/camera-workspace\.(tsx|css)$)/, 'playback', '时间轴或编辑器播放视口'],
  [/^(docs\/.*\.md$|(?:README|CHANGELOG|AGENTS)\.md$)/i, 'skip', '普通文档']
];

function select(files, overrides = {}) {
  const reasons = files.map(file => {
    const match = routes.find(([pattern]) => pattern.test(file));
    if (match) return { file, choice: match[1], reason: match[2] };
    const override = overrides[file];
    if (override) {
      if (![...cases, 'both', 'skip'].includes(override.case) || !override.reason?.trim()) {
        throw Error('文件归类需要有效的用例和调用关系说明：' + file);
      }
      return { file, choice: override.case, reason: override.reason };
    }
    return { file, choice: 'both', reason: '影响未明确，运行两项' };
  });
  return { cases: cases.filter(name => reasons.some(r => r.choice === name || r.choice === 'both')), reasons };
}

// Each metric is one coverage row. A row can have multiple statistics (e.g. P50/P95).
const recording = { kind: '记录' };
const retest = { kind: '复测线', absolute: 2, percent: 15 };
const maxGap = { kind: '候选值', max: 40 };
const maxPause = { kind: '候选值', max: 100 };
const minFps = { kind: '候选值', min: 29 };
const stat = (key, unit, rule = recording, label) => ({ key, unit, rule, label });
const row = (priority, label, stats, note = '') => ({ priority, label, stats, note });
const views = [['editor', '主视口'], ['shooting', '镜头预览']];
const coverage = {
  playback: [
    ...views.flatMap(([id, label]) => [
      row('P1', label + '有效帧率', [stat(id + '.fps', 'fps', minFps)]),
      row('P0', label + '帧间隔 P95', [stat(id + '.p95Ms', 'ms', maxGap)]),
      row('P0', label + '最长停顿', [stat(id + '.maxMs', 'ms', maxPause)])
    ])
  ],
  export: [
    row('P1', '短片首次导出完成耗时', [stat('coldMs', 'ms')], '首次确认 → 最终 MP4 可打开'),
    row('P1', '短片重复导出完成耗时', [stat('repeatMs', 'ms')], '同进程重复 3 次取中位数'),
    row('P1', '确认导出 → 首帧可送入编码器', [stat('firstReadyP95Ms', 'ms', { kind: '候选值', max: 2000 })], '4 次短片导出的 P95'),
    ...[['renderMs', '渲染'], ['captureMs', '捕获']].map(([id, label]) =>
      row('P1', '单帧' + label + '耗时', [stat('timing.perFrame.' + id + '.p50', 'ms'),
        stat('timing.perFrame.' + id + '.p95', 'ms', retest)])),
    row('P1', '首帧 → 末帧持续输出速度', [stat('inputFps', 'fps', { kind: '候选值', min: 22 })], '900 帧样片；899 ÷ 首末帧写入 FFmpeg 的间隔（秒）'),
    row('P1', '编码管线总耗时（含等待供帧）', [stat('timing.encoderPipelineMs', 'ms')]),
    row('P1', '末帧送完 → 成片可用', [
      stat('lastInputToFileP95Ms', 'ms', { kind: '候选值', max: 2000 }, '合计 P95'),
      stat('timing.encoderTailMs', 'ms', recording, '其中：末帧送完 → 编码器退出')
    ])
  ]
};
module.exports = { select, coverage };
