import { z } from 'zod';
import { mediaKind, mediaModelId, mediaProviders, mediaRequest } from './media-generation';

export const officialSetting = z.strictObject({ enabled: z.boolean(), model: mediaModelId.nullable() });
export const officialSettings = z.strictObject({ image: officialSetting, video: officialSetting });
export type OfficialSettings = z.infer<typeof officialSettings>;
export const officialSettingChange = officialSetting.extend({ kind: mediaKind });

const project = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const asset = z.strictObject({ projectId: project, id: z.uuid() });
export const startMediaRequest = z.strictObject({
  ...mediaRequest.shape,
  provider: z.enum([...mediaProviders, 'LuxReal']),
  prompt: z.string().trim().min(1).max(12000),
  sourceVideo: asset.optional().describe('A completed PopAct gallery video. Without an ID the user selects the exported file.'),
  referenceFrames: z.array(asset).optional(),
  pickReferenceImages: z.boolean().optional().describe('Ask the user to select local reference or style images.'),
  aspect_ratio: z.string().min(1).optional(), resolution: z.string().min(1).optional(),
  quality: z.string().min(1).optional(), duration: z.union([z.literal('auto'), z.number().positive()]).optional(),
  importToProject: project.optional().describe('Add the downloaded result to this local project gallery.')
});
export type OfficialInput = z.infer<typeof startMediaRequest>;
export const catalogModel = z.looseObject({
  model_id: mediaModelId, display_name: z.string().optional(), video_mode: z.string().optional(),
  source_video: z.looseObject({ max_bytes: z.number().optional() }).optional(),
  reference_assets: z.looseObject({ image_max: z.number().optional(), image_max_bytes: z.number().optional(), max_total_media: z.number().optional() }).optional()
});
export const officialCatalog = z.object({ items: z.array(catalogModel), default_model_id: mediaModelId.nullish() });
export type OfficialCatalog = z.infer<typeof officialCatalog>;

export interface OfficialMediaConfirmation {
  id: string;
  prompt: string;
  amount: string | number;
  expiresAt: string;
  parameters: [name: string, value: string][];
}
