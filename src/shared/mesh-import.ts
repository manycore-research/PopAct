import { z } from 'zod';
import type { MeshImportStatus } from './model-library';

export const meshImportCheckpoint = z.object({
  resourceId: z.string().optional(), url: z.httpUrl(), taskId: z.uuid(), accepted: z.boolean(),
  terminal: z.enum(['FAILED', 'UNKNOWN', 'EXPIRED']).optional(), meshId: z.string().min(1).optional()
});
export type MeshImportCheckpoint = z.infer<typeof meshImportCheckpoint>;

// Yield before creating the remote task so both callers can persist its ID before sending the request.
export async function* importMesh(
  saved: MeshImportCheckpoint | undefined,
  upload: (taskId: string) => Promise<{ url: string; resourceId?: string }>,
  request: (taskId: string, url?: string) => Promise<MeshImportStatus>,
  wait = (ms: number): Promise<unknown> => new Promise(resolve => setTimeout(resolve, ms))
): AsyncGenerator<MeshImportCheckpoint> {
  if (!saved || saved.terminal) {
    const taskId = crypto.randomUUID();
    const { resourceId, url } = saved ?? await upload(taskId);
    saved = { resourceId, url, taskId, accepted: false };
  }
  yield saved;
  if (saved.meshId) return;
  for (;;) {
    const task = await request(saved.taskId, saved.accepted ? undefined : saved.url);
    if (task.status === 'SUCCEEDED') {
      yield { ...saved, accepted: true, meshId: task.meshId };
      return;
    }
    if (task.status !== 'PROCESSING') {
      yield { ...saved, accepted: true, terminal: task.status };
      return;
    }
    if (!saved.accepted) {
      saved = { ...saved, accepted: true };
      yield saved;
    }
    await wait(2000);
  }
}
