export function parameterPanelOpen(manualOpen: boolean | null, pinned: boolean, selectionKey: string) {
  return manualOpen ?? (pinned || selectionKey !== '');
}

export function scenePanelSelectionKey(selection: {
  selectedObjectIds?: string[];
  selectedObjectId?: string;
  selectedLightId?: string;
  cameraId?: string;
  shotId?: string;
  selectedMaterial?: { objectId: string; part: string };
}) {
  return [
    selection.selectedObjectIds?.join(','),
    selection.selectedObjectId,
    selection.selectedLightId,
    selection.cameraId,
    selection.shotId,
    selection.selectedMaterial && `${selection.selectedMaterial.objectId}:${selection.selectedMaterial.part}`,
  ].filter(Boolean).join('|');
}
