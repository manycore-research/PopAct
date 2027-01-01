import { startAxisScrub } from '../camera/axis-scrub';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Message } from '../i18n/locale';
import { InspectorDisabledHint } from './inspector-disabled-hint';
import { cn } from '../lib/utils';

// Reuse the field's blur commit so one continuous wheel gesture makes one edit.
export function bindNumberWheel(input: HTMLInputElement, step: number, precision: number, attempted?: (value?: number) => void) {
  const field = input.parentElement!;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let remainder = 0;
  function reset() {
    clearTimeout(idle);
    idle = undefined;
    remainder = 0;
  }
  function wheel(event: WheelEvent) {
    if (input.disabled || event.ctrlKey || event.metaKey || !event.deltaY ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    event.stopPropagation();
    const direction = -Math.sign(event.deltaY);
    // A trackpad sends many small deltas for a single scroll.
    if (idle === undefined || Math.sign(remainder) !== direction) remainder = 0;
    remainder += event.deltaMode === 0 ? -event.deltaY : direction * 40;
    const ticks = idle === undefined || Math.abs(remainder) >= 40 ? direction : 0;
    if (ticks) {
      remainder = 0;
      const current = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : Number(input.defaultValue);
      const next = Number((current + ticks * step * (event.shiftKey ? 0.1 : 1)).toFixed(precision));
      const bounded = Math.max(input.min ? Number(input.min) : -Infinity, Math.min(input.max ? Number(input.max) : Infinity, next));
      input.focus({ preventScroll: true });
      input.value = String(Number(bounded.toFixed(precision)));
      attempted?.(bounded === next ? undefined : next);
    }
    clearTimeout(idle);
    idle = setTimeout(() => { reset(); input.blur(); }, 180);
  }
  field.addEventListener('wheel', wheel, { passive: false });
  input.addEventListener('input', reset);
  input.addEventListener('blur', reset);
  return () => {
    reset();
    field.removeEventListener('wheel', wheel);
    input.removeEventListener('input', reset);
    input.removeEventListener('blur', reset);
  };
}

export function NumberField({
  label,
  value,
  min,
  max,
  precision,
  compact = false,
  mixed = false,
  axis,
  prefix,
  scrub,
  wheelStep,
  onLimit,
  unit,
  className,
  disabled,
  disabledReason,
  preview,
  change
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  precision: number;
  compact?: boolean;
  mixed?: boolean;
  axis?: string;
  prefix?: string;
  scrub?(value?: number): void;
  wheelStep?: number;
  onLimit?(bound: 'min' | 'max', value: number): void;
  unit?: string;
  className?: string;
  disabled: boolean;
  disabledReason?: Message;
  preview?(value?: number): void;
  change(value: number): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const attempted = useRef<number | undefined>(undefined);
  const cancel = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => cancel.current?.(), [value, disabled, label]);
  const rounded = value.toFixed(precision);
  const formatted = mixed ? '' : compact ? String(Number(rounded)) : rounded;
  useLayoutEffect(() => {
    attempted.current = undefined;
    if (wheelStep && !disabled && input.current)
      return bindNumberWheel(input.current, wheelStep, precision, n => { attempted.current = n; });
  }, [wheelStep, precision, formatted, disabled]);
  return (
    <InspectorDisabledHint disabled={disabled} reason={disabledReason} hint={prefix === axis ? undefined : axis}><label
      className={cn('camera-value', className)} data-axis={axis}>
      {prefix && (axis && !disabled && !mixed
        ? <span className="axis-scrub" onClick={e => e.preventDefault()} onPointerDown={e => {
          cancel.current?.();
          cancel.current = startAxisScrub(e, { value, min, max, precision, step: unit === '°' ? 1 : 0.01,
            preview: scrub ?? preview, change });
        }}>{prefix}</span>
        : <span>{prefix}</span>)}
      <input
        ref={input}
        type="number"
        key={formatted}
        aria-label={label}
        defaultValue={formatted}
        placeholder={mixed ? '—' : undefined}
        disabled={disabled}
        step={10 ** -precision}
        min={min}
        max={max}
        onChange={e => {
          attempted.current = undefined;
          const next = e.currentTarget.valueAsNumber;
          if (Number.isFinite(next) && !e.currentTarget.validity.rangeOverflow && !e.currentTarget.validity.rangeUnderflow) preview?.(next);
          else preview?.();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            attempted.current = undefined;
            e.currentTarget.value = formatted;
            e.currentTarget.blur();
          }
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const n = (onLimit && attempted.current) ?? e.currentTarget.valueAsNumber;
          attempted.current = undefined;
          e.currentTarget.value = formatted;
          preview?.();
          if (disabled || !Number.isFinite(n)) return;
          const bounded = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n));
          if (bounded !== n) {
            if (!onLimit) return;
            onLimit(n < bounded ? 'min' : 'max', bounded);
          }
          if (mixed || bounded !== Number(formatted)) change(bounded);
        }}
      />
      {unit && <span>{unit}</span>}
    </label></InspectorDisabledHint>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  unit,
  marks,
  timing,
  disabled,
  disabledReason,
  change,
  preview
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  timing?: { precision: number; limit: number; step: number };
  marks?: Record<number, string>;
  disabled: boolean;
  disabledReason?: Message;
  change(n: number): void;
  preview?(n?: number): void;
}) {
  const [draft, setDraft] = useState<number>();
  function commit() {
    if (draft === undefined) return;
    preview?.();
    if (!disabled && draft !== value) change(draft);
    setDraft(undefined);
  }
  return (
    <div className="camera-slider">
      <InspectorDisabledHint disabled={disabled} reason={disabledReason}><div>
        <input
          type="range"
          aria-label={label}
          value={draft ?? value}
          min={timing ? 0 : min}
          max={timing ? Math.min(max, Math.max(timing.limit, Math.ceil(value / timing.limit) * timing.limit)) : max}
          step={timing?.step ?? .1}
          disabled={disabled}
          onChange={(e) => {
            const n = Math.max(min, Math.min(max, e.target.valueAsNumber));
            setDraft(n);
            preview?.(n);
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerUp={commit}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              preview?.();
              setDraft(undefined);
            }
          }}
          onKeyUp={e => { if (e.key !== 'Escape') commit(); }}
          onBlur={commit}
          onPointerCancel={() => {
            preview?.();
            setDraft(undefined);
          }}
        />
        {marks && (
          <div className="camera-lens-marks" aria-hidden="true">
            {Object.entries(marks).map(([at, label]) => (
              <span key={at} style={{ left: ((Number(at) - min) / (max - min)) * 100 + '%' }}>{label}</span>
            ))}
          </div>
        )}
      </div></InspectorDisabledHint>
      <NumberField
        label={label}
        value={draft ?? value}
        min={min}
        max={max}
        precision={timing?.precision ?? 1}
        compact={!!timing}
        wheelStep={timing ? .1 : undefined}
        unit={unit}
        disabled={disabled}
        disabledReason={disabledReason}
        change={change}
      />
    </div>
  );
}

