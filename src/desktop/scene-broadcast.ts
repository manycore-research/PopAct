import type { WebContents } from 'electron';
import type { DisplayedProject, SceneInteraction } from '../shared/project';
import type { Workspace } from '../runtime/workspace';

export function broadcastScene(contents: Pick<WebContents, 'send'>, workspace: Workspace, scene: DisplayedProject | null,
  kind?: 'interaction', openedTab?: string, background?: boolean) {
  if (kind === 'interaction' && scene) {
    // Include cleared fields as well: selecting a camera clears the object, and setView clears a timeline request.
    const { projectId, revision, selectedObjectId, selectedObjectIds, selectedTargets, selectedMaterial, timelineSelectionId, objectSelectionSequence, requestedCameraSelection, requestedTimeline, requestedView, generating } = scene;
    const state: SceneInteraction = { projectId, revision, selectedObjectId, selectedObjectIds, selectedTargets, selectedMaterial, timelineSelectionId, objectSelectionSequence, requestedCameraSelection, requestedTimeline,
      requestedView, generating, history: workspace.historyState };
    contents.send('studio:scene-interaction', state);
  } else {
    contents.send('studio:scene-changed', scene && { ...scene, history: workspace.historyState },
      scene ? workspace.projectSummary(scene.projectId) : null, openedTab, background);
  }
}
