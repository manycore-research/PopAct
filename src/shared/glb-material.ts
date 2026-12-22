import { z } from 'zod';

export const glbPartPattern = /^node\/(0|[1-9]\d*)\/primitive\/(0|[1-9]\d*)$/;

export const glbMaterialEdit = z.strictObject({
  part: z.string().max(80).regex(glbPartPattern),
  materialIndex: z.number().int().nonnegative().nullable(),
  color: z.string().regex(/^#[\da-f]{6}$/i).optional()
});
export type GlbMaterialEdit = z.infer<typeof glbMaterialEdit>;

export interface GlbMaterialSelection {
  resourceId: string;
  materialIndex: number | null;
  materials: { name: string; color: string }[];
}
