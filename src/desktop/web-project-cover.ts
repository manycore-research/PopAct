import sharp from 'sharp';
import { z } from 'zod';
import type { StudioProject, WebCoverFrame } from '../shared/project';
import { canvasView } from '../shared/web-canvas';
import { webCoverBinding, webManifest } from '../shared/web-scene';
import { cameraView } from '../runtime/edit';
import { openWebCapture } from './web-scene-capture';

const fraction = z.number().min(0).max(1);
const point = z.tuple([z.number(), z.number(), z.number()]);

export const webCoverFrame = z.object({
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  crop: z.object({ left: fraction, top: fraction, right: fraction, bottom: fraction })
    .refine(crop => crop.left < crop.right && crop.top < crop.bottom),
  frame: z.object({
    revision: z.int().nonnegative(),
    timeMs: z.number().nonnegative(),
    cameraSpace: webManifest.shape.cameraSpace, canvasView: canvasView.optional(),
    camera: webManifest.shape.camera.unwrap(),
    objects: z.array(webCoverBinding).max(4096),
    actions: z.array(z.object({ objectId: z.string(), actionId: z.string(), localMs: z.number(), progress: z.number() })),
    view: cameraView.loose().optional(),
    follow: z.object({ id: z.string(), position: point }).optional(),
    lookAt: z.string().optional()
  })
}) satisfies z.ZodType<WebCoverFrame>;

export async function captureWebFramePixels(project: StudioProject, cover: WebCoverFrame, maxEdge: number) {
  const scene = project.webScene;
  if (!scene || scene.sourceHash !== cover.sourceHash) throw new Error('Web cover source changed.');
  const { width, height } = scene;
  const { left, top, right, bottom } = cover.crop;
  const x = Math.min(width - 1, Math.floor(left * width));
  const y = Math.min(height - 1, Math.floor(top * height));
  const crop = { x, y, width: Math.ceil(right * width) - x, height: Math.ceil(bottom * height) - y };
  const viewport = await openWebCapture(project, AbortSignal.timeout(5000));
  try {
    const frame = await viewport.captureFrame(cover.frame, crop);
    const size = frame.getSize();
    const scale = Math.min(1, maxEdge / Math.max(size.width, size.height));
    return frame.resize({ width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)) }).toPNG({ scaleFactor: 1 });
  } finally {
    viewport.close();
  }
}

export async function captureWebCover(project: StudioProject, cover: WebCoverFrame) {
  const thumb = await captureWebFramePixels(project, cover, 320);
  for (const side of [320, 240, 160, 80]) {
    const image = await sharp(thumb).resize(side, side, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 60 }).toBuffer();
    if (image.length <= 30 * 1024) return 'data:image/webp;base64,' + image.toString('base64');
  }
  throw new Error('Could not fit the cover within the thumbnail budget.');
}
