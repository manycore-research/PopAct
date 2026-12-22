import { turnedParameters } from './turned-body';
import { placement, sourcePlacement } from './blender-placement';
import { uSlot } from './u-slot';
import { counterboredPlate, crossBoredShell } from './hole-models';
import { z } from 'zod';
import { modelPart, newModel, point3, roundedBox, torus, type ModelPart } from './modeling';
import { Quat, tuple } from './spatial-math';

const positive = z.number().positive();
const archParameters = z.strictObject({
  width: positive, height: positive, depth: positive, span: positive, spring: positive, rise: positive,
  segments: z.number().int().min(3).max(249).default(40)
});
export const blenderMappingInput = z.strictObject({
  source: z.string().trim().min(1).describe('Source file and function or call site, for diagnostics.'),
  operation: z.string().min(1).describe('Operation semantics from the original call; see get_blender_modeling_workflow.'),
  parameters: z.record(z.string(), z.unknown()).describe('Intrinsic named dimensions in metres; see get_blender_modeling_workflow for parameters and supported orientations.'),
  color: modelPart.shape.color,
  instances: z.array(placement).min(1).max(32).describe('Final independent world placements, including the prototype exactly once if present.')
});

export const blenderModelingWorkflow = {
  operations: ['arch_wall', 'counterbored_plate', 'cross_bored_shell', 'u_slot', 'turned_body', 'torus', 'rounded_box', 'array_axis', 'linked_instances', 'boolean_difference'],
  rounded_box: 'Centred rounded rectangular housing or panel, Blender width X, depth Y and height Z. Supply width, depth, height, cornerRadius for the outline, and edgeRadius for the top and bottom rims. For an all-edge circular bevel use its effective radius for both. Optional segments per quarter round. Use positive uniform instance scale.',
  torus: 'Map a full Blender mesh.primitive_torus_add in local XY. Supply ringRadius (major_radius to the tube centre), tubeRadius (minor_radius), and the source segment counts as segments and sides. Use positive uniform instance scale.',
  turned_body: 'Use the source profile [[height,radius], ...] in metres, and segments (default 64). Equal-height radius changes form horizontal shoulders. Heights are relative to the original pivot.',
  array_axis: 'Parameters {prototype:{operation,parameters}, count, step:[x,y,z]}. Count includes the original. Step is unscaled Blender object-local translation, before matrix_world. The result remains one object per placement.',
  linked_instances: 'Parameters {prototype:{operation,parameters}}. Supply the retained prototype and each independent copy in instances, with its own final matrix_world (matrix, four rows) or position/quaternion/scale. Use this for static, unconstrained meshes.',
  boolean_difference: 'For a base-centred box with two vertical circular cuts, supply stock:{kind:"box",width,depth,height}, cutters:[{kind:"cylinder_z",center:[x,y],radius,bottom,top}, ...] in local metres, bevel, optional segments and bevelSegments. The mapper checks for a through bore and a wider recess open at the top before selecting the native counterbore. Other cuts yield an internal diagnostic.',
  u_slot: 'Centred rectangular through-notch open at the Blender -Y end, source box origin at its centre. Pass the original world placement of the box; the mapped part retains this pivot. Supply width (X), depth (Y), height (Z), slotWidth, slotDepth (from the open end), bevel and optional bevelSegments (1–16, default 6).',
  holes: {
    counterbored_plate: 'Centred coaxial circular through bore with a recess from the top of a base-centred rectangular plate. Supply width, depth, height, boreRadius, recessRadius, recessDepth, bevel.',
    cross_bored_shell: 'Open vertical cylinder with a centred horizontal through bore along Blender Y. Supply outerRadius, innerRadius, height, boreRadius and the effective bevel offset (account for any source overlap clamp).',
    sampling: 'Optional segments (12–192, a multiple of four; default 96) and bevelSegments (1–16; default 6). Supply positive uniform instance scale for these mappings. For edits replace the same keyed part and preserve its finish.'
  },
  mapping: 'Read the original Skill call and function body. Trace dimensions, transforms and repetition; map only matching semantics. ' +
    'arch_wall extrudes an elliptical opening from a base-centred wall in Blender Z-up metres. ' +
    'For linked_instances, include the retained prototype plus actual independent copies. Supply final world transforms without shear or reflection. ' +
    'An ARRAY modifier repeats parts within one object; never treat its elements as independent placements.',
  apply: 'Call map_blender_model before writing. Submit mapped addModels through update_scene using the latest project revision. ' +
    'For a dimension edit, remap the changed dimensions and replace the existing part geometry by key, preserving object ID, appearance and placement. ' +
    'Retry the identical edit with the same requestId. On revision conflict reread the project and reconcile before issuing a new edit. For independent mapped additions alone, set recoverIndependentAdditions:true so PopAct can preserve concurrent work and rebase with a fresh request ID.',
  recovery: 'Read attempts and the failed feature. The tool tries registered equivalent constructions once before returning. Never resubmit the same exhausted candidate. For a visible unresolved difference, preview the target camera with preview_timeline and export_viewport when a verified scene exists. ' +
    'Keep technical diagnostics internal. Ask only if the remaining choice changes the requested result or editability. Never silently substitute a static GLB.'
};

