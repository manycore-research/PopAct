import { ChevronLeft, ChevronRight, Diamond, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/select';
import type { Message } from '../i18n/locale';
import { InspectorDisabledHint } from './inspector-disabled-hint';
import { useLanguage } from '../i18n/language';

export const motionPathLabels = { straight: 'camera.straight', 's-curve': 'camera.sCurve', semicircle: 'camera.semicircle' } as const;
type Path = keyof typeof motionPathLabels;

export function MotionPathHeading({ canAdd, locked, addPath, pathDisabled, disabledReason }: {
  canAdd: boolean;
  locked: boolean;
  addPath(path: Path): void;
  pathDisabled?(path: Path): boolean;
  disabledReason?: Message;
}) {
  const { t } = useLanguage();
  const label = t('camera.addMotionPath');
  const control = canAdd && <Select<Path> label={label} value={null} disabled={locked} onChange={addPath}
    items={(Object.keys(motionPathLabels) as Path[]).map(path => ({
      value: path, label: t(motionPathLabels[path]), disabled: pathDisabled?.(path)
    }))}
    trigger={<Button size="xs" variant="secondary"><Plus aria-hidden="true" />{label}</Button>} />;
  return <div className="camera-field-heading">
    <h4>{t('timeline.motionPath')}</h4>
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

export function InspectorKeyActions({ label, times, time, keyed, locked, toggleDisabled, toggle, seek }: {
  label: string;
  times: number[];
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
    <div className="camera-key-actions" role="group" aria-label={label}>
      <Button variant="ghost" size="icon-xs" className="w-5"
        title={t('timeline.previousKeyframe')}
        aria-label={t('timeline.previousKeyframe')}
        disabled={locked || !Number.isFinite(previous)}
        onClick={() => seek(previous)}
      >
        <ChevronLeft />
      </Button>
      <Button variant="ghost" size="icon-xs" className="w-5"
        title={t(current ? 'timeline.removeKeyframe' : 'camera.recordKeyframe')}
        aria-label={t(current ? 'timeline.removeKeyframe' : 'camera.recordKeyframe')}
        aria-pressed={current}
        disabled={locked || toggleDisabled}
        onClick={toggle}
      >
        <Diamond />
      </Button>
      <Button variant="ghost" size="icon-xs" className="w-5"
        title={t('timeline.nextKeyframe')}
        aria-label={t('timeline.nextKeyframe')}
        disabled={locked || !Number.isFinite(next)}
        onClick={() => seek(next)}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}
