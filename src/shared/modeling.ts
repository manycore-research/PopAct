import { objectHierarchyFields } from './object-hierarchy';
import { maxStudioLights, studioLightTypes } from './studio-light';
import { turnedBody } from './turned-body';
import { uSlot } from './u-slot';
import { counterboredPlate, crossBoredShell } from './hole-models';
import { z } from 'zod';
import { cadPanel } from './cad-panel';
import { scriptMesh } from './script-mesh';
import { fixedArray } from './fixed-array';

const coordinate = z.number().min(-10000).max(10000);
export const point3 = fixedArray(coordinate, 3);
const point2 = fixedArray(coordinate, 2);
const length = z.number().positive().max(10000);
const color = z.string().regex(/^#[\da-f]{6}$/i);
const key = z.string().min(1).max(80);
const ring = z.strictObject({
  height: coordinate, outline: z.array(point2).min(3).max(256), color: color.optional()
});
export const torus = z.strictObject({
  kind: z.literal('torus'),
  ringRadius: length.describe('Distance from the origin to the tube centreline in the local XZ plane, in metres.'),
  tubeRadius: length.describe('Radius of the circular tube cross-section, in metres.'),
  segments: z.number().int().min(3).max(256).optional().describe('Segments around the ring. Defaults to 96.'),
  sides: z.number().int().min(3).max(64).optional().describe('Sides around the tube cross-section. Defaults to 24.')
}).refine(g => g.tubeRadius < g.ringRadius, { path: ['tubeRadius'], message: 'Tube radius must leave a hole inside the ring.' });
export const roundedBox = z.strictObject({
  kind: z.literal('rounded-box'), width: length, height: length, depth: length,
  cornerRadius: length.describe('Corner radius of the local XZ footprint, in metres.'),
  edgeRadius: z.number().nonnegative().optional().describe('Top and bottom edge radius. Defaults to the smaller of cornerRadius and half the height. Zero leaves sharp rims.'),
  segments: z.number().int().min(1).max(32).optional().describe('Segments per quarter round. Defaults to 8.')
}).refine(g => g.cornerRadius <= Math.min(g.width, g.depth) / 2 &&
  (g.edgeRadius ?? 0) <= Math.min(g.cornerRadius, g.height / 2), 'Corner and edge radii must fit the rounded box.');
const geometry = z.discriminatedUnion('kind', [
  counterboredPlate, crossBoredShell, uSlot, turnedBody, torus, roundedBox, cadPanel, scriptMesh,
  z.strictObject({ kind: z.literal('primitive'), form: z.enum(['box', 'sphere', 'cylinder']), size: fixedArray(length, 3) }),
  z.strictObject({ kind: z.literal('loft'), rings: z.array(ring).min(2).max(24) }),
  z.strictObject({ kind: z.literal('tube'), path: z.array(z.strictObject({ at: point3, radius: length })).min(2).max(32),
    closed: z.boolean().optional().describe('Close the spline smoothly through at least three knots. Supply the starting knot only once.'),
    ridges: z.number().int().min(0).max(64).optional().describe('Raised bands along the tube. Omit for smooth tubing.') }),
  z.strictObject({ kind: z.literal('blade'), path: z.array(point3).min(2).max(32), width: length,
    leafletPairs: z.number().int().min(0).max(48).optional() })
]);
export const maxDecalPngBytes = 1024 * 1024;
const decalPlacement = z.strictObject({
  center: point2.describe('Centre on the front face in local XY metres.'),
  size: fixedArray(length, 2).describe('Width and height in metres.'),
  rotation: z.number().min(-360).max(360).describe('Counterclockwise degrees viewed from the front.')
});
const decalPng = z.string().max(4 * Math.ceil(maxDecalPngBytes / 3)).regex(/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/);
export const partDecal = decalPlacement.extend({ png: decalPng });
export const partDecalEdit = decalPlacement.extend({ png: decalPng.optional() });
export type PartDecal = z.infer<typeof partDecal>;

export const modelPart = z.strictObject({
  key, attachTo: key.optional().describe('Earlier part key. The origin follows its path tip.'),
  offset: point3.optional(), rotation: point3.optional(), color, geometry,
  decal: partDecal.optional(),
  material: z.strictObject({
    roughness: z.number().min(0).max(1), metalness: z.number().min(0).max(1),
    opacity: z.number().min(0).max(1).optional().describe('Alpha-blended surface coverage. Defaults to 1.'),
    anisotropy: z.strictObject({ strength: z.number().min(0).max(1), rotation: z.number() }).optional()
      .describe('Directional highlight along the mesh UV tangent, rotated in degrees.'),
    emission: z.strictObject({ color, intensity: z.number().min(0).max(10000) }).optional()
      .describe('Self-emitted sRGB colour and linear intensity multiplier. Zero switches emission off.'),
    wear: z.number().min(0).max(1).optional().describe('Procedural chipped paint and grime near panel edges. Zero gives a clean surface.')
  }).optional()
});
export const partsSchema = z.array(modelPart).superRefine((parts, ctx) => {
  const seen = new Set<string>();
  for (const [i, part] of parts.entries()) {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', path: [i], message });
    if (seen.has(part.key)) fail('Part keys must be unique');
    if (part.attachTo && !seen.has(part.attachTo)) fail('attachTo must reference an earlier part');
    seen.add(part.key);
    const g = part.geometry;
    if (part.decal && g.kind !== 'cad-panel' && (g.kind !== 'primitive' || g.form !== 'box')) {
      fail('Front decals require a CAD panel or box.');
    }
    if (part.material?.anisotropy?.strength && (g.kind !== 'script-mesh' || !g.uvs)) {
      fail('Anisotropic materials require script-mesh UV coordinates');
    }
    if (g.kind === 'loft') {
      let winding = 0;
      for (const [j, r] of g.rings.entries()) {
        const area = r.outline.reduce((sum, [x,z], k) => {
          const next = r.outline[(k + 1) % r.outline.length];
          return sum + x * next[1] - z * next[0];
        }, 0);
        if (!area || (j && (r.height <= g.rings[j-1].height || Math.sign(area) !== winding)) ||
            r.outline.length !== g.rings[0].outline.length) {
          fail('Loft rings need rising heights and corresponding nondegenerate outlines with equal counts and winding');
          break;
        }
        winding = Math.sign(area);
      }
    }
    if (g.kind === 'tube' || g.kind === 'blade') {
      const points = g.kind === 'tube' ? g.path.map(knot => knot.at) : g.path;
      if (points.some((p, j) => j > 0 && p.every((v, k) => v === points[j-1][k])))
        fail('Adjacent path points must differ');
      if (g.kind === 'tube' && g.closed) {
        if (points.length < 3 || points[0].every((v, k) => v === points.at(-1)![k]))
          fail('Closed tubes need at least three knots and must omit the repeated endpoint');
        if (points.some((p, j) => p.every((v, k) => v === points[(j + 2) % points.length][k])))
          fail('A closed tube cannot double back between identical neighbouring knots');
      }
    }
  }
});
export const actionChannel = z.strictObject({
  rotationMode: z.enum(['quaternion','euler']).optional(),
  part: key,
  keys: z.array(z.strictObject({ time: z.number().int().nonnegative(), position: point3, rotation: point3 })).min(1).max(2048)
});
export const modelAction = z.strictObject({
  id: key, name: key, durationMs: z.number().int().min(1).max(600000),
  channels: z.array(actionChannel).min(1).max(128)
}).superRefine((action, ctx) => {
  const parts = new Set<string>();
  for (const channel of action.channels) {
    if (parts.has(channel.part)) ctx.addIssue({ code: 'custom', message: 'Duplicate action channel.' });
    parts.add(channel.part);
    if (channel.keys.some((k, i) => k.time > action.durationMs || (i > 0 && k.time <= channel.keys[i - 1].time)))
      ctx.addIssue({ code: 'custom', message: 'Action keys must increase within the source duration.' });
  }
});
export type ModelAction = z.infer<typeof modelAction>;

export const particleField = z.strictObject({
  kind: z.enum(['cumulus', 'low-cloud', 'distance-fog', 'ground-fog', 'dust', 'gust', 'rain', 'snow', 'sparks',
    'marine-snow', 'bubbles']),
  offset: point3.describe('Local field origin in Y-up model coordinates.'),
  size: fixedArray(length, 3).describe('Field dimensions along the local X, Y and Z axes.')
});
export const smokeEmitter = z.strictObject({
  offset: point3.describe('Local outlet position in Y-up model coordinates.'),
  wind: point3.describe('Downwind velocity in local units per second.')
});

export function modelContentError(model: { parts: z.infer<typeof modelPart>[]; particleField?: z.infer<typeof particleField>; smokeEmitter?: z.infer<typeof smokeEmitter> }): string | undefined {
  if (model.particleField && model.smokeEmitter) return 'Choose one particle effect per model.';
  if (!model.parts.length && !model.particleField && !model.smokeEmitter) return 'A model requires geometry or a particle effect.';
}

export const modelRole = z.enum(['subject', 'surroundings']);
export const instanceScale = fixedArray(length, 3);
export const characterBinding = z.strictObject({ name: z.string().trim().min(1).max(100), assetId: z.string().min(1).max(256).optional() });
export const staticPose = z.strictObject({
  name: z.string().trim().min(1).max(100),
  parts: z.array(z.strictObject({ key, position: point3, rotation: point3 }))
});
export const newModel = z.strictObject({
  ...objectHierarchyFields,
  role: modelRole.optional().describe('Use surroundings for peripheral context excluded from subject framing. Focal objects and focal landscape default to subject.'),
  name: z.string().trim().min(1).max(100).describe('Viewport label for the complete object.'),
  position: point3, rotation: point3, scale: instanceScale.optional(), parts: partsSchema,
  particleField: particleField.optional(), smokeEmitter: smokeEmitter.optional(),
  characterBinding: characterBinding.optional(), staticPoses: z.array(staticPose).max(64).optional(),
  actions: z.array(modelAction).max(128).optional()
}).superRefine((model, ctx) => {
  const error = modelContentError(model);
  if (error) ctx.addIssue({ code: 'custom', message: error });
  const ids = new Set<string>();
  const parts = new Set(model.parts.map(part => part.key));
  const poseNames = new Set<string>();
  for (const pose of model.staticPoses ?? []) {
    // Later modeling edits can append parts to a previously saved pose.
    const keys = pose.parts.map(part => part.key);
    if (poseNames.has(pose.name) || new Set(keys).size !== keys.length || keys.some(key => !parts.has(key)))
      ctx.addIssue({ code: 'custom', message: 'Static poses require unique names and distinct parts from this model.' });
    poseNames.add(pose.name);
  }
  for (const action of model.actions ?? []) {
    if (ids.has(action.id) || action.channels.some(channel => !parts.has(channel.part)))
      ctx.addIssue({ code: 'custom', message: 'Actions require unique IDs and channels bound to model parts.' });
    ids.add(action.id);
  }
});
function lightKeys<T extends z.ZodType>(value: T) {
  return z.array(z.strictObject({ time: z.int().nonnegative(), value, clipStartMs: z.int().nonnegative().nullable().optional() })).max(2048)
    .refine(keys => keys.every((k, i) => !i || k.time > keys[i - 1].time ||
      (k.time === keys[i - 1].time && typeof k.clipStartMs === 'number' && keys[i - 1].clipStartMs !== undefined &&
        k.clipStartMs > (keys[i - 1].clipStartMs ?? -1))), 'Light keys must be ordered by time and owning clip.').optional();
}
const lightAnimation = z.strictObject({
  color: lightKeys(fixedArray(z.number().min(0).max(1), 3)).describe('Linear RGB.'),
  intensity: lightKeys(z.number().min(0).max(100)), exposure: lightKeys(z.number().min(-20).max(20)),
  width: lightKeys(length), height: lightKeys(length), radius: lightKeys(length),
  rotation: lightKeys(point3).describe('Local XYZ Euler offset in degrees after aiming, before engine axis conversion.')
});
const softbox = z.strictObject({
  type: z.enum(studioLightTypes).optional().describe('Emitter type. Older lights without a type are rectangular area lights.'),
  radius: z.number().min(0).max(10000).optional().describe('Point source radius in scene units. Zero is punctual.'),
  diskRadius: length.optional(), rotation: point3.optional(), animation: lightAnimation.optional(),
  iesIndex: z.literal('14').optional(),
  meshBinding: z.strictObject({ objectId: z.string().min(1).max(128), subMeshIndex: z.int().nonnegative().max(2147483647) }).optional(),
  sunAngle: z.number().min(0).max(179).optional().describe('Sun angular diameter in degrees.'),
  spotAngle: z.number().min(0.1).max(179.9).optional().describe('Full spotlight cone angle in degrees.'),
  spotBlend: z.number().min(0).max(1).optional().describe('Fraction of the cone used to soften its edge.'),
  volumetricScattering: z.number().min(0).max(10).optional()
    .describe('Scattering multiplier for this spotlight in an underwater environment. Defaults to zero.'),
  castShadows: z.boolean().optional(),
  follow: z.strictObject({ id: z.string().min(1).max(128), origin: point3 }).optional(),
  lookAt: z.string().min(1).max(128).optional(),
  objectId: z.string().min(1).max(128).optional().describe('Persistent selectable light ID. Omit for new lights.'),
  animationMuted: z.boolean().optional(),
  positionKeys: z.array(z.strictObject({ time: z.number().int().nonnegative(), position: point3, breakBefore: z.boolean().optional(),
    motionKeys: z.array(z.strictObject({ at: z.number().min(0).max(1), position: point3 })).max(2048)
      .refine(points => points.every((p, i) => !i || p.at > points[i - 1].at), 'Light motion keys must be ordered.').optional() })).max(2048)
    .refine(keys => keys.every((k, i) => !i || k.time > keys[i - 1].time), 'Softbox key times must strictly increase.')
    .optional().describe('Positions in world space at the follow reference origin, keyed in timeline milliseconds. Interpolate linearly and hold endpoints.'),
  name: key, position: point3, target: point3, size: fixedArray(length, 2),
  exposure: z.number().min(-20).max(20).optional(),
  roll: z.number().finite().optional(), color, intensity: z.number().min(0).max(100), range: length
}).refine(light => light.type !== 'mesh' || !!light.meshBinding, 'Mesh lights require a bound model and submesh index.')
  .refine(light => light.position.some((v, i) => v !== light.target[i]), 'Aim the softbox away from its origin.');

const radiance = fixedArray(z.number().min(0).max(16), 3);
export const modeledScene = z.strictObject({
  renderer: z.literal('playcanvas').optional(),
  ground: z.strictObject({ level: coordinate, color }).nullable().optional(),
  hazeDensity: z.number().min(0).max(1).optional(),
  underwater: z.strictObject({
    color: color.describe('sRGB color of light scattered by the water.'),
    attenuationDistance: z.number().min(0.1).max(10000)
      .describe('Distance in metres at which the water transmits about 37% of the original scene light.')
  }).nullable().optional().describe('Uniform underwater medium. Pass null to return to the normal environment.'),
  lighting: z.enum(['studio','sky']).optional(),
  pointLightFalloff: z.object({ distanceSquaredBias: z.number().positive().max(16) }).strict().nullable().optional(),
  reflectionEnvironment: z.strictObject({
    lower: radiance, upper: radiance, highlight: radiance, horizonBands: radiance,
    gradientElevation: fixedArray(z.number().min(-1).max(1), 2).refine(([low, high]) => low < high).optional(),
    highlightCenter: fixedArray(z.number().min(0).max(1), 2).optional(),
    highlightScale: fixedArray(z.number().positive().max(256), 2).optional(),
    bandFrequency: z.number().positive().max(256).optional(),
    bandPower: z.number().positive().max(128).optional(),
    bandDecay: z.number().nonnegative().max(128).optional()
  }).nullable().optional().describe('Procedural studio environment for material reflections. Channels are linear HDR RGB.'),
  softboxes: z.array(softbox).max(maxStudioLights).optional().describe('Studio light rigs in world space. Size stores the area emitter dimensions for type switching.'),
  hour: z.number().min(0).max(24), cloudCoverage: z.number().min(0).max(1),
  waterLevel: coordinate.nullable().optional(), objects: z.array(newModel.safeExtend({ objectId: z.string().min(1) }))
});
export type ModelScene = z.infer<typeof modeledScene>;
export type ModelObject = ModelScene['objects'][number];
export type ModelPart = z.infer<typeof modelPart>;
export type ModelGeometry = ModelPart['geometry'];
