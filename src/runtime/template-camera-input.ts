import { z } from 'zod';
import { fixedArray } from '../shared/fixed-array';

const pair = fixedArray(z.number(), 2);
const point = fixedArray(z.number(), 3);
const names = z.array(z.string().min(1)).max(256);
const control = z.strictObject({
  t: z.number().min(0).max(1), position: point, target: point,
  lens_mm: z.number().positive(), shift_x: z.number(), shift_y: z.number()
});

// The original planner consumes Z-up world coordinates and horizontal sensor millimetres.
export const cameraPlan = z.strictObject({
  shotId: z.string().min(1), subject: z.string().min(1), fps: z.union([z.literal(24), z.literal(30)]),
  parts: z.record(z.string(), z.strictObject({ objectId: z.string(), part: z.string() })).optional(),
  motions: names.min(1), forward: pair.optional(), speed: z.enum(['linear', 'smooth']).optional(),
  required: names.optional(), exclude: names.optional(), follow: z.boolean().optional(),
  critical_frames: z.array(z.number().int().nonnegative()).max(256).optional(),
  roi_z: fixedArray(pair, 2).optional(), composition: pair.optional(), occupancy: pair.optional(),
  lens_mm: pair.optional(), fallback_reasons: names.optional(),
  constraints: z.strictObject({ fixed_position: z.boolean().optional(), fixed_target: z.boolean().optional(),
    fixed_lens: z.boolean().optional(), max_step_m: z.number().positive().optional() }).optional(),
  tune: z.strictObject({ scale_mode: z.enum(['uniform_height','per_axis']).optional(), scale_x: z.number().positive().optional(),
    scale_y: z.number().positive().optional(), scale_z: z.number().positive().optional(), offset: point.optional(),
    radius: z.number().positive().optional(), travel: z.number().nonnegative().optional(), height: z.number().optional(),
    angle_degrees: z.number().positive().optional(), auto_fit: z.boolean().optional() }).optional(),
  allowed_camera_box: z.strictObject({min: point, max: point}).optional(),
  controls: z.array(control).min(2).max(18001).optional()
});
export type CameraPlan = z.infer<typeof cameraPlan>;
