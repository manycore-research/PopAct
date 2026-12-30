import { objectHierarchyFields, objectParentId } from './object-hierarchy';
import { savedCloudMaterials } from './cloud-material';
import { z } from 'zod';
import { instanceScale, point3 } from './modeling';
import type { Vector3 } from './project';
import { maxAssetBytes } from './asset-limits';

const vector = z.tuple([z.number(), z.number(), z.number()]);
export { instanceScale } from './modeling';
const resourceId = z.string().regex(/^[a-f0-9]{64}$/);
const localAssetId = z.string().min(1).max(256);
const transform = z.strictObject({
  ...objectHierarchyFields, objectId: objectParentId.optional(),
  name: z.string().trim().min(1).max(100),
  position: point3,
  rotation: point3.default([0, 0, 0]),
  scale: instanceScale.default([1, 1, 1])
});
export const addAssetInstances = z.strictObject({ localAssetId, generationTaskId: z.string().min(1).max(256).optional(),
  instances: z.array(transform).min(1).max(128),
  webObjectIds: z.array(z.string().min(1).max(128)).min(1).max(128).optional()
    .describe('For Web scenes, bind each placement to an existing object with the same offline GLB, in instance order.')
}).refine(({ instances, webObjectIds }) => !webObjectIds || (webObjectIds.length === instances.length &&
  new Set(webObjectIds).size === webObjectIds.length), 'Expected one unique Web object per placement.');
export const assetInstance = transform.extend({ rotation: point3, scale: instanceScale, objectId: z.string().min(1), resourceId, localAssetId,
  cloudMaterials: savedCloudMaterials.optional() }).refine(instance =>
  !instance.cloudMaterials?.some(item => item.resourceId !== instance.resourceId), 'Cloud material mapping belongs to a different GLB');
export const projectResource = z.strictObject({
  resourceId, byteLength: z.number().int().positive().max(maxAssetBytes), min: vector, max: vector
}).refine(r => r.max.every((value, i) => value >= r.min[i]) && r.max.some((value, i) => value > r.min[i]));
export type AssetInstance = z.infer<typeof assetInstance>;
export type ProjectResource = z.infer<typeof projectResource>;

// One scene unit along the longest dimension. Instances scale and rotate about the base center.
export function assetFrame(resource: ProjectResource) {
  const { min, max } = resource;
  const dimensions = max.map((value, i) => value - min[i]) as Vector3;
  const factor = 1 / Math.max(...dimensions);
  const offset: Vector3 = [-(min[0] + max[0]) * factor / 2, -min[1] * factor, -(min[2] + max[2]) * factor / 2];
  return { factor, offset, size: dimensions.map(value => value * factor) as Vector3 };
}
