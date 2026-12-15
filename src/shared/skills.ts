import { z } from 'zod';

export const skillName = z.string().max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const generationTarget = z.strictObject({
  provider: z.enum(['luxreal', 'tripo', 'meshy', 'fal', 'ark', 'lux3d', 'custom']).optional(),
  model: z.string().trim().min(1).max(256).optional()
});
export const skillGeneration = z.strictObject({
  modes: z.array(z.enum(['text', 'image'])).min(1).optional(),
  prefer: generationTarget.optional()
});
export type SkillGeneration = z.infer<typeof skillGeneration>;

export interface SkillSummary {
  name: string;
  description: string;
}

export type SkillCopy = 'bundled' | 'imported';

export interface InstalledSkill extends SkillSummary {
  source: 'local';
  bundled?: boolean;
  enabled: boolean;
}

export interface SkillDocument extends SkillSummary {
  generation?: SkillGeneration;
  instructions: string;
  example?: string;
}

export interface SkillImport extends SkillSummary {
  token: string;
  update: boolean;
}
