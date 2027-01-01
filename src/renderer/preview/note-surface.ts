import type { CameraView } from '../../shared/project';
import type { ReferenceTarget } from '../agents/agent-references';
import type { Point, ShotFrame } from './shot-note';
import type { ShotMask } from './shot-picker';

export type NoteFrame = ShotFrame & { view?: CameraView };
export type NotePixels = {
  source: HTMLCanvasElement | HTMLImageElement | ImageBitmap;
  // Visible image in source pixels. All annotation coordinates refer to this crop.
  crop?: { left: number; top: number; width: number; height: number };
};

// Omit the surface for the native renderer. An explicit surface only grants
// its own capabilities, even if a native canvas exists behind the preview.
export interface NoteSurface {
  freeView?: boolean;
  // Return frozen pixels for this exact frame, or undefined if unavailable.
  capture?(frame: NoteFrame): Promise<NotePixels | undefined>;
  highlight?(cameraId: string, objectId?: string): void;
  pick?(frame: NoteFrame, point: Point, passive?: boolean): Promise<ReferenceTarget | undefined>;
  mask?(frame: NoteFrame, parts?: string[], maxEdge?: number): ShotMask | undefined;
}

export function visiblePixels({ source, crop }: NotePixels) {
  const { width, height } = source;
  if (!width || !height) return;
  if (!crop) return { left: 0, top: 0, width, height };
  const { left, top, width: w, height: h } = crop;
  if (left >= 0 && top >= 0 && w > 0 && h > 0 && left + w <= width && top + h <= height) return crop;
}
