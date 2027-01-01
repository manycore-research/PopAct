import { ChevronLeft, ChevronRight, Diamond, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/select';
import type { Message } from '../i18n/locale';
import { InspectorDisabledHint } from './inspector-disabled-hint';
import { useLanguage } from '../i18n/language';

export const motionPathLabels = { straight: 'camera.straight', 's-curve': 'camera.sCurve', semicircle: 'camera.semicircle' } as const;
type Path = keyof typeof motionPathLabels;

type MotionActions = {
  canAdd: boolean;
  locked: boolean;
  addPath(path: Path): void;
  drawPath?(): void;
  pathDisabled?(path: Path): boolean;
  disabledReason?: Message;
};

export function pathOptions(t: ReturnType<typeof useLanguage>['t'], { drawPath, pathDisabled, canAdd, locked, addPath }: MotionActions) {
  const items = (Object.keys(motionPathLabels) as Path[])
    .filter(path => !drawPath || path !== 'semicircle')
    .map(path => ({ value: path, label: t(motionPathLabels[path]), disabled: pathDisabled?.(path) }));
  const choices: { value: Path | 'draw'; label: string; disabled?: boolean }[] = items;
  if (drawPath) choices.push({ value: 'draw', label: t('prop.drawPath') });
  return choices.map(item => ({ ...item, disabled: locked || !canAdd || !!item.disabled,
    run: () => item.value === 'draw' ? drawPath?.() : addPath(item.value) }));
}

export function MotionPathMenu({ actions, timeline, iconOnly }: { actions: MotionActions; timeline?: boolean; iconOnly?: boolean }) {
  const { t } = useLanguage();
  const label = t(timeline || actions.drawPath ? 'prop.addAnimation' : 'camera.addMotionPath');
  const items = pathOptions(t, actions);
  return <Select label={label} compactPopup={timeline} side={timeline ? 'top' : 'bottom'} value={null} disabled={actions.locked || !actions.canAdd}
    onChange={value => items.find(item => item.value === value)?.run()} items={items} showTooltip={iconOnly}
    trigger={timeline ? <button type="button" className="timeline-empty"><Plus/>{label}</button> :
      iconOnly ? <Button size="icon-xs" variant="ghost"><Plus className="size-4" aria-hidden="true"/></Button> :
      <Button size="xs" variant="secondary"><Plus aria-hidden="true" />{label}</Button>}/>;
}

export function MotionPathHeading({ iconOnly, ...actions }: MotionActions & { iconOnly?: boolean }) {
  const { t } = useLanguage();
  const { canAdd, locked, disabledReason, drawPath } = actions;
  const control = canAdd && <MotionPathMenu actions={actions} iconOnly={iconOnly}/>;
  return <div className="camera-field-heading">
    <h4>{t(drawPath ? 'prop.objectAnimation' : 'timeline.motionPath')}</h4>
    {control && locked && disabledReason
      ? <InspectorDisabledHint disabled reason={disabledReason}><div>{control}</div></InspectorDisabledHint>
      : control}
  </div>;
}

export function InspectorKeyedField({ label, headingAction, keyActions, children }: {
  label: string;
  headingAction?: ReactNode;
  keyActions: ReactNode;
  children: ReactNode;
}) {
  return <div className="camera-field">
    <div className="camera-field-heading">{label}{headingAction}</div>
    <div className="camera-field-controls">
      {children}
      {keyActions}
    </div>
  </div>;
}

export function InspectorKeyActions({ label, times, time, keyed, locked, toggleDisabled, toggle, seek, compact, toggleOnly }: {
  label: string;
  times: number[];
  toggleOnly?: boolean;
  compact?: boolean;
  time: number;
  keyed?: boolean;
  locked: boolean;
  toggleDisabled: boolean;
  toggle(): void;
  seek(time: number): void;
}) {
  const { t } = useLanguage();
  const current = keyed ?? times.some((v) => Math.abs(v - time) < 1e-6);
  const previous = Math.max(...times.filter((v) => v < time - 1e-6));
  const next = Math.min(...times.filter((v) => v > time + 1e-6));
  return (
    <div className="camera-key-actions" role="group" aria-label={label} data-animated={!!times.length || undefined}>
      {!toggleOnly && (!compact || !!times.length) && <Button variant="ghost" size="icon-xs" className="w-5"
        title={t('timeline.previousKeyframe')}
        aria-label={t('timeline.previousKeyframe')}
        disabled={locked || !Number.isFinite(previous)}
        onClick={() => seek(previous)}
      >
        <ChevronLeft />
      </Button>}
      <Button variant="ghost" size="icon-xs" className="w-5"
        title={t(current ? 'timeline.removeKeyframe' : 'camera.recordKeyframe')}
        aria-label={t(current ? 'timeline.removeKeyframe' : 'camera.recordKeyframe')}
        aria-pressed={current}
        disabled={locked || toggleDisabled}
        onClick={toggle}
      >
        <Diamond />
      </Button>
      {!toggleOnly && (!compact || !!times.length) && <Button variant="ghost" size="icon-xs" className="w-5"
        title={t('timeline.nextKeyframe')}
        aria-label={t('timeline.nextKeyframe')}
        disabled={locked || !Number.isFinite(next)}
        onClick={() => seek(next)}
      >
        <ChevronRight />
      </Button>}
    </div>
  );
}
