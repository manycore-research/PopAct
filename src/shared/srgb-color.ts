import type { Vector3 } from './project';

export interface HsvColor {
  hue: number;
  saturation: number;
  value: number;
}

export function normalizeHexColor(value: string) {
  const hex = value.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(hex)) return '#' + hex;
  if (/^[0-9a-f]{3}$/.test(hex)) return '#' + [...hex].map(digit => digit.repeat(2)).join('');
}

export function hexToRgb(hex: string): Vector3 {
  return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)) as Vector3;
}

export function rgbToHex(rgb: Vector3) {
  return '#' + rgb.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
}

export function hexToHsv(hex: string, neutralHue = 0): HsvColor {
  const [red, green, blue] = hexToRgb(hex).map(channel => channel / 255);
  const value = Math.max(red, green, blue);
  const difference = value - Math.min(red, green, blue);
  if (!difference) return { hue: neutralHue, saturation: 0, value };
  const sector = value === red ? (green - blue) / difference
    : value === green ? 2 + (blue - red) / difference : 4 + (red - green) / difference;
  return { hue: (sector * 60 + 360) % 360, saturation: difference / value, value };
}

export function hsvToHex({ hue, saturation, value }: HsvColor) {
  const chroma = value * saturation;
  const sector = hue % 360 / 60;
  const middle = chroma * (1 - Math.abs(sector % 2 - 1));
  const channels: Vector3[] = [
    [chroma, middle, 0], [middle, chroma, 0], [0, chroma, middle],
    [0, middle, chroma], [middle, 0, chroma], [chroma, 0, middle]
  ];
  const offset = value - chroma;
  const [red, green, blue] = channels[Math.floor(sector)];
  return rgbToHex([(red + offset) * 255, (green + offset) * 255, (blue + offset) * 255]);
}

export function hsvToHsl({ hue, saturation, value }: HsvColor): Vector3 {
  const lightness = value * (1 - saturation / 2);
  const chroma = 2 * Math.min(lightness, 1 - lightness);
  return [hue, chroma ? value * saturation / chroma * 100 : 0, lightness * 100];
}

export function hslToHsv([hue, saturationPercent, lightnessPercent]: Vector3): HsvColor {
  const lightness = lightnessPercent / 100;
  const value = lightness + saturationPercent / 100 * Math.min(lightness, 1 - lightness);
  return { hue, value, saturation: value ? 2 * (1 - lightness / value) : 0 };
}
