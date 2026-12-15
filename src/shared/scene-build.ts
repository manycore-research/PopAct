import { z } from 'zod';

const label = z.string().trim().min(1).max(240);
export const buildOutcome = z.enum(['completed', 'failed', 'cancelled', 'interrupted']);
export type BuildOutcome = z.infer<typeof buildOutcome>;
const step = z.strictObject({ id: label, name: label, status: z.enum(['pending', 'active', 'done']) });
export const buildProgress = z.strictObject({
  sequence: z.number().int().positive(),
  taskName: label.optional(),
  currentStep: label.optional(),
  steps: z.array(step).min(1).max(128).optional()
}).refine(report => !report.steps || (new Set(report.steps.map(item => item.id)).size === report.steps.length
  && report.steps.filter(item => item.status === 'active').length <= 1), 'Use unique step IDs and at most one active step.');
export type BuildProgress = z.infer<typeof buildProgress>;
export interface SceneBuildTask {
  id: string;
  projectId: string;
  projectName: string;
  number: number;
  progress?: BuildProgress;
  outcome?: BuildOutcome;
  reason?: string;
}
