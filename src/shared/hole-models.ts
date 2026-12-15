// Dimensions are intrinsic to the part, in metres. Both models pivot at the centre of the base.
import { z } from 'zod';

const dimension = z.number().positive().max(10000);
const sampling = {
  segments: z.number().int().min(12).max(192).multipleOf(4).default(96),
  bevelSegments: z.number().int().min(1).max(16).default(6)
};
export const counterboredPlate = z.strictObject({
  kind: z.literal('counterbored-plate'), width: dimension, depth: dimension, height: dimension,
  boreRadius: dimension, recessRadius: dimension, recessDepth: dimension, bevel: dimension, ...sampling
}).refine(p => p.boreRadius + 2 * p.bevel < p.recessRadius && p.recessRadius + 2 * p.bevel < Math.min(p.width, p.depth) / 2 &&
  2 * p.bevel < Math.min(p.recessDepth, p.height - p.recessDepth), 'The bevel must fit the walls, ledge and both bore depths.');

export const crossBoredShell = z.strictObject({
  kind: z.literal('cross-bored-shell'), outerRadius: dimension, innerRadius: dimension, height: dimension,
  boreRadius: dimension, bevel: dimension.describe('Effective bevel offset after any source clamp, in metres.'), ...sampling
}).refine(p => {
  // Largest rolling-ball radius occurs at the most acute inner-cylinder contact.
  if (p.boreRadius >= p.innerRadius || p.innerRadius >= p.outerRadius) return false;
  const cosine = p.boreRadius / p.innerRadius;
  const clearance = p.bevel * Math.sqrt((1 + cosine) / (1 - cosine));
  return 2 * clearance < Math.min(p.outerRadius - p.innerRadius, p.innerRadius - p.boreRadius, p.height / 2 - p.boreRadius);
}, 'The through bore and its bevel must clear the inner cylinder, end rims and opposite fillet.');
export type CounterboredPlate = z.output<typeof counterboredPlate>;
export type CrossBoredShell = z.output<typeof crossBoredShell>;
