import { focusDistanceAt, focusPointAt, pointDepth, type DepthOfField } from '../../shared/camera-focus';
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { eye, inspectorAngles, withInspectorAngles } from '../../shared/camera-geometry';
import { aspectView } from '../../shared/shot-aspect';
import type { CameraBindings, Shot } from '../../shared/cinematography';
import type { InspectorParameter } from '../../shared/inspector-keys';
import type { CameraView, Vector3 } from '../../shared/project';
import { InspectorSelectField } from './inspector-select-field';
import { useLanguage } from '../i18n/language';
import { NumberField, Slider } from './camera-inspector-fields';
import { InspectorKeyActions, InspectorKeyedField, MotionPathHeading } from './inspector-motion-controls';
import { InspectorDisabledHint } from './inspector-disabled-hint';
import { Switch } from '../components/ui/switch';
import type { Message } from '../i18n/locale';

function inspectorScroller(node: HTMLElement | null) {
  return node?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')
    ?? node?.closest<HTMLElement>('.camera-inspector') ?? null;
}

type Path = NonNullable<Shot['path']>;
type Props = {
  view: CameraView;
  depthOfField?: DepthOfField;
  fraction: number;
  selectedKey: boolean;
  changeLens(value: DepthOfField): void;
  changeShotOptics(value: Pick<Shot, 'focusPull' | 'openingAperture'>): void;
  aspect: number;
  shot?: Shot;
  time: number;
  locked: boolean;
  bindings: CameraBindings;
  followPosition?: Vector3;
  objects: { objectId?: string; name: string }[];
  changeBindings(next: CameraBindings): void;
  change(view: CameraView, parameter: InspectorParameter, positionAxis?: 0 | 1 | 2): void;
  preview(view?: CameraView): void;
  keyTimes(parameter: InspectorParameter): number[];
  toggle(parameter: InspectorParameter): void;
  seek(time: number, parameter: InspectorParameter): void;
  addPath(path: Path): void;
  canAddPath: boolean;
};
const axisNames = ['X', 'Y', 'Z'];

