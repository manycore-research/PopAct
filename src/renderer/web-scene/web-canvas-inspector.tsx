import { editCanvasKey, writeCanvasObjectKey, sampleCanvasObject, sampleCanvasView, type CanvasObject, type CanvasTimeline } from '../../shared/web-canvas';
import type { WebObject, WebScene } from '../../shared/web-scene';
import { NumberField } from '../inspector/camera-inspector-fields';
import { InspectorKeyActions } from '../inspector/inspector-motion-controls';
import { useLanguage } from '../i18n/language';
import { WebProperties } from './web-inspector';
import type { CameraWorkspaceEdits } from '../camera/camera-workspace-edits';

type Props = {
  scene: WebScene; object?: WebObject; timeline?: CanvasTimeline; time: number; locked: boolean;
  save(timeline: CanvasTimeline): void; seek(time: number): void; change: CameraWorkspaceEdits['editBinding'];
};

export function WebCanvasInspector({ scene, object, timeline = {}, time, locked, save, seek, change }: Props) {
  const { t } = useLanguage();
  const at = Math.round(time);
  function fields(label: string, values: number[], update: (index: number, value: number) => void,
    unit?: string, min?: number, integer = false) {
    return <div className="camera-field"><h4>{label}</h4><div className="camera-vector">
      {values.map((value, index) => {
        const axis = values.length > 1 ? ['X', 'Y'][index] : undefined;
        return <NumberField key={index} label={[label, axis].filter(Boolean).join(' ')} axis={axis} prefix={axis}
          unit={unit} value={value} compact precision={integer ? 0 : 4} disabled={locked} min={min}
          change={next => update(index, integer ? Math.round(next) : next)}/>;
      })}
    </div></div>;
  }
  function keyActions(keys: { timeMs: number }[], toggle: (remove: boolean) => void) {
    const keyed = keys.some(k => k.timeMs === at);
    return <InspectorKeyActions label={t('camera.keyframes')} times={keys.map(k => k.timeMs)} time={at}
      keyed={keyed} locked={locked} toggleDisabled={!keyed && keys.length >= 2048} toggle={() => toggle(keyed)} seek={seek}/>;
  }
  if (!object) {
    const keys = timeline.camera ?? [];
    const view = sampleCanvasView(scene, keys, at);
    const write = (next?: typeof view) => save({ ...timeline, camera: editCanvasKey(keys, at, next && { ...next, timeMs: at }) });
    return <aside className="camera-inspector"><header>{t('web.canvasCamera')}</header>
      {fields(t('camera.position'), view.center, (i, v) => {
        const center: [number, number] = [...view.center];
        center[i] = v;
        write({ ...view, center });
      }, 'px')}
      {fields(t('shortcuts.zoom'), [view.zoom], (_, zoom) => write({ ...view, zoom }), '×', 0.0001)}
      {keyActions(keys, remove => write(remove ? undefined : view))}
    </aside>;
  }
  if (!object.canvas) return null;
  const { objectId } = object;
  const keys = timeline.objects?.find(track => track.id === objectId)?.keys ?? [];
  const pose = sampleCanvasObject(object.canvas, keys, at);
  function write(next?: CanvasObject) {
    save(writeCanvasObjectKey(timeline, objectId, at, next));
  }
  function patch(patch: Partial<CanvasObject>) {
    if (keys.length && !patch.size && patch.layer === undefined) write({ ...pose, ...patch });
    else change({ objectId, canvas: patch });
  }
  function pair(field: 'position' | 'scale' | 'size', index: number, value: number) {
    const next: [number, number] = [...pose[field]];
    next[index] = value;
    patch({ [field]: next });
  }
  return <aside className="camera-inspector"><header>{object.name}</header>
    <WebProperties object={object} locked={locked} change={change}/>
    {object.transform && <section className="camera-property-group">
      {fields(t('web.position'), pose.position, (i, v) => pair('position', i, v), 'px')}
      {fields(t('web.rotation'), [pose.rotation], (_, rotation) => patch({ rotation }), '°')}
      {fields(t('web.scale'), pose.scale, (i, v) => pair('scale', i, v), '×', 0.0001)}
      {keyActions(keys, remove => write(remove ? undefined : pose))}
      {fields(t('character.size'), pose.size, (i, v) => pair('size', i, v), 'px', 0.0001)}
      {fields(t('web.canvasLayer'), [pose.layer], (_, layer) => patch({ layer }), undefined, undefined, true)}
    </section>}
  </aside>;
}
