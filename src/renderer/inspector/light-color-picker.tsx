import { useContext, useRef, useState, type PointerEvent } from 'react';
import type { Vector3 } from '../../shared/project';
import { hexToHsv, hexToRgb, hslToHsv, hsvToHex, hsvToHsl, normalizeHexColor, rgbToHex, type HsvColor } from '../../shared/srgb-color';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Select } from '../components/ui/select';
import { InspectorLockReason } from './inspector-disabled-hint';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

const formats = ['RGB', 'HSL', 'HEX'] as const;
type ColorFormat = typeof formats[number];
const formatItems = formats.map(format => ({ value: format, label: format }));
const clampUnit = (value: number) => Math.max(0, Math.min(1, value));

export function LightColorPicker({ label, color, disabled, onChange }: {
  label: string;
  color: string;
  disabled: boolean;
  onChange(color: string): void;
}) {
  const { t } = useLanguage();
  const lockReason = useContext(InspectorLockReason);
  const [format, setFormat] = useState<ColorFormat>('RGB');
  const [neutralHue, setNeutralHue] = useState(0);
  const [preview, setPreview] = useState<HsvColor>();
  const huePointer = useRef<number | undefined>(undefined);
  const current = hexToHsv(color, neutralHue);
  const selected = preview ?? current;
  const hex = preview ? hsvToHex(preview) : color;

  function commit(nextHex: string, hue = hexToHsv(nextHex, neutralHue).hue) {
    setPreview(undefined);
    if (disabled) return;
    setNeutralHue(hue);
    if (nextHex !== color) onChange(nextHex);
  }

  function chooseColor(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      hue: selected.hue,
      saturation: clampUnit((event.clientX - bounds.left) / bounds.width),
      value: 1 - clampUnit((event.clientY - bounds.top) / bounds.height)
    };
  }

  const channels = format === 'HSL' ? hsvToHsl(selected) : hexToRgb(hex);
  const channelNames = format === 'HSL' ? ['H', 'S', 'L'] : ['R', 'G', 'B'];
  const maximums = format === 'HSL' ? [360, 100, 100] : [255, 255, 255];
  return <Popover onOpenChange={open => {
    if (!open) {
      huePointer.current = undefined;
      setPreview(undefined);
    }
  }}>
    <ViewportTooltip label={t(lockReason ?? 'inspector.readOnly')} disabled={!disabled}>
      <span className="inline-flex w-fit max-w-full">
        <PopoverTrigger aria-label={label} disabled={disabled}
          render={<Button type="button" variant="outline" className="h-[28px] w-12 max-w-full rounded-[8px] bg-clip-border p-0" />}
          style={{ backgroundColor: color }} />
      </span>
    </ViewportTooltip>
    <PopoverContent side="left" align="start" aria-label={label}
      className="w-72 max-w-[calc(100vw-16px)] gap-3 rounded-[16px] border p-3">
      <div aria-hidden="true" className="relative h-36 touch-none overflow-hidden rounded-lg"
        style={{
          backgroundColor: `hsl(${selected.hue} 100% 50%)`,
          backgroundImage: 'linear-gradient(to top, black, transparent), linear-gradient(to right, white, transparent)'
        }}
        onPointerDown={event => {
          if (disabled || !event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setPreview(chooseColor(event));
        }}
        onPointerMove={event => {
          if (!disabled && event.currentTarget.hasPointerCapture(event.pointerId)) setPreview(chooseColor(event));
        }}
        onPointerUp={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const next = chooseColor(event);
          commit(hsvToHex(next), next.hue);
        }}
        onLostPointerCapture={() => setPreview(undefined)}>
        <span className="pointer-events-none absolute size-3 -translate-1/2 rounded-full border-2 border-white shadow"
          style={{ left: `${selected.saturation * 100}%`, top: `${(1 - selected.value) * 100}%`, backgroundColor: hex }} />
      </div>
      <input type="range" aria-label={t('light.colorHue')} disabled={disabled}
        className="h-3 w-full appearance-none rounded-full [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:shadow"
        style={{ background: 'linear-gradient(to right, red, yellow, lime, cyan, blue, magenta, red)' }}
        min={0} max={359} value={Math.min(359, Math.round(selected.hue))}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          huePointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onChange={event => {
          const next = { ...selected, hue: event.currentTarget.valueAsNumber };
          if (huePointer.current !== undefined) setPreview(next);
          else commit(hsvToHex(next), next.hue);
        }}
        onPointerUp={event => {
          if (huePointer.current !== event.pointerId) return;
          huePointer.current = undefined;
          const next = { ...selected, hue: event.currentTarget.valueAsNumber };
          commit(hsvToHex(next), next.hue);
        }}
        onLostPointerCapture={() => { huePointer.current = undefined; setPreview(undefined); }} />
      <div className="flex items-center gap-2">
        <Select label={t('light.colorFormat')} value={format} items={formatItems} onChange={setFormat}
          className="h-8 gap-1 rounded-md px-2" disabled={disabled} />
        <div className="flex min-w-0 flex-1 gap-1.5">
          {format === 'HEX' ? <ColorValue key={hex} label="HEX" value={hex} disabled={disabled}
            onCommit={value => {
              const next = normalizeHexColor(value);
              if (next) commit(next);
            }} /> : channels.map((channel, index) => {
            const value = String(Math.round(channel * 10) / 10);
            return <ColorValue key={format + index + value} label={channelNames[index]} value={value} disabled={disabled}
              onCommit={text => {
                const number = Number(text);
                if (!text.trim() || !Number.isFinite(number) || number < 0 || number > maximums[index]) return;
                const next: Vector3 = [...channels];
                next[index] = number;
                if (format === 'HSL') commit(hsvToHex(hslToHsv(next)), next[0] % 360);
                else commit(rgbToHex(next));
              }} />;
          })}
        </div>
      </div>
    </PopoverContent>
  </Popover>;
}

function ColorValue({ label, value, disabled, onCommit }: {
  label: string;
  value: string;
  disabled: boolean;
  onCommit(value: string): void;
}) {
  return <Input aria-label={label} defaultValue={value} disabled={disabled}
    className="h-8 min-w-0 flex-1 rounded-md px-1.5 text-center text-xs tabular-nums md:text-xs"
    onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur();
      if (event.key === 'Escape') event.currentTarget.value = value;
    }}
    onBlur={event => {
      const next = event.currentTarget.value;
      event.currentTarget.value = value;
      if (!disabled && next !== value) onCommit(next);
    }} />;
}