function DepthOfFieldControls({ view, depthOfField, shot, fraction, locked, changeLens, changeShotOptics }:
  Pick<Props, 'view' | 'depthOfField' | 'shot' | 'fraction' | 'locked' | 'changeLens' | 'changeShotOptics'>) {
  const { t } = useLanguage();
  const lens = depthOfField ?? { enabled: false, aperture: 2.8, focusDistance: Math.min(1e6, Math.max(.001, view.distance)) };
  const pull = shot?.focusPull;
  const duration = (shot?.durationMs ?? 0) / 1000;
  const opening = shot?.openingAperture;
  const apertureLabel = t(opening === undefined ? 'lens.aperture' : 'lens.endingAperture');
  const distance = focusDistanceAt(view, lens, pull, fraction);
  const disabled = locked || !lens.enabled;
  const depthReason: Message | undefined = lens.enabled ? undefined : 'inspector.enableDepthOfField';
  const distanceReason = depthReason ?? (pull ? 'inspector.focusPullControlsDistance' : undefined);
  const pullReason = depthReason ?? (!pull ? 'inspector.enableFocusPull' : undefined);
  const point = lens.focusPoint ?? focusPointAt(view, distance);
  const pullValues = pull ?? { from: point, to: point, start: 0, end: 1 };
  return <>
    <InspectorDisabledHint disabled={locked}><label className="camera-field-heading">
      <span>{t('lens.depthOfField')}</span>
      <Switch checked={lens.enabled} disabled={locked}
        onCheckedChange={enabled => changeLens({ ...lens, enabled })} />
    </label></InspectorDisabledHint>
    {opening !== undefined && <div className="camera-field"><span>{t('lens.openingAperture')}</span>
      <NumberField label={t('lens.openingAperture')} prefix="f/" value={opening} min={.7} max={64} precision={2}
        disabled={disabled} disabledReason={depthReason} change={openingAperture => changeShotOptics({ openingAperture })}/>
    </div>}
    <div className="camera-field"><span>{apertureLabel}</span>
      <NumberField label={apertureLabel} prefix="f/" value={lens.aperture} min={.7} max={64} precision={2}
        disabled={disabled} disabledReason={depthReason} change={aperture => changeLens({ ...lens, aperture })}/>
    </div>
    <div className="camera-field"><span>{t('lens.focusDistance')}</span>
      <NumberField label={t('lens.focusDistance')} unit="m" value={distance} min={.001} max={1e6} precision={3}
        disabled={disabled || !!pull} disabledReason={distanceReason} change={focusDistance => changeLens({ ...lens, focusDistance,
          focusPoint: lens.focusPoint && focusPointAt(view, focusDistance) })}/>
    </div>
    <InspectorDisabledHint disabled={disabled || !!pull} reason={distanceReason}><label className="camera-field-heading">
      <span>{t('lens.lockWorldFocus')}</span>
      <Switch checked={!!lens.focusPoint} disabled={disabled || !!pull}
        onCheckedChange={checked => changeLens({ ...lens, focusDistance: Math.min(1e6, distance),
          focusPoint: checked ? focusPointAt(view, distance) : undefined })} />
    </label></InspectorDisabledHint>
    {shot && <InspectorDisabledHint disabled={disabled} reason={depthReason}><label className="camera-field-heading">
      <span>{t('lens.focusPull')}</span>
      <Switch checked={!!pull} disabled={disabled}
        onCheckedChange={checked => changeShotOptics({ focusPull: checked ? pullValues : undefined })} />
    </label></InspectorDisabledHint>}
    {shot && (['start', 'end'] as const).map(timeKey => {
      const start = timeKey === 'start';
      const pointKey = start ? 'from' : 'to';
      const timeLabel = t(start ? 'lens.pullStart' : 'lens.pullEnd');
      const pointLabel = t(start ? 'lens.startFocusDistance' : 'lens.endFocusDistance');
      return <div key={timeKey}>
        <div className="camera-field"><span>{timeLabel}</span>
          <NumberField label={timeLabel} unit="s" value={duration * pullValues[timeKey]} precision={3} disabled={disabled || !pull} disabledReason={pullReason}
            min={0} max={duration} change={seconds => {
              const at = seconds / duration;
              if (pull && (start ? at < pull.end : at > pull.start)) changeShotOptics({ focusPull: { ...pull, [timeKey]: at } });
            }}/>
        </div>
        <div className="camera-field"><span>{pointLabel}</span>
          <NumberField label={pointLabel} unit="m" value={pointDepth(view, pullValues[pointKey])} precision={3} min={.001}
            disabled={disabled || !pull} disabledReason={pullReason}
            change={value => pull && changeShotOptics({ focusPull: { ...pull, [pointKey]: focusPointAt(view, value) } })}/>
        </div>
      </div>;
    })}
  </>;
}

