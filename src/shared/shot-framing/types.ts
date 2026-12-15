export interface Vector {
  x: number;
  y: number;
  z: number;
}
export interface Box {
  min: Vector;
  max: Vector;
}
export interface CameraPose {
  position: Vector;
  lookAt: Vector;
  up: Vector;
  fov: number;
  near: number;
  far: number;
  hfov?: number;
  clippingEnabled?: boolean;
  cameraRectification?: boolean;
}
export interface TargetSnapshot {
  bounds: Box;
  referenceBounds?: Box;
  framingBounds?: Box & { lowerJoint?: Vector };
  trackingPoint?: Vector;
  framingFallback?: 'missing-bones';
  position: Vector;
  orientation: [number, number, number, number];
}
export type TargetSampler = (time: number, includeFramingBounds?: boolean) => TargetSnapshot;
export interface ShotRecipe {
  aspect: number;
  targetObjectId: string;
  template: {
    id: string;
    rules: {
      focalLength: { definition: { startHfov: number; endHfov: number; mode: 'FIXED' | 'ZOOM' } };
      shotScale: { definition: { subjectAreaRatio: number; subjectTopOffsetRatio: number; boneNames?: string[] } };
      composition: { definition: { subjectCenterXRatio: number } };
    };
  };
}

export interface FramingOptions {
  /** Kept for callers compiled against older snapshots; scoring weights are fixed. */
  initialWeight?: number;
  previous?: CameraPose;
  deltaSeconds?: number;
  /** Opening heading inferred from motion when the first view is exactly vertical. */
  initialRight?: Vector;
  /** Authored approach/retreat must retain its change in subject size. */
  preserveFocalLength?: boolean;
  /** After opening framing, track its anchor without refitting the bone region. */
  aimOnly?: boolean;
}
export interface FramingResult {
  pose: CameraPose;
  /** Necessary visibility, not exact agreement with every aesthetic preference. */
  satisfied: boolean;
  issues: string[];
}
