const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function git(root, args, index) {
  const env = index ? { ...process.env, GIT_INDEX_FILE: index } : process.env;
  return execFileSync('git', args, { cwd: root, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function snapshot(root, temp) {
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const headTree = git(root, ['rev-parse', head + '^{tree}']).trim();
  let tree = git(root, ['write-tree']).trim();
  let scope = '暂存快照';
  if (tree === headTree) {
    scope = '工作区预检';
    const index = path.join(temp, 'workspace.index');
    git(root, ['read-tree', head], index);
    git(root, ['add', '-A', '--', '.'], index);
    tree = git(root, ['write-tree'], index).trim();
  }
  const files = git(root, ['diff', '--no-renames', '--name-only', '-z', head, tree]).split('\0').filter(Boolean);
  return { head, tree, scope, files };
}

function checkout(root, temp, name, tree) {
  const dir = path.join(temp, name);
  const index = path.join(temp, name + '.index');
  fs.mkdirSync(dir);
  git(root, ['read-tree', tree], index);
  git(root, ['checkout-index', '--all', '--prefix=' + dir.replaceAll('\\', '/') + '/'], index);
  return dir;
}

function installInputs(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json')));
  return JSON.stringify([
    manifest.dependencies, manifest.devDependencies, manifest.optionalDependencies, manifest.overrides,
    ...['package-lock.json', 'yarn.lock', '.npmrc', '.yarnrc'].map(file => {
      const full = path.join(dir, file);
      return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    })
  ]);
}

function build(root, dir, logFile, freshDependencies) {
  const env = { ...process.env };
  delete env.STUDIO_PACKAGE_CHANNEL;
  delete env.STUDIO_PACKAGE_BUILD_DIR;
  const log = fs.openSync(logFile, 'w');
  function npm(...args) {
    const cli = process.env.npm_execpath;
    const options = { cwd: dir, env, stdio: ['ignore', log, log], timeout: 600000 };
    if (cli && /npm-cli\.js$/.test(cli)) execFileSync(process.execPath, [cli, ...args], options);
    else execFileSync('npm', args, { ...options, shell: process.platform === 'win32' });
  }
  try {
    const modules = path.join(root, 'node_modules');
    if (!freshDependencies && fs.existsSync(modules) && installInputs(root) === installInputs(dir)) {
      fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'junction');
    } else {
      npm('ci', '--no-audit', '--no-fund');
    }
    npm('run', 'build:node');
  } finally {
    fs.closeSync(log);
  }
}

module.exports = { git, snapshot, checkout, build };
