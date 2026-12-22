// The macOS helper uses the system frameworks from Xcode Command Line Tools.
if (process.platform === 'darwin') {
  const { execFileSync } = require('node:child_process');
  const { existsSync, mkdirSync, statSync } = require('node:fs');
  const { dirname, join } = require('node:path');
  const { buildDirectory } = require('./build-directory.cjs');
  const source = 'src/mcp/window-layout.swift';
  const output = join(buildDirectory(), 'node/mcp/window-layout');
  mkdirSync(dirname(output), { recursive: true });
  if (!existsSync(output) || statSync(source).mtimeMs > statSync(output).mtimeMs) {
    execFileSync('xcrun', ['swiftc', source, '-o', output], { stdio: 'inherit' });
  }
}
