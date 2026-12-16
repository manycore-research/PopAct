import { z } from 'zod';

export const mediaProviders = ['Fal.ai', '火山方舟', 'OpenRouter'] as const;
export const mediaKind = z.enum(['image', 'video']);
export type MediaKind = z.infer<typeof mediaKind>;
export type MediaProvider = typeof mediaProviders[number];
export const mediaEndpoints = { 'Fal.ai': 'https://queue.fal.run', '火山方舟': 'https://ark.cn-beijing.volces.com/api/v3',
  OpenRouter: 'https://openrouter.ai/api/v1' };
export const mediaModels = {
  'Fal.ai': { image: 'fal-ai/flux/schnell', video: 'wan/v2.6/text-to-video' },
  '火山方舟': { image: 'doubao-seedream-5-0-pro-260628', video: 'doubao-seedance-2-0-mini-260615' },
  OpenRouter: { image: 'google/gemini-2.5-flash-image', video: 'google/veo-3.1' }
} as const;
export const mediaPresets = {
  'Fal.ai': { image: [mediaModels['Fal.ai'].image, 'fal-ai/flux/dev', 'fal-ai/nano-banana-pro'],
    video: [mediaModels['Fal.ai'].video, 'fal-ai/wan/v2.2-a14b/text-to-video'] },
  '火山方舟': { image: [mediaModels['火山方舟'].image, 'doubao-seedream-5-0-flash-260915'],
    video: [mediaModels['火山方舟'].video, 'doubao-seedance-2-0-260128'] },
  OpenRouter: { image: [mediaModels.OpenRouter.image, 'google/gemini-3.1-flash-image-preview'],
    video: [mediaModels.OpenRouter.video, 'google/veo-3.1-fast'] }
};
export const mediaModelId = z.string().min(1).max(256).regex(/^[a-z0-9][a-z0-9_.:-]*(?:\/[a-z0-9][a-z0-9_.:-]*)*$/i);
export const mediaSelection = z.strictObject({ kind: mediaKind, provider: z.enum(mediaProviders) });
export const mediaProfileFields = mediaSelection.extend({
  name: z.string().trim().max(200).optional(), vendor: z.string().trim().max(200).optional(),
  models: z.array(mediaModelId).max(5000).optional()
});
export const mediaChanges = z.array(mediaProfileFields.extend({
  enabled: z.boolean(), key: z.string().trim().min(1).max(8192).regex(/^[!-~]+$/).optional()
})).max(6);
export const mediaRequest = mediaSelection.extend({
  model: mediaModelId.optional(), requestId: z.uuid(), prompt: z.string().trim().min(1).max(1500)
});
export type MediaRequest = z.infer<typeof mediaRequest>;
export type MediaProfile = z.infer<typeof mediaSelection> & { name: string; vendor: string; models: string[]; enabled: boolean; hasKey: boolean };
export interface MediaBridge {
  officialMediaSettings(): Promise<import('./official-media').OfficialSettings>;
  officialMediaCatalog(kind: MediaKind): Promise<import('./official-media').OfficialCatalog>;
  saveOfficialMediaSetting(change: { kind: MediaKind; enabled: boolean; model: string | null }): Promise<import('./official-media').OfficialSettings>;
  onOfficialMediaConfirmation(listener: (confirmation: import('./official-media').OfficialMediaConfirmation | null) => void): () => void;
  resolveOfficialMediaConfirmation(id: string, approved: boolean): Promise<void>;
  listMediaModels(kind: MediaKind, provider: MediaProvider, key?: string, cursor?: string): Promise<{ models: string[]; nextCursor: string | null }>;
  mediaProfiles(): Promise<MediaProfile[]>;
  saveMediaProfiles(changes: z.infer<typeof mediaChanges>): Promise<MediaProfile[]>;
}
