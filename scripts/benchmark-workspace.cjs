// Run after compiling the Node runtime with: node scripts/benchmark-workspace.cjs
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { benchmarkCommits } = require('./benchmark-video/commit.cjs');
const root = resolve(__dirname, '..');
const { Workspace } = require(join(root, 'dist/node/runtime/workspace'));

async function main() {
  if (process.argv.includes('--ipc')) {
    require('node:child_process').execFileSync(require('electron'), [join(__dirname, 'benchmark-video/interaction.cjs')], { stdio: 'inherit' });
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), 'studio-workspace-bench-'));
  try {
    const commits = await benchmarkCommits(root, directory);
    const scene = JSON.parse(await readFile(join(directory, 'commit-500/scene.json'), 'utf8'));
    const startup = [];
    for (const count of [1, 10]) {
      const library = join(directory, 'library-' + count);
      await mkdir(library);
      for (let i = 0; i < count; i++) {
        await writeFile(join(library, i + '.json'), JSON.stringify({ ...scene, projectId: 'bench-' + i }, null, 2));
      }
      const samples = [];
      for (let i = 0; i < 5; i++) {
        const workspace = new Workspace(library, undefined, () => {});
        const start = performance.now();
        await workspace.init(false);
        samples.push(performance.now() - start);
        if ((await workspace.listSummaries()).length !== count) throw Error('Missing project summary');
      }
      startup.push({ count, firstMs: samples[0], medianMs: samples.toSorted((a, b) => a - b)[2], samples });
    }
    console.log(JSON.stringify({ commits, startup }, null, 2));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
