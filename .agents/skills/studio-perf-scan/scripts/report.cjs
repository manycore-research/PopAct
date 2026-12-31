const fs = require('node:fs');
const path = require('node:path');
const { coverage } = require('./rules.cjs');
const { median } = require('./benchmark.cjs');

function compare(name, head, candidate) {
  const errors = [head.error && 'HEAD ' + head.error, candidate.error && '本次 ' + candidate.error].filter(Boolean).join('，');
  let incompatible;
  if (!head.environment?.gpu?.length || !candidate.environment?.gpu?.length) incompatible = errors || '缺少 GPU 采样';
  else if (JSON.stringify(head.environment.gpu) !== JSON.stringify(candidate.environment.gpu) ||
      head.environment.dpr !== candidate.environment.dpr || (name === 'playback' && head.rows?.[0]?.dpr !== candidate.rows?.[0]?.dpr)) {
    incompatible = 'GPU 或 DPR 不一致';
  }
  const reason = errors || incompatible;
  const values = coverage[name].flatMap(item => item.stats.map(({ key, unit, rule, label }) => {
    const base = head.summary?.[key], current = candidate.summary?.[key];
    const value = { key, unit, rule, label, priority: item.priority, base, current };
    if (incompatible || !Number.isFinite(base) || !Number.isFinite(current)) {
      return { ...value, missing: incompatible || errors || '缺少有效采样 ' + key };
    }
    const delta = current - base;
    const limitExceeded = n => n > rule.max || n < rule.min;
    const over = rule.kind === '复测线' ? delta > rule.absolute && delta > base * rule.percent / 100 : limitExceeded(current);
    return { ...value, delta, percent: base === 0 ? null : delta * 100 / base, over, headOver: limitExceeded(base) };
  }));
  const items = coverage[name].map(item => {
    const samples = values.filter(v => item.stats.some(s => s.key === v.key));
    const missing = [...new Set(samples.map(v => v.missing).filter(Boolean))];
    let state = '已覆盖';
    if (!samples.length || samples.every(v => v.missing)) state = '未覆盖';
    else if (missing.length) state = '部分覆盖';
    return { priority: item.priority, label: item.label, state, note: item.note, samples };
  });
  let status = '通过';
  if (reason || items.some(item => item.state !== '已覆盖')) status = '扫描未完成';
  else if (values.some(value => value.over)) status = '提醒';
  return { status, reason, values, coverage: items };
}

function confirmedFailure(value, initialValues) {
  return value.over && !value.missing && value.rule.kind === '已确认硬阈值' && value.priority === 'P0' &&
    !value.headOver && initialValues.some(first => first.key === value.key && first.over);
}

function recommendation(samples, initialValues) {
  if (samples.some(value => confirmedFailure(value, initialValues))) return '❌不通过';
  if (samples.some(value => value.over && !value.missing)) return '⚠️建议修正';
  if (!samples.length || samples.some(value => value.missing)) return '待补采样';
  if (samples.every(value => value.rule.kind === '记录')) return '仅记录';
  return '✅通过';
}

function conclude(rounds) {
  const last = rounds.at(-1).comparison;
  if (rounds.length === 1 || last.status === '未通过' || last.status === '扫描未完成') return last.status;
  const repeated = last.values.filter(value => value.over && rounds[0].comparison.values.some(v => v.key === value.key && v.over));
  if (last.values.some(v => confirmedFailure(v, rounds[0].comparison.values))) return '未通过';
  if (repeated.length) return '提醒（复测仍超线）';
  return last.values.some(v => v.over) ? '提醒（复测出现其他超线项）' : '通过（首次超线未复现）';
}

const format = value => Number.isFinite(value) ? Number(value.toFixed(2)).toString() : '—';
function statName(stat) {
  return stat.label || (/\.(p50|p95)$/.exec(stat.key)?.[1] || '').toUpperCase();
}

