import { z } from 'zod';
import type { WebObject } from './web-scene';
import type { CameraView } from './project';

export interface WebFrame {
  revision: number;
  timeMs: number;
  objects: WebObject[];
  actions: { objectId: string; actionId: string; localMs: number; progress: number }[];
  cameraSpace?: '2d' | '3d';
  canvasView?: import('./web-canvas').CanvasView;
  view?: CameraView;
  follow?: { id: string; position: CameraView['target'] };
  lookAt?: string;
  camera: 'page' | 'studio' | 'offset';
  selectedId?: string;
  /** Editor-only request for the projected bounds of a visible subtree. */
  focusIds?: string[];
  /** Request normalized label anchors for the editing viewport. */
  showObjectNames?: true;
  /** Editor overlay only. Ask for the visible surfaces in front of trajectory guides. */
  guideDepth?: true;
  /** Only set in the inspector's isolated rendering session. */
  previewObjectId?: string;
}

export type WebPreviewSize = { width: number; height: number };

const point = z.tuple([z.number(), z.number(), z.number()]);
const guideDepth = z.strictObject({
  width: z.int().positive().max(2048), height: z.int().positive().max(2048), samples: z.instanceof(Float32Array)
}).refine(map => map.width * map.height === map.samples.length);
/** Top-left origin. Reciprocal of camera-axis depth in metres, zero for empty pixels. */
export type WebGuideDepth = z.infer<typeof guideDepth>;

export const webReply = z.strictObject({
  version: z.literal(1), session: z.string().min(1), requestId: z.int().nonnegative(),
  type: z.enum(['scene.ready', 'frame.ready', 'scene.picked', 'scene.error']),
  objectId: z.string().max(128).nullable().optional(), message: z.string().max(500).optional(),
  previewType: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/).optional(),
  previewCamera: z.boolean().optional(),
  previewResize: z.boolean().optional(),
  poseHistory: z.literal(true).optional(),
  guideDepth: guideDepth.optional().catch(undefined),
  labelAnchors: z.array(z.tuple([z.string().max(128), z.number(), z.number()])).max(4096).optional(),
  previewBox: z.tuple([point, point]).optional(),
  focusWorldBounds: z.tuple([point, point]).optional(),
  /** Visible spatial objects in the focus request without measured world bounds. */
  focusAnchorIds: z.array(z.string().max(128)).max(4096).optional(),
  focusFront: point.optional(),
  focusCamera: z.boolean().optional(),
  focusBounds: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional()
});
export type WebReply = z.infer<typeof webReply>;