function archPart(params: z.infer<typeof archParameters>, color: string, [sx, sy, sz]: number[]): ModelPart {
  const { width, height, depth, span, spring, rise, segments } = params;
  const halfWidth = width * sx / 2;
  const halfSpan = span * sx / 2;
  const outline: [number, number][] = [[-halfWidth, 0], [-halfSpan, 0]];
  for (let i = 0; i <= segments; i++) {
    const angle = Math.PI * (1 - i / segments);
    outline.push([halfSpan * Math.cos(angle), (spring + rise * Math.sin(angle)) * sz]);
  }
  outline.push([halfSpan, 0], [halfWidth, 0], [halfWidth, height * sz], [-halfWidth, height * sz]);
  // Rotate the loft's XZ profile upright; its extrusion then runs through the wall.
  const rings = [-depth * sy / 2, depth * sy / 2].map(height => ({ height, outline }));
  return { key: 'wall', color, rotation: [-90, 0, 0], geometry: { kind: 'loft', rings } };
}

function parseOperation(operation: string, parameters: Record<string, unknown>) {
  switch (operation) {
    case 'rounded_box': return roundedBox.safeParse({ ...parameters, kind: 'rounded-box' });
    case 'torus': return torus.safeParse({ ...parameters, kind: 'torus' });
    case 'turned_body': return turnedParameters.safeParse(parameters);
    case 'u_slot': return uSlot.safeParse({ ...parameters, kind: 'u-slot' });
    case 'counterbored_plate': return counterboredPlate.safeParse({ ...parameters, kind: 'counterbored-plate' });
    case 'cross_bored_shell': return crossBoredShell.safeParse({ ...parameters, kind: 'cross-bored-shell' });
    case 'arch_wall': return archParameters.safeParse(parameters);
  }
}

