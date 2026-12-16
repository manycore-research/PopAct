const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { packages } = require('../package-lock.json');

const rootNotice = join(__dirname, '../NOTICE');
const marker = '--- npm inventory (generated from package-lock.json) ---';

function noticeWithLockedPackages(notice) {
  const prefix = notice.split(marker);
  if (prefix.length !== 2) throw new Error('Expected one npm inventory marker in NOTICE');
  const rows = new Set();
  for (const [path, pkg] of Object.entries(packages)) {
    if (!path) continue;
    const name = pkg.name || path.split('node_modules/').pop();
    if (!pkg.version || !pkg.license) throw new Error('Missing version or license for ' + path);
    rows.add([name, pkg.version, pkg.license, pkg.dev ? 'development' : 'production'].join('\t'));
  }
  return prefix[0] + marker + '\nName\tVersion\tDeclared license\tnpm dependency set\n' +
    [...rows].sort().join('\n') + '\n';
}

function checkNotice() {
  const notice = readFileSync(rootNotice, 'utf8').replaceAll('\r\n', '\n');
  if (notice !== noticeWithLockedPackages(notice)) {
    throw new Error('Update NOTICE with node scripts/notice-inventory.cjs after changing dependencies');
  }
}

if (require.main === module) {
  const notice = readFileSync(rootNotice, 'utf8');
  writeFileSync(rootNotice, noticeWithLockedPackages(notice));
}
module.exports = { checkNotice };
