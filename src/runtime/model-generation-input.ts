import { z } from 'zod';
import { imageProviders, imageRecipe, modelImageLink, maxModelImageBytes } from '../shared/model-generation';
import { projectId } from './edit';
import { generationTarget, skillName } from '../shared/skills';

const identifier = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

const attachment = z.strictObject({
    mime: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    name: z.string().trim().min(1).max(100).regex(/^[^/\\\u0000-\u001f]+$/u),
    data: z.string().min(4).max(4 * Math.ceil(maxModelImageBytes / 3)).pipe(z.base64())
  });

export const quoteGeneration = z.strictObject({
  mode: z.enum(['text', 'image']),
  prompt: z.string().trim().min(1).max(4000).optional(),
  expectedProvider: z.enum(imageProviders).optional(),
  imageRecipe: imageRecipe.optional(),
  imageAttachment: attachment.optional(),
  imageLink: modelImageLink.optional(),
  imageRef: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/).optional(),
  skill: z.strictObject({ name: skillName, source: z.literal('local').optional() }).optional(),
  target: generationTarget.extend({ profileId: z.string().min(1).max(160).optional() }).optional(),
  maxCredits: z.number().int().nonnegative().safe().optional()
}).refine(input => {
  const { mode, prompt, imageRef, imageAttachment, imageLink, expectedProvider, imageRecipe } = input;
  if (mode === 'text') {
    return prompt !== undefined && !imageRef && !imageAttachment && !imageLink && !expectedProvider && !imageRecipe;
  }
  if (prompt !== undefined || (imageRecipe && imageRecipe.provider !== expectedProvider)) return false;
  if (imageLink) return expectedProvider === 'tripo' && !imageRef && !imageAttachment;
  return !imageAttachment || (!!expectedProvider && !imageRef);
}, 'Supply one text prompt, or one image source. An attached image requires its intended provider.');

const intentFields = {
  requestId: identifier.max(96),
  targetProjectId: projectId.optional()
};
export const generateModel = z.strictObject({ quoteId: identifier, ...intentFields });
export const startGeneration = quoteGeneration.safeExtend(intentFields);

export const getGeneration = z.strictObject({ taskId: identifier });

export const inspectGeneration = getGeneration.extend({ refreshFailure: z.boolean().optional() });
