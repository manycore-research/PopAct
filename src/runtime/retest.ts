import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { retestInstructions } from '../shared/retest-instructions';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
export const retestRequest = z.strictObject({
  agent: z.enum(['Codex', 'Claude Code', 'WorkBuddy']),
  brief: z.string().min(1).refine(text => text.trim().length > 0),
  referencePaths: z.array(z.string().refine(isAbsolute)).min(1),
  reviewId: z.uuid().optional(),
  confirmation: z.strictObject({
    status: z.enum(['confirmed', 'unconfirmed']),
    briefSha256: z.string().regex(/^[a-f0-9]{64}$/i),
    recordId: z.string().trim().min(1),
    scope: z.string().optional()
  }).nullish()
});

export type RetestRequest = z.infer<typeof retestRequest>;

export async function prepareRetest(directory: string, request: RetestRequest) {
  const briefSha256 = sha256(request.brief);
  const confirmed = request.confirmation?.status === 'confirmed'
    && request.confirmation.briefSha256.toLowerCase() === briefSha256;
  const decision = confirmed ? 'proceed' : 'ask';
  const packet = JSON.stringify({ ...request, briefSha256, decision }, null, 2);
  // Native draft URLs have length limits. Freeze the exact brief and receipt for this dispatch.
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, randomUUID() + '.json');
  await writeFile(path, packet, { flag: 'wx', mode: 0o600 });
  const prompt = 'PopAct 复测宿主已派发任务。读取任务包 ' + JSON.stringify(path)
    + '，先核对任务包 SHA-256 ' + sha256(packet) + '，再读取其中的委托、确认记录与参考素材。'
    + (confirmed ? '本次委托已有匹配的确认，核对通过后直接开工。' : '本次委托缺少匹配的确认，展示当前条款并等待用户确认。')
    + '\n' + retestInstructions
    + (request.reviewId ? '\nStudio review ticket: ' + request.reviewId : '');
  return { prompt, briefSha256, decision };
}
