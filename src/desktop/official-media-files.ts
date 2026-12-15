import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { z } from 'zod';
import type { OfficialInput, OfficialCatalog } from '../shared/official-media';
import { mediaResponse, OfficialMediaError, type MediaFiles } from './official-media-generation';
import { uploadOusFile, type UploadFetch } from './ous-upload';

type Source = { path: string } | { name: string; bytes: Buffer };
type GalleryRef = NonNullable<OfficialInput['sourceVideo']>;
interface Inputs {
  pick(kind: 'image' | 'video'): Promise<string[]>;
  frame(ref: GalleryRef): Promise<{ bytes: Buffer; name: string }>;
  video(ref: GalleryRef): Promise<{ path: string }>;
  request(path: string, body: unknown): Promise<Response>;
  token(): Promise<Response>;
  fetch: UploadFetch;
  check(): void;
}
const mimeTypes = new Map([['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp'],
  ['.mp4', 'video/mp4'], ['.mov', 'video/quicktime']]);
async function register(source: Source, kind: 'image' | 'video', io: Inputs, modelId: string, limit?: number) {
  const name = 'path' in source ? basename(source.path) : source.name;
  const mime = mimeTypes.get(extname(name).toLowerCase());
  if (!mime?.startsWith(kind + '/')) throw new Error('UNSUPPORTED_MEDIA_FORMAT');
  const file = 'path' in source ? await open(source.path, 'r') : undefined;
  try {
    const stat = await file?.stat();
    if (stat && !stat.isFile()) throw new Error('INVALID_MEDIA_FILE');
    const size = 'bytes' in source ? source.bytes.length : stat!.size;
    if (!size) throw new Error('EMPTY_MEDIA_FILE');
    if (limit !== undefined && size > limit) throw new OfficialMediaError(422, 'MEDIA_FILE_TOO_LARGE', {
      model_id: modelId, field: kind === 'image' ? 'assets' : 'source_video', actual: { bytes: size },
      limits: { max_bytes: limit }, actions: ['compress_material', 'replace_material']
    });
    const prepared = z.object({ upload_id: z.string().min(1), guid: z.string().min(1), custom_prefix: z.string().min(1) })
      .parse(await mediaResponse(await io.request('uploads/prepare', { kind })));
    const uploaded = await uploadOusFile(name, size, async (start, end) => {
      io.check();
      if ('bytes' in source) return Uint8Array.from(source.bytes.subarray(start, end));
      const bytes = Buffer.alloc(end - start);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await file!.read(bytes, offset, bytes.length - offset, start + offset);
        if (!read.bytesRead) throw new Error('SOURCE_FILE_CHANGED');
        offset += read.bytesRead;
      }
      return bytes;
    }, io.token, io.fetch, { guid: prepared.guid, customPrefix: prepared.custom_prefix, mime });
    const body = { upload_id: prepared.upload_id, obs_upload_task_id: uploaded.obsTaskId };
    const complete = () => io.request('uploads/complete', body);
    let response: Response;
    try { response = await complete(); } catch (error) {
      if (!(error instanceof TypeError) && !(error instanceof Error && error.name === 'TimeoutError')) throw error;
      response = await complete();
    }
    const result = z.object({ media_id: z.string().startsWith('sm_'), kind: z.literal(kind) }).parse(await mediaResponse(response));
    return { media_id: result.media_id };
  } finally { await file?.close(); }
}
export async function officialMaterials(input: OfficialInput, model: OfficialCatalog['items'][number], io: Inputs): Promise<MediaFiles> {
  if (input.kind === 'image' && (input.sourceVideo || input.duration !== undefined)) throw new Error('INVALID_IMAGE_INPUT');
  if (input.kind === 'video' && input.quality !== undefined) throw new Error('INVALID_VIDEO_INPUT');
  const references = input.referenceFrames ?? [];
  const picked = input.pickReferenceImages ? await io.pick('image') : [];
  const count = references.length + picked.length;
  const limits = model.reference_assets;
  if ((limits?.image_max !== undefined && count > limits.image_max) ||
      (limits?.max_total_media !== undefined && count + Number(input.kind === 'video') > limits.max_total_media)) {
    throw new OfficialMediaError(422, 'REFERENCE_LIMIT_EXCEEDED', { model_id: model.model_id, field: 'assets',
      actual: { image_count: count }, limits, actions: ['remove_references', 'choose_compatible_model'] });
  }
  const files: MediaFiles = { assets: [] };
  if (input.kind === 'video') {
    const source = input.sourceVideo ? await io.video(input.sourceVideo) : { path: (await io.pick('video'))[0] };
    files.source_video = await register(source, 'video', io, model.model_id, model.source_video?.max_bytes);
  }
  async function addImage(source: Source) {
    const media = await register(source, 'image', io, model.model_id, limits?.image_max_bytes);
    files.assets.push({ ...media, role: input.kind === 'image' ? 'reference_image' : 'style_image' });
  }
  for (const frame of references) await addImage(await io.frame(frame));
  for (const path of picked) await addImage({ path });
  return files;
}
