import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';
import type { StudioProject } from '../shared/project';
import { verifyArchiveEntry } from './web-validation';
import { webDocument } from '../web-sdk';

export async function webPlayer(project: StudioProject) {
  if (!project.webSource || !project.webScene) throw new Error('No Web document.');
  const script = await readFile(join(__dirname, 'web-player.js'), 'utf8');
  const webSource = webDocument(project.webSource, project.webScene.mode);
  const { schemaVersion, projectId, revision, name, webScene, cinematography, projectAspect } = project;
  const scene: StudioProject = {
    schemaVersion, projectId, revision, name, boxes: [], webScene, cinematography, projectAspect, webSource
  };
  const data = JSON.stringify(scene).replaceAll('<', '\\u003c');
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; frame-src \'self\' about:; script-src \'unsafe-inline\' data: blob:; style-src \'unsafe-inline\' data: blob:; img-src data: blob:; media-src data: blob:; font-src data: blob:; connect-src data: blob:; base-uri \'none\'">' +
    '<style>body{margin:0;background:#111;color:white;display:flex;align-items:center;justify-content:center;height:100vh;overflow:hidden}iframe{border:0;flex:none}</style>' +
    '<body><script id="project" type="application/json">' + data + '</script><script>' +
    script.replace(/<\/script/gi, '<\\/script') + '</script>';
}

export async function exportWebPlayer(project: StudioProject, path: string, format: 'html' | 'zip') {
  const html = Buffer.from(await webPlayer(project));
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    if (format === 'html') await writeFile(temporary, html, { flag: 'wx' });
    else {
      const archive = new ZipFile();
      archive.addBuffer(html, 'index.html');
      const done = pipeline(archive.outputStream, createWriteStream(temporary, { flags: 'wx' }));
      archive.end();
      await done;
      await verifyArchiveEntry(temporary, 'index.html', html);
    }
    if (format === 'html' && !(await readFile(temporary)).equals(html)) throw new Error('Web player write failed.');
    await rename(temporary, path);
    return path;
  } finally {
    await rm(temporary, { force: true });
  }
}
