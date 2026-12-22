import { z } from 'zod';
import { fixedArray } from './fixed-array';
import { newModel, point3 } from './modeling';
import { Mat4, Quat, Vec3 } from './spatial-math';

const row = fixedArray(z.number(), 4);
const named = {name: newModel.shape.name};
const decomposed = z.strictObject({
  ...named, position: point3.describe('Blender world translation in metres, Z up.'),
  quaternion: row.optional().describe('Blender world rotation [w,x,y,z]; identity when omitted.'),
  scale: fixedArray(z.number().positive(), 3).optional()
});
export const placement = z.union([decomposed, z.strictObject({
  ...named, matrix: fixedArray(row, 4).describe('Blender matrix_world in row order, including translation in the last column.')
})]);

export function sourcePlacement(instance: z.infer<typeof placement>): z.infer<typeof decomposed> | undefined {
  if (!('matrix' in instance)) return instance;
  const m = instance.matrix;
  if (m[3].some((v,i) => v !== (i === 3 ? 1 : 0))) return;
  const axes = [0,1,2].map(i => new Vec3(m[0][i], m[1][i], m[2][i]));
  const [x,y,z] = axes;
  const scale: [number, number, number] = [x.length(), y.length(), z.length()];
  if (!scale.every(s => s > 0 && Number.isFinite(s))) return;
  axes.forEach((axis,i) => axis.mulScalar(1 / scale[i]));
  if (Math.max(Math.abs(x.dot(y)), Math.abs(x.dot(z)), Math.abs(y.dot(z))) > 1e-6 ||
      new Vec3().cross(x,y).dot(z) <= 0) return;
  const rotation = new Mat4().set([x.x,x.y,x.z,0, y.x,y.y,y.z,0, z.x,z.y,z.z,0, 0,0,0,1]);
  const q = new Quat().setFromMat4(rotation).normalize();
  return { name: instance.name, position: [m[0][3], m[1][3], m[2][3]], scale, quaternion: [q.w,q.x,q.y,q.z] };
}
