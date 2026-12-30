const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { coverage } = require('./rules.cjs');

function sample(dir, temp) {
  const { characterAnimation } = require(path.join(dir, 'test/fixtures/character-animation.cjs'));
  const { encodeScene } = require(path.join(dir, 'dist/node/runtime/scene-file'));
  const content = JSON.stringify(encodeScene(characterAnimation()));
  const file = path.join(temp, 'sample', 'project.json');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, content);
  return { file, sha256: createHash('sha256').update(content).digest('hex') };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarize(name, rows) {
  const playback = name === 'playback';
  if (playback && (rows.length !== 1 || rows[0].passes?.length !== 3 || !(rows[0].dpr > 0))) {
    throw Error('播放样本缺少三轮数据或 DPR');
  }
  const summary = {};
  let rounds = rows[0]?.passes;
  if (!playback) {
    const short = rows.filter(r => r.run < 4 && r.timing?.frames === 30);
    const first = short.find(r => r.run === 0);
    const repeated = short.filter(r => r.run > 0);
    const elapsed = (r, end, start = 'confirmedAt') => {
      const from = r?.events?.[start], to = r?.events?.[end];
      if (Number.isFinite(from) && Number.isFinite(to)) return to - from;
    };
    const usable = ms => Number.isFinite(ms) && ms >= 0;
    const cold = elapsed(first, 'fileOpenedAt');
    if (usable(cold)) summary.coldMs = cold;
    const warm = repeated.map(r => elapsed(r, 'fileOpenedAt'));
    if (warm.length === 3 && warm.every(usable)) summary.repeatMs = median(warm);
    if (short.length === 4 && [0, 1, 2, 3].every(run => short.some(r => r.run === run))) {
      // Nearest-rank P95 over four independent short jobs is their maximum.
      const ready = short.map(r => elapsed(r, 'firstReadyAt'));
      if (ready.every(usable)) summary.firstReadyP95Ms = Math.max(...ready);
      const delivery = short.map(r => {
        const tail = r.timing.encoderTailMs;
        const file = elapsed(r, 'fileOpenedAt', 'encoderExitedAt');
        if (usable(tail) && usable(file)) return tail + file;
      });
      if (delivery.every(usable)) summary.lastInputToFileP95Ms = Math.max(...delivery);
    }
    const long = rows.find(r => r.run === 4 && r.timing?.frames === 900)?.events;
    if (long?.inputFrames === 900 && long.lastInputAt > long.firstInputAt) {
      summary.inputFps = 899000 / (long.lastInputAt - long.firstInputAt);
    }
    if (repeated.length !== 3) return summary;
    rounds = repeated;
  }
  for (const spec of coverage[name].flatMap(item => item.stats)) {
    const key = spec.key;
    const values = rounds.map(round => key.split('.').reduce((value, field) => value?.[field], round));
    if (!values.every(Number.isFinite)) continue;
    if (key.endsWith('.fps')) {
      const view = key.split('.')[0];
      if (rounds.every(r => Number.isInteger(r[view].frames) && r.elapsedMs > 0)) {
        summary[key] = rounds.reduce((n, r) => n + r[view].frames, 0) * 1000 / rounds.reduce((n, r) => n + r.elapsedMs, 0);
      }
    } else {
      summary[key] = key.endsWith('.maxMs') ? Math.max(...values) : median(values);
    }
  }
  return summary;
}

// Only output/quality assertions from the benchmark count as correctness failures.
// Encoder startup errors, missing resources and timeouts remain incomplete measurements.
function qualityFailure(stderr) {
  return /Playback changed the (resolution|editor image|shooting image)|Video quality check:/.test(stderr);
}

function measure(name, dir, project, temp, logFile) {
  const electron = require(path.join(dir, 'node_modules/electron'));
  const profile = fs.mkdtempSync(path.join(temp, 'electron-'));
  const args = [path.join(__dirname, 'electron.cjs')];
  if (name === 'playback') args.push('--scene-playback=' + project.file);
  else args.push('--scan-export');
  const env = { ...process.env, POPACT_PERF_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, args, { cwd: dir, env, encoding: 'utf8', timeout: name === 'export' ? 620000 : 180000, maxBuffer: 16 * 1024 * 1024 });
  fs.writeFileSync(logFile, [run.stdout, run.stderr, run.error?.message].filter(Boolean).join('\n'));
  const lines = (run.stdout || '').split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  const environment = lines.find(row => row.perfEnvironment)?.perfEnvironment;
  const rows = lines.filter(row => name === 'playback' ? 'passes' in row : 'run' in row);
  if (run.status !== 0) {
    const error = qualityFailure(run.stderr || '') ? '校验失败' : '运行中断';
    const detail = (run.stderr || run.error?.message || 'Electron 退出 ' + run.status).trim().slice(-1600);
    return { error, detail, environment, rows, summary: rows.length ? summarize(name, rows) : {} };
  }
  if (!environment?.gpu?.length || !environment.dpr) throw Error('缺少 GPU 或 DPR 采样');
  return { environment, rows, summary: summarize(name, rows) };
}

module.exports = { sample, summarize, measure, median };
