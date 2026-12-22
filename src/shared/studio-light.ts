import type { Softbox } from './softbox-motion';

// Shared by the interactive studio environment and single-frame offline export.
export const studioWindow = {
  position: [4, 6, 2], color: [1, 0.93, 0.83], intensity: 1
} as const;
export const studioAmbient = [0.52, 0.50, 0.46] as const;
export const studioBackgroundSrgb = [0.88, 0.86, 0.82] as const;

export const maxStudioLights = 24;
export const studioLightTypes = ['area', 'point', 'sun', 'spot', 'disk', 'ies', 'mesh'] as const;
export type StudioLightType = typeof studioLightTypes[number];

export function canScaleLight(box: Softbox) {
  return !box.type || box.type === 'area' || box.type === 'disk' || (box.type === 'point' && !!box.radius);
}

export function lightSource(box: Softbox) {
  switch (box.type) {
    case 'disk': return { type: 'disk', radius: box.diskRadius ?? 0.5 } as const;
    case 'ies': return { type: 'ies', index: box.iesIndex ?? '14' } as const;
    case 'mesh': return { type: 'mesh', binding: box.meshBinding } as const;
    case 'point': return { type: 'point', radius: box.radius ?? 0 } as const;
    case 'sun': return { type: 'sun', angle: box.sunAngle ?? 0.53 } as const;
    case 'spot': return { type: 'spot', angle: box.spotAngle ?? 45, blend: box.spotBlend ?? 0.15 } as const;
    default: return { type: 'area', width: box.size[0], height: box.size[1] } as const;
  }
}
