import { z } from 'zod';
import { glbPartPattern } from './glb-material';
import { meshIdPattern } from './model-library';

const unit = z.number().min(0).max(1);
const rgb = z.array(unit).length(3).describe('Linear RGB in [0,1].');
const materialId = z.string().min(1).max(256).refine(id => id === id.trim() && !/[\u0000-\u001f]/.test(id));
const overrides = z.strictObject({
  diffuseColor: rgb.optional(), specularColor: rgb.optional(), roughness: unit.optional(), opacity: unit.optional()
});
export const cloudMaterialState = z.strictObject({ targetMaterialId: materialId.optional(), overrides });
export const materialPart = z.string().max(80).regex(glbPartPattern);
export const engineBinding = z.strictObject({
  resourceId: z.string().regex(/^[a-f0-9]{64}$/), meshId: z.string().max(256).regex(meshIdPattern),
  part: materialPart, componentIndex: z.int().nonnegative().max(2147483647)
}).describe('Confirmed mapping from the asset pipeline or user. Never infer the engine index from GLB indices.');
export const savedCloudMaterial = engineBinding.extend({ state: cloudMaterialState });
export const savedCloudMaterials = savedCloudMaterial.array().max(2048).refine(entries =>
  new Set(entries.map(e => e.componentIndex)).size === entries.length &&
  new Set(entries.map(e => e.part)).size === entries.length, 'Duplicate component mapping');
