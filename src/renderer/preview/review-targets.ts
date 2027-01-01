import { useState } from 'react';
import { nextSelection, sceneSelection, type SelectionMode } from '../../shared/object-selection';
import { sceneObjects, selectableObjects, type DisplayedProject } from '../../shared/project';
import { referenceKey, referencePath, type ReferenceTarget, type SceneReference } from '../agents/agent-references';
import type { CameraPort } from './shot-preview';

export function isSceneTarget(ref: SceneReference) {
  return ref.kind === 'object' || ref.kind === 'part' || ref.kind === 'node';
}

export function useReviewTargets(project: DisplayedProject | undefined, port: CameraPort | null,
  onError: () => void) {
  const [pending, setPending] = useState(0);
  const objects = project ? selectableObjects(project) : [];
  function resolve(ref: ReferenceTarget): SceneReference[] {
    if (!project) return [];
    const owner = ref.ownerId ?? ref.id;
    if (ref.ownerId && port) {
      const path = referencePath(project, port.referenceParts.getSnapshot(), owner, ref.id);
      if (path?.length) return path;
    }
    const root = objects.find(item => item.objectId === owner);
    return root ? [{ kind: 'object', id: owner, name: root.name }] : [];
  }
  const paths = project ? sceneSelection(project).map(({ objectId, part }) =>
    resolve(part ? { kind: 'part', ownerId: objectId, id: part } : { kind: 'object', id: objectId })) : [];
  const selected = paths.flatMap(path => path.slice(-1));
  // Keep the @ menu narrower than the set of references a saved note can contain.
  const choices: SceneReference[] = [];
  const activeId = paths.at(-1)?.[0]?.id;
  for (const { objectId, name } of project ? sceneObjects(project) : []) {
    if (!objectId) continue;
    const ref: SceneReference = { kind: 'object', id: objectId, name };
    if (objectId === activeId) choices.unshift(ref);
    else choices.push(ref);
  }

  function target(ref: SceneReference) {
    return ref.ownerId ? { objectId: ref.ownerId, part: ref.id } : { objectId: ref.id };
  }

  async function select(refs: SceneReference[], mode: SelectionMode = 'replace') {
    if (!project) return;
    setPending(n => n + 1);
    try {
      // Each mention has its own position, but each scene target can only be selected once.
      const unique = new Map(refs.filter(isSceneTarget).map(ref => [referenceKey(ref), target(ref)]));
      let selection: ReturnType<typeof sceneSelection> = [];
      for (const hit of unique.values()) {
        selection = nextSelection(selection, [hit], 'toggle',
          id => !!project.modeling?.softboxes?.some(box => box.objectId === id));
      }
      await window.studio.selectTargets(project.projectId, selection, mode);
    } catch {
      onError();
    } finally {
      setPending(n => n - 1);
    }
  }
  return { selected, choices, resolve, select, pending: pending > 0 };
}