export function CameraInspector(props: Props) {
  const { t } = useLanguage();
  const { view, locked, bindings, shot } = props;
  const poseSection = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!props.selectedKey) {
      const panel = inspectorScroller(poseSection.current);
      if (panel) panel.scrollTop = 0;
    }
  }, [shot?.id, props.selectedKey]);
  useLayoutEffect(() => {
    const section = poseSection.current;
    const panel = inspectorScroller(section);
    if (props.selectedKey && panel && section) {
      const heading = panel.querySelector('header')?.offsetHeight ?? 0;
      panel.scrollTop += section.getBoundingClientRect().top - panel.getBoundingClientRect().top - heading;
    }
  }, [props.selectedKey, props.time, shot?.id]);
  const pos = eye(view);
  const angles = inspectorAngles(view);
  const angleLocked = locked || !!bindings.lookAt || bindings.gaze?.mode === 'world';
  const positionLocked = locked || !!bindings.follow;
  const horizontal = aspectView(view, props.aspect, 1).fov;
  function translate(index: number, value: number) {
    const target: Vector3 = [...view.target];
    target[index] += value - pos[index];
    return { ...view, target };
  }
  function sliderEdit(p: InspectorParameter, pose: (n: number) => CameraView) {
    return {
      change: (n: number) => props.change(pose(n), p),
      preview: (n?: number) => props.preview(n === undefined ? undefined : pose(n))
    };
  }
  function row(
    p: InspectorParameter,
    label: string,
    content: ReactNode,
    disabled = locked,
    action?: ReactNode
  ) {
    return (
      <InspectorKeyedField key={label + props.time + disabled} label={label} headingAction={action}
        keyActions={<InspectorKeyActions label={label} times={props.keyTimes(p)} time={props.time} locked={locked}
          toggleDisabled={disabled} toggle={() => props.toggle(p)} seek={time => props.seek(time, p)}/>}>
        {content}
      </InspectorKeyedField>
    );
  }
  const targetOptions = useMemo(() => props.objects.flatMap(({ objectId, name }) =>
    objectId ? [{ value: objectId, label: name }] : []), [props.objects]);
  const followControl = <InspectorSelectField label={t('camera.followTarget')} layout="stacked"
    disabled={locked} value={bindings.follow?.id ?? ''}
    options={[{ value: '', label: t('common.none') }, ...targetOptions]}
    onChange={id => props.changeBindings({ follow: id ? { id, origin: [0, 0, 0] } : undefined })} />;
  const gazeOptions = [
    { value: 'free', label: t('common.none') }, { value: 'world', label: t('lens.worldPoint') }
  ];
  if (bindings.gaze?.mode === 'legacy') gazeOptions.push({ value: 'legacy', label: t('lens.legacyShot') });
  for (const option of targetOptions) gazeOptions.push({ ...option, value: 'id:' + option.value });
  const axes = [0, 2, 1] as const;
  function positionRow(label: string, reference: Vector3, disabled: boolean, disabledReason: Message) {
    return row(
      'position',
      label,
      <div className="camera-vector">
        {axes.map((index, i) => {
          const direction = i === 1 ? -1 : 1;
          return (
            <NumberField
              key={index}
              label={label + ' ' + axisNames[i]}
              axis={axisNames[i]} prefix={axisNames[i]}
              value={(pos[index] - reference[index]) * direction}
              precision={2}
              disabled={disabled}
              disabledReason={disabledReason}
              preview={n => props.preview(n === undefined ? undefined : translate(index, reference[index] + n * direction))}
              change={(n) =>
                props.change(translate(index, reference[index] + n * direction), 'position', index)
              }
            />
          );
        })}
      </div>,
      disabled
    );
  }
  const gaze = bindings.gaze;
  const gazePoint = gaze && 'point' in gaze ? gaze : undefined;
  const nearMax = Math.min(10000, (view.far ?? 1000) * 1000 - 1);
  const trajectoryHeading = <MotionPathHeading canAdd={props.canAddPath} locked={locked} addPath={props.addPath}/>;
  const gazeControls = <>
    <InspectorSelectField label={t('camera.lookAtTarget')} layout="stacked" disabled={locked}
      value={bindings.lookAt ? 'id:' + bindings.lookAt : bindings.gaze?.mode ?? 'free'} options={gazeOptions}
      onChange={value => props.changeBindings({
        lookAt: value.startsWith('id:') ? value.slice(3) : undefined, lookAtPart: undefined,
        gaze: value === 'world' ? { mode: 'world', point: view.target } : { mode: 'free' }
      })} />
    {gazePoint && <div className="camera-field">
      <span>{t(gazePoint.mode === 'world' ? 'lens.worldPoint' : 'lens.localPoint')}</span>
      <div className="camera-vector">
        {axes.map((axis, i) => {
          const sign = axis === 2 ? -1 : 1;
          return <NumberField key={axis} label={t('camera.lookAtTarget') + ' ' + axisNames[i]} axis={axisNames[i]} prefix={axisNames[i]}
            unit="m" value={gazePoint.point[axis] * sign} precision={3} disabled={locked}
            change={n => {
              const point: Vector3 = [...gazePoint.point];
              point[axis] = sign * n;
              props.changeBindings({ gaze: { ...gazePoint, point } });
            }}/>;
        })}
      </div>
    </div>}
  </>;
  const fieldOfView = row(
    'fov',
    t('camera.fieldOfView'),
    <Slider
      label={t('camera.fieldOfView')}
      value={horizontal}
      min={1}
      max={179}
      unit="°"
      disabled={locked}
      marks={{ 1: t('camera.telephotoPreset'), 60: t('camera.portrait'), 100: t('camera.standard'), 179: t('camera.wideAngle') }}
      {...sliderEdit('fov', (n) => aspectView({ ...view, fov: n }, 1, props.aspect))}
    />
  );
  return <>
    <section ref={poseSection} className="camera-property-group">
      {trajectoryHeading}
      {positionRow(t('camera.position'), [0, 0, 0], positionLocked, 'inspector.followControlsPosition')}
      {followControl}
      {bindings.follow && positionRow(t('camera.followOffset'), props.followPosition ?? [0, 0, 0],
        locked || !props.followPosition, 'inspector.followTargetUnavailable')}
    </section>
    <section className="camera-property-group">
      <h4>{t('timeline.framing')}</h4>
      {row(
        'angle',
        t('camera.angle'),
        <div className="camera-vector">
          {angles.map((v, i) => (
            <NumberField
              key={i}
              label={t('camera.axisRotation', { axis: axisNames[i] })}
              axis={axisNames[i]} prefix={axisNames[i]}
              unit="°"
              value={v}
              precision={1}
              disabled={angleLocked}
              disabledReason="inspector.gazeControlsRotation"
              preview={n => {
                const next: Vector3 = [...angles];
                if (n !== undefined) next[i] = n;
                props.preview(n === undefined ? undefined : withInspectorAngles(view, next));
              }}
              change={(n) => {
                const next: Vector3 = [...angles];
                next[i] = n;
                props.change(withInspectorAngles(view, next), 'angle');
              }}
            />
          ))}
        </div>,
        angleLocked
      )}
      {gazeControls}
      {fieldOfView}
      {row(
        'pitch',
        t('camera.pitch'),
        <Slider
          label={t('camera.pitch')}
          value={-view.pitch}
          min={-89}
          max={89}
          unit="°"
          disabled={angleLocked}
          disabledReason="inspector.gazeControlsRotation"
          {...sliderEdit('pitch', (n) => {
            const next = { ...view, pitch: -n };
            const moved = eye(next);
            return { ...next, target: view.target.map((v, i) => v + pos[i] - moved[i]) as Vector3 };
          })}
        />,
        angleLocked
      )}
      {row(
        'height',
        t('camera.height'),
        <Slider
          label={t('camera.height')}
          value={pos[1] * 1000}
          min={-10000}
          max={10000}
          unit="mm"
          disabled={positionLocked}
          disabledReason="inspector.followControlsPosition"
          {...sliderEdit('height', (n) => translate(1, n / 1000))}
        />,
        positionLocked
      )}
      {row(
        'clipping',
        t('camera.clipping'),
        <Slider
          label={t('camera.clipping')}
          value={(view.near ?? 0.01) * 1000}
          min={1}
          max={Math.max(1, nearMax)}
          unit="mm"
          disabled={locked || view.clippingEnabled === false || nearMax < 1}
          disabledReason={view.clippingEnabled === false ? 'inspector.enableClipping' : 'inspector.clippingRangeUnavailable'}
          {...sliderEdit('clipping', (n) => ({ ...view, near: n / 1000 }))}
        />,
        locked,
        <InspectorDisabledHint disabled={locked}><span className="inline-flex"><input
          type="checkbox"
          role="switch"
          aria-label={t('camera.clipping')}
          checked={view.clippingEnabled !== false}
          disabled={locked}
          onChange={(e) => props.change({ ...view, clippingEnabled: e.target.checked }, 'clipping')}
        /></span></InspectorDisabledHint>
      )}
    </section>
    <section className="camera-property-group"><DepthOfFieldControls {...props} /></section>
  </>;
}
