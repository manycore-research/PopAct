// Keep the legal text from each installed npm package, including bundled dependencies
// whose attribution appears only in a README or in a source comment.
const { readFileSync, readdirSync, writeFileSync, mkdirSync } = require('node:fs');
const { join, dirname } = require('node:path');

const namedNotice = /licen[cs]e|copying|notice|copyright|authors|patents|unlicense|attribution|acknowledg|^ofl\b/i;
const sourceFile = /\.(?:[cm]?[jt]sx?|css|scss|json|map|h|hh|hpp|c|cc|cpp|rs|py|gypi?|toml|sh|md|txt|wgsl|glsl|vert|frag|cmake|inc|m|mm|in|asm|s|def|idl|proto|yml|yaml|mk|inl|java|swift)$/i;
const legalText = /copyright|all rights reserved|SPDX-License-Identifier|@licen[cs]e|@preserve|permission is hereby granted|redistribution and use|licen[cs]ed under/i;

function collectComments(source, notices, path) {
  if (!legalText.test(source)) return;
  // Include adjacent line comments so multi-line grants keep their conditions.
  const comments = /\/\*[\s\S]*?\*\/|(?:^[ \t]*(?:\/\/|#(?!include|define))[^\n]*(?:\n|$))+/gm;
  for (const [comment] of source.matchAll(comments)) {
    const text = comment.trim();
    if (legalText.test(text) && !notices.has(text)) notices.set(text, path);
  }
}

function archivePackage(zip, directory, prefix, legalRoot, options) {
  const notices = new Map();
  function visit(folder, relative) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const path = relative + '/' + entry.name;
      const file = join(folder, entry.name);
      if (entry.isDirectory()) {
        visit(file, path);
        continue;
      }
      if (!entry.isFile()) continue;
      const document = namedNotice.test(entry.name) || /readme/i.test(entry.name);
      if (!document && !sourceFile.test(entry.name)) continue;
      zip.addFile(file, path, options);
      if (document || /\.(?:md|txt)$/i.test(entry.name)) {
        const text = readFileSync(file, 'utf8').trim();
        if (text && (namedNotice.test(entry.name) || legalText.test(text))) notices.set(text, path);
      } else if (entry.name.endsWith('.map')) {
        const map = JSON.parse(readFileSync(file, 'utf8'));
        for (const source of map.sourcesContent || []) {
          if (source) collectComments(source, notices, path);
        }
      } else if (!entry.name.endsWith('.json')) {
        collectComments(readFileSync(file, 'utf8'), notices, path);
      }
    }
  }
  visit(directory, prefix);
  const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  if (pkg.name === 'pyodide') {
    const vendor = join(__dirname, '../vendor/pyodide', pkg.version);
    for (const name of ['Pyodide-LICENSE.txt', 'CPython-LICENSE.txt', 'SOURCE-NOTICE.txt']) {
      const file = join(vendor, name);
      const path = prefix + '/' + name;
      zip.addFile(file, path, options);
      notices.set(readFileSync(file, 'utf8').trim(), path);
    }
  }
  // The architecture-specific jco tarballs refer to the wrapper and omit its license.
  if (pkg.name.startsWith('@bytecodealliance/jco-node-fs-')) {
    const wrapper = join(dirname(directory), 'jco-node-fs');
    const metadata = JSON.parse(readFileSync(join(wrapper, 'package.json'), 'utf8'));
    if (metadata.version !== pkg.version || metadata.license !== pkg.license) {
      throw new Error('Review the jco native license for ' + prefix);
    }
    notices.set(readFileSync(join(wrapper, 'LICENSE'), 'utf8').trim(), metadata.name + '/LICENSE');
  }
  if (!notices.size) throw new Error('Missing offline notice for ' + prefix);
  const sections = [pkg.name + ' ' + pkg.version, 'Declared license: ' + JSON.stringify(pkg.license)];
  for (const [text, path] of notices) sections.push(path + '\n' + text);
  const output = join(legalRoot, prefix.replaceAll('node_modules/', 'packages/'), 'NOTICES.txt');
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, sections.join('\n\n') + '\n');
}

module.exports = { archivePackage };
