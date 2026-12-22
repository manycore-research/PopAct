import { z } from 'zod';

const dimension = z.number().positive().max(2000);
const coordinate = z.number().min(-1000).max(1000);

const panelSlot = z.strictObject({ left: coordinate, right: coordinate, bottom: coordinate, top: coordinate });
const panelHole = z.strictObject({ x: coordinate, y: coordinate, radius: dimension });

export const cadPanelRecipe = z.strictObject({
  width: dimension,
  height: dimension,
  thickness: dimension,
  slot: panelSlot,
  hole: panelHole,
  additionalSlots: z.array(panelSlot).max(8).optional(),
  additionalHoles: z.array(panelHole).max(32).optional(),
  chamfer: dimension
}).superRefine(({ width, height, thickness, slot, hole, additionalSlots = [], additionalHoles = [], chamfer }, ctx) => {
  const slots = [slot, ...additionalSlots];
  const holes = [hole, ...additionalHoles];
  const gap = 2 * chamfer;
  const inside = (left: number, right: number, bottom: number, top: number) =>
    left > -width / 2 + gap && right < width / 2 - gap &&
    bottom > -height / 2 + gap && top < height / 2 - gap;
  for (const [i, a] of slots.entries()) {
    const colliding = slots.slice(0, i).some(b =>
      Math.hypot(Math.max(b.left - a.right, a.left - b.right, 0), Math.max(b.bottom - a.top, a.bottom - b.top, 0)) <= gap);
    if (chamfer >= thickness || a.left >= a.right || a.bottom >= a.top ||
      !inside(a.left, a.right, a.bottom, a.top) || colliding) {
      ctx.addIssue({ code: 'custom', message: 'Keep the slot and chamfer inside the panel and clear of other slots.' });
      return;
    }
  }
  for (const [i, { x, y, radius }] of holes.entries()) {
    const touchesSlot = slots.some(a => Math.hypot(Math.max(a.left - x, 0, x - a.right),
      Math.max(a.bottom - y, 0, y - a.top)) <= radius + gap);
    const touchesHole = holes.slice(0, i).some(b => Math.hypot(b.x - x, b.y - y) <= radius + b.radius + gap);
    if (!inside(x - radius, x + radius, y - radius, y + radius) || touchesSlot || touchesHole) {
      ctx.addIssue({ code: 'custom', message: 'Keep the hole and its chamfer clear of the slot, other holes and panel edges.' });
      return;
    }
  }
});

const triples = z.array(z.number()).min(9).max(60_000).refine(values => values.length % 3 === 0);

export const cadPanel = z.strictObject({
  kind: z.literal('cad-panel'),
  recipe: cadPanelRecipe,
  positions: triples,
  normals: triples,
  indices: z.array(z.number().int().nonnegative()).min(3).max(120_000)
}).refine(mesh => mesh.normals.length === mesh.positions.length && mesh.indices.length % 3 === 0 &&
  mesh.indices.every(index => index < mesh.positions.length / 3), 'Invalid panel tessellation.');

export type CadPanelRecipe = z.infer<typeof cadPanelRecipe>;