function threshold(s) {
  const { rule } = s;
  if (rule.kind === '记录') return '无阈值';
  const limit = rule.kind === '复测线' ? '较 HEAD 增加 > ' + rule.percent + '% 且 > ' + rule.absolute + ' ' + s.unit :
    (rule.min === undefined ? '≤ ' + rule.max : '≥ ' + rule.min) + ' ' + s.unit;
  return rule.kind + ' ' + limit;
}

function detailStats(name, side) {
  const result = {};
  if (!side.rows?.length) return result;
  function add(label, values) {
    if (values.length && values.every(Number.isFinite)) result[label] = median(values);
  }
  if (name === 'playback') {
    const passes = side.rows[0].passes;
    add('完整播放窗口（ms）', passes.map(r => r.elapsedMs));
    add('镜头预览首帧（ms）', passes.map(r => r.firstFrameMs));
    for (const [view, label] of [['editor', '主视口'], ['shooting', '镜头预览']]) {
      add(label + '有效帧数', passes.map(r => r[view].frames));
      add(label + '超过 30 fps 帧预算的间隔数', passes.map(r => r[view].overBudget));
    }
  } else {
    const rounds = side.rows.slice(1, 4);
    for (const [key, label] of Object.entries({ renders: '渲染次数', resizes: '尺寸重设次数', bytes: '捕获字节数',
      peakInFlight: '峰值在途帧', overlappingFrames: '重叠捕获帧数', syncP50: '捕获同步调用 P50（ms）',
      syncP95: '捕获同步调用 P95（ms）', captureP50: '视口捕获调用 P50（ms）', captureP95: '视口捕获调用 P95（ms）' })) {
      add(label, rounds.map(r => r[key]));
    }
    const stages = new Set(rounds.flatMap(r => Object.keys(r.timing?.perFrame ?? {})));
    for (const stage of stages) {
      if (stage === 'renderMs' || stage === 'captureMs') continue;
      for (const q of ['p50', 'p95']) add(stage + ' ' + q.toUpperCase() + '（ms）', rounds.map(r => r.timing.perFrame[stage]?.[q]));
    }
  }
  return result;
}

function save(dir, report) {
  const lines = ['# 本地性能扫描', '', '**' + report.status + '** · ' + report.scope + '。结论仅适用于本次可比较且有判定线的指标。'];
  if (report.message) lines.push('', report.message);
  for (const [name, suite] of Object.entries(report.results)) {
    lines.push('', '## ' + (name === 'playback' ? '编辑器预览播放' : '视频导出') + ' · ' + suite.status);
    for (const [i, round] of suite.rounds.entries()) {
      const result = round.comparison;
      const counts = ['已覆盖', '部分覆盖', '未覆盖'].map(state => state + ' ' + result.coverage.filter(item => item.state === state).length);
      lines.push('', '### ' + (i ? '复测' : '首测') + ' · ' + result.status, '', counts.join(' / '));
      if (result.reason) lines.push('', result.reason);
      lines.push('', '| 开发回归指标 | 规范阈值 | HEAD | 本次值 | 结论 | 差值 / 变化率 | 采样说明 |', '|---|---|---:|---:|---|---:|---|');
      for (const item of result.coverage) {
        const initialValues = i ? suite.rounds[0].comparison.values : [];
        item.recommendation = recommendation(item.samples, initialValues);
        for (const s of item.samples) {
          s.recommendation = recommendation([s], initialValues);
          const label = [item.priority, item.label, statName(s)].filter(Boolean).join(' ');
          const measured = value => Number.isFinite(value) ? format(value) + ' ' + s.unit : '—';
          const change = s.missing ? '—' : measured(s.delta) + ' / ' + (s.percent == null ? '—' : format(s.percent) + '%');
          const notes = [s.missing, s.headOver && 'HEAD 已超线', item.note].filter(Boolean).join('，');
          lines.push('| ' + [label, threshold(s), measured(s.base), measured(s.current), s.recommendation, change, notes].join(' | ') + ' |');
        }
      }
      round.auxiliaryMedians = { head: detailStats(name, round.head), candidate: detailStats(name, round.candidate) };
    }
  }
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(dir, 'report.md'), lines.join('\n') + '\n');
}
module.exports = { compare, conclude, save };
