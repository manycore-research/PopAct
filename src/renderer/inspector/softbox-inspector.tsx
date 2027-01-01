import { ObjectPreview } from '../preview/object-preview';
import { lightOwner } from '../../shared/light-key-timing';
import { lightIntervals, recordStandaloneLightKey } from '../../shared/light-timeline-edit';
import { editLightMotion, lightMotionMarkers, sampleLightMotion, intervalMotion } from '../../shared/light-motion-keys';
import { colorHex, lightValues, linearColor, setLightKey, type LightChannel } from '../../shared/light-animation';
import { lightSource, studioLightTypes } from '../../shared/studio-light';
import type { TargetLookup } from '../../shared/camera-targets';
import type { Vector3 } from '../../shared/project';
import { lightWorldPosition, appendSoftboxPath, changeSoftboxFollow, setSoftboxKey, softboxAuthoredPosition, softboxPosition,
  softboxTarget, type Softbox, type SoftboxPath } from '../../shared/softbox-motion';
import { NumberField } from './camera-inspector-fields';
import { InspectorKeyActions, InspectorKeyedField, MotionPathHeading } from './inspector-motion-controls';
import { InspectorSelectField } from './inspector-select-field';
import { LightColorPicker } from './light-color-picker';
import { useLanguage } from '../i18n/language';

const lightNames = { area: 'light.rectangularEmitter', point: 'light.point', sun: 'light.sun', spot: 'light.spot', disk: 'light.disk', ies: 'light.ies', mesh: 'light.mesh' } as const;

