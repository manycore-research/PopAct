import type { DisplayedProject } from './project';

export interface ObjectTarget { objectId: string; part?: string }
export type SelectionMode = 'replace' | 'pick' | 'toggle';

export function sceneSelection(project: Pick<DisplayedProject, 'selectedTargets' | 'selectedObjectIds' | 'selectedObjectId' | 'selectedMaterial'>): ObjectTarget[] {
  if (project.selectedTargets) return project.selectedTargets;
  if (project.selectedMaterial) {
    const { objectId, part } = project.selectedMaterial;
    return [{ objectId, part }];
  }
  return (project.selectedObjectIds ?? (project.selectedObjectId ? [project.selectedObjectId] : [])).map(objectId => ({ objectId }));
}

// Both camera and scene clicks use the same ordered selection. Whole objects
// exclude their own parts. Explicit replacement is used for recalling a note.
export function nextSelection(current: ObjectTarget[], incoming: ObjectTarget[], mode: SelectionMode,
  light: (id: string) => boolean) {
  const hit = incoming[0];
  if (!hit || mode === 'replace') return incoming;
  const index = current.findIndex(t => t.objectId === hit.objectId && t.part === hit.part);
  if (index !== -1) return current.filter((_, i) => i !== index);
  if (mode === 'pick' || light(hit.objectId) || current.some(t => light(t.objectId))) return [hit];
  return [...current.filter(t => t.objectId !== hit.objectId || (t.part && hit.part)), hit];
}
