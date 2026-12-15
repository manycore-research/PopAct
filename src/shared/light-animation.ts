import { keyOrder, lightOwner } from './light-key-timing';
import type { Vector3 } from './project';
import type { Softbox } from './softbox-motion';

export type LightChannel = keyof NonNullable<Softbox['animation']>;
type LightValues = { color: Vector3; rotation: Vector3; intensity: number; exposure: number; width: number; height: number; radius: number };

export function linearChannel(value: number) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function linearColor(hex: string): Vector3 {
  const component = (at: number) => linearChannel(parseInt(hex.slice(at, at + 2), 16) / 255);
  return [component(1), component(3), component(5)];
}

export function colorHex(rgb: Vector3) {
  return '#' + rgb.map(linear => {
    const srgb = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
    return Math.round(srgb * 255).toString(16).padStart(2, '0');
  }).join('');
}

function sample<T>(keys: { time: number; value: T }[] | undefined, time: number, fallback: T,
  interpolate: (a: T, b: T, u: number) => T): T {
  if (!keys?.length) return fallback;
  if (time < keys[0].time) return keys[0].value;
  const last = keys.length - 1;
  if (time >= keys[last].time) return keys[last].value;
  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const a = keys[lo], b = keys[hi];
  return interpolate(a.value, b.value, (time - a.time) / (b.time - a.time));
}

const mix = (a: number, b: number, u: number) => a + (b - a) * u;
const mixVector = (a: Vector3, b: Vector3, u: number): Vector3 =>
  [mix(a[0], b[0], u), mix(a[1], b[1], u), mix(a[2], b[2], u)];

export function lightValues(box: Softbox, time: number, clipStartMs?: number | null): LightValues {
  const keys = box.animationMuted ? undefined : box.animation;
  function channel<T>(track: { time: number; value: T; clipStartMs?: number | null }[] | undefined) {
    if (clipStartMs === undefined) return track;
    const own = track?.find(k => k.time === time && (lightOwner(box, k) ?? null) === clipStartMs);
    return own ? [own] : track;
  }
  return {
    color: sample(channel(keys?.color), time, linearColor(box.color), mixVector),
    rotation: sample(channel(keys?.rotation), time, box.rotation ?? [0, 0, 0], mixVector),
    intensity: sample(channel(keys?.intensity), time, box.intensity, mix),
    exposure: sample(channel(keys?.exposure), time, box.exposure ?? 0, mix),
    width: sample(channel(keys?.width), time, box.size[0], mix),
    height: sample(channel(keys?.height), time, box.size[1], mix),
    radius: sample(channel(keys?.radius), time, box.diskRadius ?? 0.5, mix)
  };
}

export function activeLightChannels(box: Softbox): LightChannel[] {
  const channels: LightChannel[] = ['color', 'intensity', 'exposure'];
  if (box.type !== 'mesh') channels.push('rotation');
  if (!box.type || box.type === 'area') channels.push('width', 'height');
  if (box.type === 'disk') channels.push('radius');
  return channels;
}

export function setLightKey<K extends LightChannel>(box: Softbox, channel: K, timeMs: number, value?: LightValues[K],
  clipStartMs?: number | null) {
  const time = Math.round(timeMs);
  const inferred = lightOwner(box, { time });
  const owner = clipStartMs === undefined ? inferred ?? null : clipStartMs;
  const keys = (box.animation?.[channel] ?? []).filter(key => key.time !== time || (lightOwner(box, key) ?? null) !== owner);
  const next = keys.map(key => key.time === time ? { ...key, clipStartMs: lightOwner(box, key) ?? null } : key);
  if (value !== undefined) {
    const binding = clipStartMs === null || owner !== (inferred ?? null) || next.some(key => key.time === time) ? { clipStartMs: owner } : {};
    return { ...box, animation: { ...box.animation, [channel]: [...next, { time, value, ...binding }].sort(keyOrder) } };
  }
  return { ...box, animation: { ...box.animation, [channel]: next } };
}

export function sampledLight(box: Softbox, time: number): Softbox {
  if (!box.animation) return box;
  const value = lightValues(box, time);
  return { ...box, color: colorHex(value.color), intensity: value.intensity, exposure: value.exposure,
    rotation: value.rotation, size: [value.width, value.height], diskRadius: value.radius };
}
