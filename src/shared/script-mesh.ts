import { z } from 'zod';

const component = z.number().min(-10_000).max(10_000);

export const scriptMesh = z.strictObject({
  kind: z.literal('script-mesh'),
  positions: z.array(component).min(9).max(60_000),
  normals: z.array(z.number().min(-1.000001).max(1.000001)).max(60_000).optional(),
  uvs: z.array(component).max(40_000).optional(),
  colors: z.array(z.number().int().min(0).max(255)).max(80_000).optional(),
  indices: z.array(z.number().int().nonnegative()).min(3).max(120_000)
}).superRefine(({ positions, normals, indices, uvs, colors }, ctx) => {
  const vertices = positions.length / 3;
  if (!Number.isInteger(vertices) || indices.length % 3 || indices.some(index => index >= vertices)) {
    ctx.addIssue({ code: 'custom', message: 'Supply XYZ vertices and triples of valid vertex indices.' });
    return;
  }
  if ((uvs && uvs.length !== 2 * vertices) || (colors && colors.length !== 4 * vertices)) {
    ctx.addIssue({ code: 'custom', message: 'UVs and RGBA colors must have one entry per vertex.' });
  }
  if (normals && normals.length !== positions.length) {
    ctx.addIssue({ code: 'custom', message: 'Supply one XYZ normal per vertex.' });
  }
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
    if (a === b || b === c || c === a) {
      ctx.addIssue({ code: 'custom', message: 'A mesh triangle must use three distinct vertex indices.' });
      break;
    }
  }
});