export function ClipTimingField({ label, unit, value, presets, min, max, precision, disabled, disabledReason, change, preview, mixed = false }: {
  label: string;
  unit: string;
  value: number;
  presets: readonly number[];
  mixed?: boolean;
  preview?(n?: number): void;
  min: number;
  max: number;
  precision: number;
  disabled: boolean;
  disabledReason?: Message;
  change(value: number): void;
}) {
  return <div className="camera-field" role="group" aria-label={label}>
    <span>{label}</span>
    <div className="camera-timing-presets">
      {presets.map(preset => {
        const outOfRange = preset < min || preset > max;
        const blocked = disabled || outOfRange;
        return <InspectorDisabledHint key={preset} disabled={blocked}
          reason={disabled ? disabledReason : 'inspector.presetOutOfRange'}>
          <span className="min-w-0">
            <button className="w-full disabled:pointer-events-none" type="button"
              aria-pressed={!mixed && Math.abs(value - preset) < .0005} disabled={blocked}
              onClick={() => { if (mixed || value !== preset) change(preset); }}>
              {preset}
            </button>
          </span>
        </InspectorDisabledHint>;
      })}
      <NumberField label={label} unit={unit} value={value} min={min} max={max}
        precision={precision} mixed={mixed} preview={preview} compact wheelStep={0.1} disabled={disabled} disabledReason={disabledReason} change={change} />
    </div>
  </div>;
}
