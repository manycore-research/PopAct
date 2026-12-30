const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { git, snapshot, checkout, build } = require('./snapshots.cjs');
const { select } = require('./rules.cjs');
const { sample, measure } = require('./benchmark.cjs');
const { compare, conclude, save } = require('./report.cjs');

function runSuite(name, dirs, project, temp, out, errors) {
  const rounds = [];
  function runSide(side, attempt) {
    const log = name + '-' + attempt + '-' + side + '.log';
    if (errors[side]) return { error: '构建失败', log: side + '-build.log' };
    try {
      if (name === 'playback' && !project.file) throw Error(project.error || '缺少固定播放项目');
      return { ...measure(name, dirs[side], project, temp, path.join(out, log)), log };
    } catch (error) {
      fs.appendFileSync(path.join(out, log), '\n' + error.message);
      return { error: '无法比较', detail: error.message, log };
    }
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    const head = runSide('head', attempt);
    const candidate = runSide('candidate', attempt);
    const comparison = compare(name, head, candidate);
    rounds.push({ head, candidate, comparison });
    if (comparison.status !== '提醒') break;
  }
  return { status: conclude(rounds), rounds };
}

function execute(root, temp, plan) {
  const reportBase = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'popact-perf']).trim();
  fs.mkdirSync(reportBase, { recursive: true });
  const out = fs.mkdtempSync(path.join(reportBase, new Date().toISOString().replaceAll(':', '-') + '-'));
  const report = { ...plan, machine: { platform: os.platform(), arch: os.arch(), os: os.release(), node: process.version },
    results: {}, status: '跳过' };
  try {
    if (plan.cases.length) {
      const dirs = {}, errors = {};
      const freshDependencies = plan.files.some(f => ['package-lock.json', 'yarn.lock', '.npmrc', '.yarnrc'].includes(f));
      for (const [side, tree] of Object.entries({ head: plan.head, candidate: plan.tree })) {
        const log = path.join(out, side + '-build.log');
        try {
          dirs[side] = checkout(root, temp, side, tree);
          build(root, dirs[side], log, freshDependencies);
        } catch (error) {
          fs.appendFileSync(log, '\n' + error.message);
          errors[side] = true;
        }
      }
      let project = {};
      if (plan.cases.includes('playback') && !errors.candidate) {
        try {
          project = sample(dirs.candidate, temp);
          report.playbackSample = { fixture: 'test/fixtures/character-animation.cjs', sha256: project.sha256 };
        } catch (error) {
          project.error = '无法生成固定播放项目：' + error.message;
        }
      }
      // Use the candidate measurement code and export fixture on both builds; product modules stay snapshot-local.
      if (!errors.head && !errors.candidate) {
        const inputs = ['scripts/benchmark-video', 'test/fixtures/project-inputs.cjs'];
        for (const input of inputs) {
          fs.cpSync(path.join(dirs.candidate, input), path.join(dirs.head, input), { recursive: true });
        }
      }
      report.harnessTree = plan.tree;
      for (const name of plan.cases) {
        console.log('实测 ' + name + '（HEAD → ' + plan.scope + '）');
        report.results[name] = runSuite(name, dirs, project, temp, out, errors);
      }
      const statuses = Object.values(report.results).map(result => result.status);
      report.status = ['扫描未完成', '未通过', '提醒'].find(label => statuses.some(s => s.startsWith(label))) || '通过';
    }
    if (git(root, ['rev-parse', 'HEAD']).trim() !== plan.head ||
        (plan.scope === '暂存快照' && git(root, ['write-tree']).trim() !== plan.tree)) {
      report.message = '扫描期间 HEAD 或暂存快照已变化，请重新选测。';
      report.status = '扫描未完成';
    }
  } catch (error) {
    report.status = '扫描未完成';
    report.message = error.message;
  }
  save(out, report);
  console.log(report.status + ' · ' + report.scope + '\n' + path.join(out, 'report.md'));
  return { '未通过': 1, '扫描未完成': 2 }[report.status] || 0;
}

function main() {
  const { values } = parseArgs({ options: { plan: { type: 'boolean' }, run: { type: 'boolean' }, route: { type: 'string' } } });
  if (Boolean(values.plan) === Boolean(values.run)) throw Error('请选择 --plan 或 --run');
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'popact-perf-'));
  try {
    const state = snapshot(root, temp);
    const plan = { ...state, ...select(state.files, JSON.parse(values.route || '{}')) };
    if (values.plan) {
      console.log(JSON.stringify(plan, null, 2));
      return 0;
    }
    return execute(root, temp, plan);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
try {
  process.exitCode = main();
} catch (error) {
  console.error('扫描未完成：' + error.message);
  process.exitCode = 2;
}
