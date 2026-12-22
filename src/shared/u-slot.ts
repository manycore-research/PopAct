import { z } from 'zod';

const length = z.number().positive().max(10000);
export const uSlot = z.strictObject({
  kind: z.literal('u-slot'),
  width: length, depth: length, height: length, slotWidth: length, slotDepth: length, bevel: length,
  bevelSegments: z.number().int().min(1).max(16).default(6)
}).refine(g => {
  const armWidth = (g.width - g.slotWidth) / 2;
  const backWall = g.depth - g.slotDepth;
  return 2 * g.bevel < Math.min(g.height, g.slotWidth, g.slotDepth, armWidth, backWall);
}, 'The slot must leave enough material and clearance for both sides of each bevel.');
export type USlot = z.output<typeof uSlot>;