type MappingInput = z.infer<typeof blenderMappingInput>;
function mapShape(input: MappingInput) {
  const { source, operation, instances } = input;
  const diagnostic = (reason: string, object: string) => ({ status: 'unmapped' as const, source, operation, object, reason });
  const parse = parseOperation(operation, input.parameters);
  if (!parse) return diagnostic('No registered mapping for this operation.', instances[0].name);
  if (!parse.success) return diagnostic(parse.error.issues.map(i => i.path.join('.') + ': ' + i.message).join(', '), instances[0].name);
  const p = parse.data;
  if ('span' in p && (p.span >= p.width || p.spring + p.rise >= p.height))
    return diagnostic('The opening must leave positive jambs and crown thickness.', instances[0].name);
  const addModels: z.infer<typeof newModel>[] = [];
  for (const raw of instances) {
    const instance = sourcePlacement(raw);
    if (!instance) return diagnostic('Expected an affine world placement with independent axes, positive scale and no shear or reflection.', raw.name);
    const [x, y, z] = instance.position;
    const [w, qx, qy, qz] = instance.quaternion ?? [1, 0, 0, 0];
    if (Math.abs(Math.hypot(w, qx, qy, qz) - 1) > 1e-5)
      return diagnostic('Expected a unit world rotation quaternion.', instance.name);
    // Change of basis (x,y,z) -> (x,z,-y) acts on both the translation and quaternion vector.
    const rotation = tuple(new Quat(qx, qz, -qy, w).normalize().getEulerAngles());
    const scale = instance.scale ?? [1, 1, 1];
    let part: ModelPart;
    if ('profile' in p) {
      const [sx, sy, sz] = scale;
      part = { key: 'body', color: input.color, geometry: { kind: 'turned-body', segments: p.segments,
        depthRatio: sy / sx, profile: p.profile.map(([height, radius]) => [height * sz, radius * sx]) } };
    } else if ('kind' in p) {
      const [factor, sy, sz] = scale;
      if (factor !== sy || factor !== sz)
        return diagnostic('This mapping requires uniform source scale.', instance.name);
      let dimensions: typeof p;
      switch (p.kind) {
        case 'rounded-box':
          dimensions = { ...p, width: p.width * factor, height: p.height * factor, depth: p.depth * factor,
            cornerRadius: p.cornerRadius * factor, ...(p.edgeRadius !== undefined && { edgeRadius: p.edgeRadius * factor }) };
          break;
        case 'torus':
          dimensions = { ...p, ringRadius: p.ringRadius * factor, tubeRadius: p.tubeRadius * factor };
          break;
        case 'u-slot':
          dimensions = { ...p, width: p.width * factor, depth: p.depth * factor, height: p.height * factor,
            slotWidth: p.slotWidth * factor, slotDepth: p.slotDepth * factor, bevel: p.bevel * factor };
          break;
        case 'counterbored-plate':
          dimensions = { ...p, width: p.width * factor, depth: p.depth * factor, height: p.height * factor, boreRadius: p.boreRadius * factor,
            recessRadius: p.recessRadius * factor, recessDepth: p.recessDepth * factor, bevel: p.bevel * factor };
          break;
        case 'cross-bored-shell':
          dimensions = { ...p, outerRadius: p.outerRadius * factor, innerRadius: p.innerRadius * factor, height: p.height * factor,
            boreRadius: p.boreRadius * factor, bevel: p.bevel * factor };
          break;
      }
      part = { key: p.kind, color: input.color, geometry: dimensions };
      // The source Boolean and bevel preserve the original cube's centre pivot.
      if (dimensions.kind === 'u-slot') part.offset = [0, -dimensions.height / 2, 0];
    } else part = archPart(p, input.color, scale);
    const model = newModel.safeParse({
      name: instance.name, position: [x, z, -y], rotation,
      parts: [part]
    });
    if (!model.success) return diagnostic(model.error.issues[0].message, instance.name);
    addModels.push(model.data);
  }
  return { status: 'mapped' as const, addModels };
}

const prototypeCall = z.strictObject({ operation: z.string().min(1), parameters: z.record(z.string(), z.unknown()) });
const linkedCall = z.strictObject({ prototype: prototypeCall });
const independentCopies = linkedCall.transform(p => ({ ...p, count: 1, step: [0,0,0] as [number,number,number] }));
const arrayCall = linkedCall.extend({ count: z.number().int().min(1).max(128), step: point3 });
const cylinderCut = z.strictObject({
  kind: z.literal('cylinder_z'), center: z.tuple([z.number(),z.number()]), radius: positive,
  bottom: z.number(), top: z.number()
});
const cuts = z.strictObject({
  stock: z.strictObject({kind: z.literal('box'), width: positive, depth: positive, height: positive}),
  cutters: z.tuple([cylinderCut, cylinderCut]), bevel: positive,
  segments: z.number().optional(), bevelSegments: z.number().optional()
});

type Attempt = { representation: string; status: 'mapped' | 'unavailable'; reason?: string };
type ShapeResult = ReturnType<typeof mapShape>;

