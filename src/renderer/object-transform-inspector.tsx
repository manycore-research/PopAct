import { ObjectPreview } from './object-preview';
import type { ReactNode } from 'react';
import type { Vector3 } from '../shared/project';
import { NumberField } from './camera-inspector-fields';
import type { CameraWorkspaceEdits } from './camera-workspace-edits';
import { useLanguage } from './language';
import type { TimelineObject } from './object-timeline-rows';

// The viewport displays Z up. Extents follow the same axis order without the direction sign.
export const viewportAxes = [
  { label: 'X', axis: 0, sign: 1 },
  { label: 'Y', axis: 2, sign: -1 },
  { label: 'Z', axis: 1, sign: 1 }
] as const;

export function ObjectTransformInspector({ object, locked, edit, motionFields, children }: {
  object: TimelineObject; locked: boolean; edit: CameraWorkspaceEdits['editSelectedTransform'];
  motionFields?: ReactNode; children?: ReactNode;
}) {
  const { t } = useLanguage();
  const id = object.objectId;
  if (!id) return null;
  const canTransform = !('transform' in object) || object.transform;
  const kind = 'transform' in object ? 'object' : 'parts' in object && object.parts.length > 1 ? 'group' : 'mesh';
  const fields = [
    { key: 'position', title: t('camera.position'), value: object.position, unit: 'm' },
    { key: 'rotation', title: t('viewport.rotate'), value: object.rotation ?? [0, 0, 0], unit: '°' },
    'size' in object && !('scale' in object) ? { key: 'size', title: t('character.size'), value: object.size, unit: 'm' }
      : { key: 'scale', title: t('scene.scale'), value: object.scale ?? [1, 1, 1], unit: undefined }
  ] as const;

  return <aside className="camera-inspector" aria-label={object.name}>
    <header>{object.name}</header>
    <ObjectPreview id={id} name={object.name} kind={kind} />
    {children}
    {canTransform && motionFields !== undefined && <section className="camera-property-group">{motionFields}</section>}
    {canTransform && <section className="camera-property-group">
      {fields.map(({ key, title, value, unit }) => {
        const extent = key === 'scale' || key === 'size';
        if (!extent && motionFields !== undefined) return null;
        return <div className="camera-field" key={key} role="group" aria-label={title}>
          <h4>{title}</h4>
          <div className="camera-vector">
            {viewportAxes.map(({ label, axis, sign }) => {
              const direction = extent ? 1 : sign;
              return <NumberField key={axis} label={title + ' ' + label} axis={label} unit={unit}
                value={value[axis] * direction} min={extent ? Number.MIN_VALUE : -10000}
                max={10000} precision={4} compact disabled={locked} change={nextValue => {
                  const next: Vector3 = [...value];
                  next[axis] = nextValue * direction;
                  edit({ objectId: id, [key]: next });
                }}/>;
            })}
          </div>
        </div>;
      })}
    </section>}
  </aside>;
}
