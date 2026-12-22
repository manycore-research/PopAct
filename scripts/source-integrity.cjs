const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { readdir } = require('node:fs/promises');
const { join } = require('node:path');

function isGeneratedSourceEntry(name) {
  return name === '.DS_Store' || name === '__pycache__' || name.endsWith('.pyc');
}

async function fileSha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Include relative paths in the digest so renames and content changes are both visible.
async function studioSourceRecord(sourceDirectory) {
  const hash = createHash('sha256');
  let fileCount = 0;
  async function visit(relative) {
    const entries = await readdir(join(sourceDirectory, relative), { withFileTypes: true });
    entries.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
    for (const entry of entries) {
      if (isGeneratedSourceEntry(entry.name)) continue;
      const path = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        await visit(path);
      } else {
        if (!entry.isFile()) throw new Error('Expected a regular source file: ' + path);
        const digest = await fileSha256(join(sourceDirectory, path));
        hash.update(JSON.stringify([path, digest]) + '\n');
        fileCount++;
      }
    }
  }
  await visit('');
  if (!fileCount) throw new Error('Empty PopAct source directory: ' + sourceDirectory);
  return { fileCount, sha256: hash.digest('hex') };
}

module.exports = { fileSha256, isGeneratedSourceEntry, studioSourceRecord };