export function SoftboxInspector({ box, time, targets, objects, lights, locked, save, seek, intervalStart }: {
  intervalStart?: number | null; box: Softbox; time: number; targets: TargetLookup; objects: { objectId?: string; name: string }[];
  lights?: readonly Softbox[]; locked: boolean; save(box: Softbox): void; seek(time: number, channel?: LightChannel, intervalStart?: number | null): void;
}) {
  const { t } = useLanguage();
  const positionLabel = t('camera.position');
  const rotationLabel = t('light.rotationOffset');
  const colorLabel = t('light.color');
  const source = lightSource(box);
  const at = Math.round(time);
  const owner = intervalStart === null ? null : lightOwner(box, { time: at, clipStartMs: intervalStart });
  const values = lightValues({ ...box, animationMuted: false }, at, owner);
  function keyAction(channel: LightChannel, label: string) {
    const track = box.animation?.[channel] ?? [];
    const times = [...new Set(track.map(k => k.time))];
    const keyed = box.animation?.[channel]?.some(key => key.time === at && lightOwner(box, key) === (owner ?? undefined));
    return <InspectorKeyActions label={label} times={times} time={at} locked={locked} seek={ms => {
      const candidates = track.filter(key => key.time === ms);
      const key = candidates.find(key => lightOwner(box, key) === (intervalStart ?? undefined)) ?? candidates[0];
      if (key) seek(ms, channel, lightOwner(box, key) ?? null);
    }}
      toggleDisabled={!keyed && track.length >= 2048}
      toggle={() => save(setLightKey(box, channel, at, keyed ? undefined : values[channel], owner))}/>;
  }
  function change<K extends LightChannel>(channel: K, value: typeof values[K], patch: Partial<Softbox>) {
    if (box.animation?.[channel]?.length) save(setLightKey(box, channel, at, value, owner));
    else save({ ...box, ...patch });
  }
  const keys = box.positionKeys ?? [];
  const pathStart = Math.max(at, keys.at(-1)?.time ?? 0);
  function pathExceedsKeyLimit(path: SoftboxPath) {
    const newKeyCount = (path === 'straight' ? 1 : 8) + Number(keys.at(-1)?.time !== pathStart);
    return keys.length + newKeyCount > 2048;
  }
  const markers = lightMotionMarkers(box);
  const motionOwner = lightOwner(box, { time, clipStartMs: intervalStart ?? undefined });
  const interval = lightIntervals(box).find(span => span.startMs === motionOwner);
  const motionTime = interval ? time : at;
  const current = markers.find(point => point.time === motionTime && (!interval || point.start === interval.startMs));
  const keyed = !!current;
  const local = current?.position ?? (interval && sampleLightMotion(intervalMotion(interval.first, interval.last),
    (motionTime - interval.startMs) / interval.durationMs, interval.first.position));
  const position = local ? lightWorldPosition(box, motionTime, local, targets) : softboxPosition({ ...box, animationMuted: false }, at, targets);
  function writePosition(value?: Vector3) {
    if (interval) return editLightMotion(box, interval.startMs, motionTime, value ? motionTime : undefined, value);
    return !current && value ? recordStandaloneLightKey(box, at, value) : setSoftboxKey(box, at, value);
  }
  const target = softboxTarget(box, at, targets);
  const targetOptions = objects.flatMap(({ objectId, name }) => objectId ? [{ value: objectId, label: name }] : []);
  const boundModels = new Set(lights?.filter(light => light.objectId !== box.objectId && light.type === 'mesh').map(light => light.meshBinding?.objectId));
  const meshOptions = targetOptions.filter(option => !boundModels.has(option.value));
  function vector(label: string, value: Vector3, change: (point: Vector3) => void, localAxes = false) {
    const axes: (0 | 1 | 2)[] = localAxes ? [0, 1, 2] : [0, 2, 1];
    return <div className="camera-vector">
      {axes.map((axis, i) => {
        const sign = !localAxes && i === 1 ? -1 : 1;
        return <NumberField key={axis} label={label + ' ' + 'XYZ'[i]} axis={'XYZ'[i]} prefix={'XYZ'[i]} precision={3}
          disabled={locked} value={value[axis] * sign} change={n => {
            const next: Vector3 = [...value];
            next[axis] = n * sign;
            change(next);
          }}/>;
      })}
    </div>;
  }
  function scalar(label: string, value: number, change: (n: number) => void, min?: number, max?: number, unit?: string, channel?: LightChannel) {
    const field = <NumberField label={label} value={value} precision={3} min={min} max={max} unit={unit}
      className={channel === 'intensity' ? 'light-intensity-value' : undefined}
      disabled={locked} change={change}/>;
    if (channel) return <InspectorKeyedField label={label} keyActions={keyAction(channel, label)}>{field}</InspectorKeyedField>;
    return <div className="camera-field"><span>{label}</span>
      {field}
    </div>;
  }
  return <aside className="camera-inspector" aria-label={t('light.settings')}><header>{box.name}</header>
    {box.objectId && <ObjectPreview id={box.objectId} name={box.name} kind="light" />}
    {source.type !== 'mesh' && <><section className="camera-property-group">
      <MotionPathHeading canAdd={!pathExceedsKeyLimit('straight')} locked={locked} pathDisabled={pathExceedsKeyLimit}
        addPath={path => {
          save(appendSoftboxPath(box, path, at, targets));
          seek(pathStart);
        }}/>
      <InspectorKeyedField label={positionLabel}
        keyActions={<InspectorKeyActions label={positionLabel} times={[...new Set(markers.map(key => key.time))]} time={motionTime}
            locked={locked} toggleDisabled={!keyed && (interval ? interval.last.motionKeys?.length ?? 2 : keys.length) >= 2048} seek={ms => {
              const matches = markers.filter(key => key.time === ms);
              seek(ms, undefined, (matches.find(key => key.start === intervalStart) ?? matches[0])?.start);
            }}
            toggle={() => save(writePosition(keyed ? undefined : softboxAuthoredPosition(box, motionTime, position, targets)))}/>}>
        {vector(positionLabel, position, next => {
          const authored = softboxAuthoredPosition(box, motionTime, next, targets);
          save(keys.length ? writePosition(authored) : { ...box, position: authored });
        })}
      </InspectorKeyedField>
      <InspectorSelectField label={t('camera.followTarget')} value={box.follow?.id ?? ''} disabled={locked}
        options={[{ value: '', label: t('common.none') }, ...targetOptions]}
        onChange={id => save(changeSoftboxFollow(box, id, at, targets))} />
    </section>
    <section className="camera-property-group">
      <h4>{t('light.orientation')}</h4>
      <InspectorSelectField label={t('camera.lookAtTarget')} value={box.lookAt ?? ''} disabled={locked}
        options={[{ value: '', label: t('lens.worldPoint') }, ...targetOptions]}
        onChange={id => {
          const lookAt = id || undefined;
          const keepFixedPoint = lookAt || target.every((n, i) => n === box.position[i]);
          save({ ...box, lookAt, target: keepFixedPoint ? box.target : target });
        }} />
      {!box.lookAt && <div className="camera-field">
        <span>{t('lens.worldPoint')}</span>
        {vector(t('lens.worldPoint'), target, next => save({ ...box, target: next }))}
      </div>}
      <InspectorKeyedField label={rotationLabel} keyActions={keyAction('rotation', rotationLabel)}>
        {vector(rotationLabel, values.rotation, rotation => change('rotation', rotation, { rotation }), true)}
      </InspectorKeyedField>
    </section></>}
    <section className="camera-property-group">
      <h4>{t('light.source')}</h4>
      <InspectorSelectField label={t('light.type')} value={source.type} disabled={locked}
        options={studioLightTypes.map(type => ({ value: type, label: t(lightNames[type]), disabled: type === 'mesh' && !meshOptions.length }))}
        onChange={type => {
          if (type === 'mesh') {
            const objectId = meshOptions.find(option => option.value === box.meshBinding?.objectId)?.value ?? meshOptions[0]?.value;
            if (objectId) save({ ...box, type, meshBinding: { objectId, subMeshIndex: box.meshBinding?.subMeshIndex ?? 0 } });
          } else save({ ...box, type });
        }} />
      {source.type === 'mesh' && box.meshBinding && <>
        <InspectorSelectField label={t('light.boundModel')} value={box.meshBinding.objectId} disabled={locked}
          options={meshOptions} onChange={objectId => save({ ...box, meshBinding: { objectId, subMeshIndex: 0 } })}/>
        {scalar(t('light.subMeshIndex'), box.meshBinding.subMeshIndex, n => {
          if (Number.isInteger(n)) save({ ...box, meshBinding: { objectId: box.meshBinding!.objectId, subMeshIndex: n } });
        }, 0, 2147483647)}
      </>}
      {(source.type === 'ies' || source.type === 'mesh') && <p>{t('light.cloudPreview')}</p>}
      <InspectorKeyedField label={colorLabel} keyActions={keyAction('color', colorLabel)}>
        <LightColorPicker label={colorLabel} color={colorHex(values.color)} disabled={locked}
          onChange={color => change('color', linearColor(color), { color })} />
      </InspectorKeyedField>
      {scalar(t('light.intensity'), values.intensity, intensity => change('intensity', intensity, { intensity }), 0, 100, undefined, 'intensity')}
      {scalar(t('light.exposure'), values.exposure, exposure => change('exposure', exposure, { exposure }), -20, 20, 'EV', 'exposure')}
      {source.type === 'area' && <>
        {scalar(t('light.width'), values.width, width => change('width', width, { size: [width, box.size[1]] }), 0.001, 10000, 'm', 'width')}
        {scalar(t('light.height'), values.height, height => change('height', height, { size: [box.size[0], height] }), 0.001, 10000, 'm', 'height')}
        {scalar(t('light.roll'), box.roll ?? 0, roll => save({ ...box, roll }), undefined, undefined, '°')}
      </>}
      {source.type === 'disk' && scalar(t('light.radius'), values.radius, diskRadius =>
        change('radius', diskRadius, { diskRadius }), 0.001, 10000, 'm', 'radius')}
      {source.type === 'point' && scalar(t('light.radius'), source.radius, radius => save({ ...box, radius }), 0, 10000, 'm')}
      {source.type === 'sun' && scalar(t('light.angularDiameter'), source.angle, sunAngle => save({ ...box, sunAngle }), 0, 179, '°')}
      {source.type === 'spot' && <>
        {scalar(t('light.coneAngle'), source.angle, spotAngle => save({ ...box, spotAngle }), 0.1, 179.9, '°')}
        {scalar(t('light.edgeSoftness'), source.blend, spotBlend => save({ ...box, spotBlend }), 0, 1)}
      </>}
      {source.type !== 'sun' && source.type !== 'mesh' && scalar(t('light.range'), box.range, range => save({ ...box, range }), 0.001, 10000, 'm')}
    </section>
  </aside>;
}
