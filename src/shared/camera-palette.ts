// Camera and timeline swatches from the 3D film set.
export const cameraPalette = [
  { color: '#2a9aea', text: '#ffffff' },
  { color: '#6a85f0', text: '#ffffff' },
  { color: '#a2e1f6', text: '#0f3445' },
  { color: '#1d35cd', text: '#ffffff' },
  { color: '#61c0ef', text: '#ffffff' },
  { color: '#3364eb', text: '#ffffff' },
  { color: '#1470cc', text: '#ffffff' },
  { color: '#abb2f7', text: '#1f2560' }
];

export function withCameraColors<T extends { colorSlot?: number }>(cameras: T[]): T[] {
  const counts = cameraPalette.map((_, i) => cameras.filter((c) => c.colorSlot === i).length);
  return cameras.map((camera) => {
    if (camera.colorSlot !== undefined && cameraPalette[camera.colorSlot]) return camera;
    const slot = counts.indexOf(Math.min(...counts));
    counts[slot]++;
    return { ...camera, colorSlot: slot };
  });
}
