import { z } from 'zod';

export const quickStartDraftSchema = z.strictObject({
  prompt: z.string().min(1),
  setupPrompt: z.string().min(1).optional()
});

export type QuickStartDraft = z.infer<typeof quickStartDraftSchema>;
