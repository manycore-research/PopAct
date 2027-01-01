import { ObjectPreview } from '../preview/object-preview';
import { useState, type ReactNode } from 'react';
import { Link2, Unlink2 } from 'lucide-react';
import { Button } from '../components/ui/button';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import type { SpatialObject, Vector3 } from '../../shared/project';
import { NumberField } from './camera-inspector-fields';
import type { CameraWorkspaceEdits } from '../camera/camera-workspace-edits';
import { useLanguage } from '../i18n/language';

// The viewport displays Z up. Extents follow the same axis order without the direction sign.
export const viewportAxes = [
  { label: 'X', axis: 0, sign: 1 },
  { label: 'Y', axis: 2, sign: -1 },
  { label: 'Z', axis: 1, sign: 1 }
] as const;

export function resizedAxes(value: Vector3, axis: number, next: number, linked: boolean): Vector3 {
  const ratio = value[axis] ? next / value[axis] : 1;
  return value.map((v, index) => index === axis ? next : linked ? v * ratio : v) as Vector3;
}

export function ObjectTransformInspector({ object, locked, edit, motionFields, children }: {
  object: SpatialObject; locked: boolean; edit: CameraWorkspaceEdits['editSelectedTransform'];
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
        return <TransformVector key={key} title={title} value={value} unit={unit} extent={extent}
          locked={locked} change={next => edit({ objectId: id, [key]: next })}/>;
      })}
    </section>}
  </aside>;
}

export function TransformVector({ title, value, unit, extent, locked, change }: {
  title: string; value: Vector3; unit?: string; extent: boolean; locked: boolean;
  change(value: Vector3): void;
}) {
  const { t } = useLanguage();
  const [linked, setLinked] = useState(false);
  const [draft, setDraft] = useState<{ axis: number; values: Vector3 }>();
  function preview(axis: number, n?: number) {
    const values = n === undefined ? undefined : resizedAxes(value, axis, n, linked);
    setDraft(linked && values ? { axis, values } : undefined);
  }
  return <div className="camera-field" role="group" aria-label={title}>
    {extent ? <div className="camera-field-heading">
      <h4>{title}</h4>
      <ViewportTooltip label={t(linked ? 'viewport.axisScale' : 'viewport.equalScale')}>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={t('viewport.equalScale')}
          disabled={locked} aria-pressed={linked} onClick={() => setLinked(!linked)}>
          {linked ? <Link2 className="size-3.5"/> : <Unlink2 className="size-3.5"/>}
        </Button>
      </ViewportTooltip>
    </div> : <h4>{title}</h4>}
    <div className="camera-vector">
      {viewportAxes.map(({ label, axis, sign }) => {
        const direction = extent ? 1 : sign;
        return <NumberField key={axis} label={title + ' ' + label} axis={label} prefix={label} unit={unit}
          preview={extent ? n => preview(axis, n) : undefined}
          value={(draft && draft.axis !== axis ? draft.values[axis] : value[axis]) * direction} min={extent ? Number.MIN_VALUE : -10000}
          max={extent && linked ? 10000 * value[axis] / Math.max(...value) : 10000} precision={4} compact disabled={locked} change={nextValue => {
            const next = resizedAxes(value, axis, nextValue * direction, extent && linked);
            change(next);
          }}/>;
      })}
    </div>
  </div>;
}
