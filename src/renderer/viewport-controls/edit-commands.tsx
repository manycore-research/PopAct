import { useState, type KeyboardEvent } from 'react';
import { cameraBodyPoints, fitEditorSelection } from '../../shared/editor-framing';
import { softboxPosition } from '../../shared/softbox-motion';
import { objectGroup, selectableObjects, type DisplayedProject, type Vector3 } from '../../shared/project';
import type { CameraWorkspaceState } from '../camera/camera-workspace-state';
import type { CameraWorkspaceEdits } from '../camera/camera-workspace-edits';
import { GlbMaterialReplacement, MaterialReplacement } from './material-replacement';
import type { ModelPart } from '../../shared/modeling';
import type { GlbMaterialEdit } from '../../shared/glb-material';

export function useViewportEditCommands(state: CameraWorkspaceState, edits: CameraWorkspaceEdits,
  handlePathKey: (key: string, modifier: boolean) => boolean) {
  const { project, port, locked, guideDraft, selection, trajectoryTarget, selectedCameraBody, cameras, shots, sequence,
    positioned, setSelectedCameraBody, setFocusShot } = state;
  const [editingMaterial, setEditingMaterial] = useState<DisplayedProject['selectedMaterial']>();
  const material = project.selectedMaterial;
  const materialPart = material && project.modeling?.objects.find(o => o.objectId === material.objectId)?.parts.find(p => p.key === material.part);
  const materialOpen = !!editingMaterial && editingMaterial === material && !locked;

  function focusPoints(points: Vector3[]) {
    const canvas = state.editor.current?.querySelector('canvas');
    if (!port || !canvas) return;
    const next = fitEditorSelection(port.read(), points, { width: canvas.clientWidth, height: canvas.clientHeight });
    if (!next) return;
    if (state.visibleLayout === 'shooting') state.setLayout('dual');
    port.apply(next);
  }

  function focusCamera(id: string) {
    if (locked) return;
    const camera = state.liveCameras.find(camera => camera.id === id);
    if (camera) focusPoints(cameraBodyPoints(camera.view));
  }

  function focusObject(id: string) {
    if (!port || locked) return;
    const points = port.objectPoints?.(id);
    if (points?.length) {
      focusPoints(points);
      return;
    }
    const light = project.modeling?.softboxes?.find(light => light.objectId === id);
    if (light && !light.meshBinding) {
      const position = softboxPosition(light, state.sampleTime, state.targets);
      const radius = Math.max(0.15, ...light.size.map(value => value / 2));
      const [x, y, z] = position;
      focusPoints([[x - radius, y - radius, z - radius], [x + radius, y + radius, z + radius]]);
      return;
    }
    const bounds = state.targets.bounds?.(light?.meshBinding?.objectId ?? id, state.sampleTime);
    if (bounds) focusPoints(bounds.corners.map(({ x, y, z }) => [x, y, z]));
  }

  function deleteCamera(id: string) {
    if (locked || guideDraft || !cameras.some(camera => camera.id === id) ||
        shots.some(shot => shot.cameraId === id && shot.sourceLocked)) return;
    void edits.save({ ...sequence, cameras: cameras.filter(camera => camera.id !== id),
      shots: positioned.filter(shot => shot.cameraId !== id) }, () => {
      if (selectedCameraBody === id) {
        setSelectedCameraBody(undefined);
        setFocusShot(undefined);
      }
      if (shots.some(shot => shot.cameraId === id && selection.has(shot.id))) state.clearKeySelection();
      state.setPreviewSelection(previous => previous?.id === id ? undefined : previous);
    });
  }

  // A bound object stays addressable by the page and its animation tracks.
  function remove(ids: string[]) {
    if (!project.webScene) return { removeObjects: ids };
    const addedIds = new Set(project.webScene.objects.filter(object => object.content).map(object => object.objectId));
    const removeObjects = ids.filter(id => addedIds.has(id));
    const webChanges = ids.filter(id => !addedIds.has(id)).map(objectId => ({ objectId, visible: false }));
    return { ...(removeObjects.length && { removeObjects }), ...(webChanges.length && { webChanges }) };
  }

  function deleteObject(id: string) {
    if (locked || guideDraft || !selectableObjects(project).some(object => object.objectId === id)) return;
    void edits.commitEdit(async () => {
      await window.studio.moveObject({ projectId: project.projectId, expectedRevision: project.revision,
        requestId: crypto.randomUUID(), ...remove([id]) });
    });
  }

  function deleteSceneSelection() {
    if (trajectoryTarget || selection.size || selection === state.lightKeySelection.current?.ids) return false;
    if (material?.asset) return false;
    if (material) {
      void edits.commitEdit(async () => {
        await window.studio.moveObject({ projectId: project.projectId, expectedRevision: project.revision,
          expectedSelectedMaterial: material, requestId: crypto.randomUUID(),
          changes: [{ objectId: material.objectId, removeParts: [material.part] }] });
      });
      return true;
    }
    if (project.selectedObjectId) {
      const ids = project.selectedObjectIds ?? [project.selectedObjectId];
      const protectedGroup = ids.length > 1 && project.modeling?.objects.some(model => ids.includes(model.objectId) &&
        objectGroup(model) === 'characters');
      if (!protectedGroup) void edits.commitEdit(async () => {
        await window.studio.moveObject({ projectId: project.projectId, expectedRevision: project.revision,
          expectedSelectedObjectIds: ids, requestId: crypto.randomUUID(), ...remove(ids) });
      });
      return true;
    }
    if (!selectedCameraBody || !cameras.some(camera => camera.id === selectedCameraBody && !camera.hidden)) return false;
    deleteCamera(selectedCameraBody);
    return true;
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    const key = event.key.toLowerCase();
    if (!port || locked || guideDraft || event.defaultPrevented || event.nativeEvent.isComposing ||
        !(target instanceof Element) || !event.currentTarget.contains(target) ||
        target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog],[role=menu],.editor-box-selection') ||
        event.altKey || event.shiftKey || port.interacting?.()) return;
    if (target.closest('button,[role=button]') &&
        !(target.closest('.object-toolbar') && (key === 'delete' || key === 'backspace'))) return;
    const mac = window.studio.platform === 'darwin';
    const modifier = mac ? event.metaKey : event.ctrlKey;
    if ((mac ? event.ctrlKey : event.metaKey) ||
        !(modifier ? key === 'z' : ['insert', 'delete', 'backspace', 'escape', 'enter', 'c'].includes(key))) return;
    if (event.repeat) { event.preventDefault(); return; }
    if (handlePathKey(key, modifier)) { event.preventDefault(); return; }
    if (!modifier && key === 'c' && (materialPart || material?.asset)) {
      setEditingMaterial(material);
    } else if (key === 'delete' || key === 'backspace') {
      if (!deleteSceneSelection()) return;
    } else return;
    event.preventDefault();
  }

  function applyMaterial(change: { glbMaterial: GlbMaterialEdit } | { replaceParts: ModelPart[] }) {
    if (!material) return;
    const { objectId, part } = material;
    setEditingMaterial(undefined);
    void edits.commitEdit(async () => {
      await window.studio.moveObject({ projectId: project.projectId, expectedRevision: project.revision,
        expectedSelectedMaterial: { objectId, part }, requestId: crypto.randomUUID(), changes: [{ objectId, ...change }] });
    });
  }

  let materialDialog;
  const close = () => setEditingMaterial(undefined);
  if (materialOpen && material?.asset) {
    const { materials, materialIndex } = material.asset;
    const choices = materials.map((source, i) => ({ ...source, id: String(i) }));
    const fallback = { id: '', name: material.part, color: '#ffffff' };
    if (materialIndex === null) choices.unshift(fallback);
    materialDialog = <GlbMaterialReplacement choices={choices} initial={materialIndex === null ? fallback : choices[materialIndex]}
      close={close} apply={(id, color) => applyMaterial({ glbMaterial: { part: material.part, materialIndex: id === '' ? null : Number(id), color } })}/>;
  } else if (materialOpen && materialPart) {
    materialDialog = <MaterialReplacement models={project.modeling!.objects} part={materialPart}
      close={close} apply={part => applyMaterial({ replaceParts: [part] })}/>;
  }
  return { keyDown, materialDialog, deleteSceneSelection, focusCamera, focusObject, deleteCamera, deleteObject };
}
