import { defaultProjectAspect } from '../shared/shot-aspect';
import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createProject } from './edit';
import type { ProjectTemplate, StudioProject } from '../shared/project';
import { ProjectEncoder } from './scene-file';
import { storeProjectWebSource } from './project-resources';

export async function writeAtomicText(filename: string, contents: string, preserveModifiedTime?: Date) {
  const temp = filename + '.' + randomUUID() + '.tmp';
  const handle = await open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(contents);
    if (preserveModifiedTime) await handle.utimes(preserveModifiedTime, preserveModifiedTime);
    await rename(temp, filename);
    return await handle.stat();
  } finally {
    await handle.close();
    await rm(temp, { force: true });
  }
}

export function assignEditorIds(project: StudioProject) {
  let changed = false;
  for (const box of [...project.boxes, ...(project.modeling?.softboxes ?? [])]) {
    if (box.objectId) continue;
    box.objectId = randomUUID();
    changed = true;
  }
  return changed;
}

export async function saveProject(filename: string, project: StudioProject, preserveModifiedTime?: Date, encoder = new ProjectEncoder()) {
  if (project.boxes.some(box => !box.objectId) || project.modeling?.softboxes?.some(box => !box.objectId)) {
    // Standalone callers may save a freshly loaded legacy file before opening an editor.
    project = { ...project, boxes: project.boxes.map(box => ({ ...box })) };
    if (project.modeling?.softboxes) project.modeling = { ...project.modeling, softboxes: project.modeling.softboxes.map(box => ({ ...box })) };
    assignEditorIds(project);
  }
  const sourceHash = project.webScene?.sourceHash;
  if (sourceHash && project.webSource !== undefined) await storeProjectWebSource(filename, sourceHash, project.webSource);
  const json = encoder.encode(project, project.webSource !== undefined ? sourceHash : undefined);
  return writeAtomicText(filename, json + '\n', preserveModifiedTime);
}

export async function createLocalProject(directory: string, name: string, template: ProjectTemplate = 'empty', projectAspect = defaultProjectAspect) {
  const input = createProject.parse({ name, template, projectAspect });
  const project: StudioProject = {
    schemaVersion: 1, projectId: randomUUID(), revision: 0, name: input.name, projectAspect: input.projectAspect, boxes: []
  };
  await mkdir(directory, { recursive: true });
  const path = join(directory, project.projectId + '.json');
  return { project, path, file: await saveProject(path, project) };
}