export function mapBlenderModel(input: MappingInput) {
  const attempts: Attempt[] = [];
  function fail(operation: string, reason: string, object = input.instances[0].name) {
    attempts.push({ representation: operation, status: 'unavailable', reason });
    return { status: 'unmapped' as const, source: input.source, operation, object, reason };
  }
  function compile(call: z.infer<typeof prototypeCall>, depth: number): ShapeResult {
    const { operation, parameters } = call;
    if (depth > 8) return fail(operation, 'Prototype modifier stack exceeds the supported depth.');
    if (operation === 'boolean_difference') {
      // Only derive a replacement from the actual cutting volumes. Two
      // operations sharing a name or similar bounds need not make the same hole.
      attempts.push({ representation: operation, status: 'unavailable', reason: 'General Boolean mesh evaluation is unavailable.' });
      const parsed = cuts.safeParse(parameters);
      if (!parsed.success) return fail('counterbored_plate', 'Expected a rectangular stock and two vertical circular cutting volumes.');
      const { stock, cutters, bevel, segments, bevelSegments } = parsed.data;
      const [pilot, recess] = [...cutters].sort((a,b) => a.radius - b.radius);
      if (cutters.some(c => c.center.some(v => v !== 0) || c.top < stock.height) ||
          pilot.bottom > 0 || recess.bottom <= 0 || recess.bottom >= stock.height || pilot.radius >= recess.radius)
        return fail('counterbored_plate', 'The cuts must form a centred through hole and a wider recess opening from the top.');
      return compile({operation: 'counterbored_plate', parameters: {width: stock.width, height: stock.height, depth: stock.depth,
        boreRadius: pilot.radius, recessRadius: recess.radius, recessDepth: stock.height - recess.bottom, bevel,
        segments, bevelSegments}}, depth + 1);
    }
    if (operation !== 'array_axis' && operation !== 'linked_instances') {
      const result = mapShape({ ...input, ...call });
      if (result.status === 'unmapped') return fail(operation, result.reason, result.object);
      attempts.push({ representation: operation, status: 'mapped' });
      return result;
    }
    const wrapper = operation === 'array_axis' ? arrayCall.safeParse(parameters) : independentCopies.safeParse(parameters);
    if (!wrapper.success) return fail(operation, wrapper.error.issues.map(i => i.path.join('.') + ': ' + i.message).join(', '));
    const modifier = wrapper.data;
    if (modifier.count > 1 && modifier.step.every(v => v === 0))
      return fail(operation, 'Repeated geometry requires a nonzero local translation.');
    const mapped = compile(modifier.prototype, depth + 1);
    if (mapped.status === 'unmapped') return mapped;
    if (modifier.count > 1) {
      for (const [i, model] of mapped.addModels.entries()) {
        if (model.parts.length * modifier.count > 128) return fail(operation, 'Array exceeds 128 editable parts per mapped object.', model.name);
        const [sx, sy, sz] = sourcePlacement(input.instances[i])!.scale ?? [1,1,1];
        const [x,y,z] = modifier.step;
        const parts = model.parts.slice();
        for (let n = 1; n < modifier.count; n++) {
          for (const p of model.parts) {
            const [ox,oy,oz] = p.offset ?? [0,0,0];
            parts.push({...p, key: p.key + '/a' + depth + '-' + n, offset: [ox+n*x*sx, oy+n*z*sz, oz-n*y*sy]});
          }
        }
        const checked = newModel.safeParse({...model, parts});
        if (!checked.success) return fail(operation, checked.error.issues[0].message, model.name);
        mapped.addModels[i] = checked.data;
      }
    }
    attempts.push({ representation: operation, status: 'mapped' });
    return mapped;
  }
  const result = compile(input, 0);
  if (result.status === 'unmapped') return { ...result, operation: input.operation, attempts,
    decision: 'preserve_scene' as const,
    recovery: 'Keep the verified scene. Show a target-view preview when available and obtain the user’s choice before switching this object to a static GLB.' };
  return { ...result, attempts, verified: { objects: result.addModels.length, parts: result.addModels.map(m => m.parts.length) } };
}
