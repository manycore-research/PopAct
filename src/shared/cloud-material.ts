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

export const materialTarget = z.strictObject({
  objectId: z.string().min(1), part: materialPart,
  mapping: engineBinding.optional(), requireSelection: z.boolean().optional()
});
export const materialIntent = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('reset') }),
  z.strictObject({ kind: z.literal('replace'), targetMaterialId: materialId,
    keepOverrides: z.boolean().describe('Whether to carry the previous local overrides to the new baseline.') }),
  z.strictObject({ kind: z.literal('parameters'), diffuseColor: rgb.nullable().optional(), specularColor: rgb.nullable().optional(),
    roughness: unit.nullable().optional(), opacity: unit.nullable().optional() }).refine(
    value => Object.keys(value).length > 1, 'Supply at least one parameter. Null restores that baseline input.')
]);
export const materialChange = materialTarget.extend({ intent: materialIntent });
export type MaterialState = z.infer<typeof cloudMaterialState>;
export type SavedCloudMaterial = z.infer<typeof savedCloudMaterial>;
export type MaterialTarget = z.infer<typeof materialTarget>;
export type MaterialChange = z.infer<typeof materialChange>;

export function applyMaterialIntent(previous: MaterialState, intent: MaterialChange['intent']): MaterialState {
  if (intent.kind === 'reset') return { overrides: {} };
  if (intent.kind === 'replace') return { targetMaterialId: intent.targetMaterialId, overrides: intent.keepOverrides ? previous.overrides : {} };
  const next = { ...previous, overrides: { ...previous.overrides } };
  for (const key of ['diffuseColor', 'specularColor', 'roughness', 'opacity'] as const) {
    const value = intent[key];
    if (value === null) delete next.overrides[key];
    else if (value !== undefined) Object.assign(next.overrides, { [key]: value });
  }
  return next;
}
