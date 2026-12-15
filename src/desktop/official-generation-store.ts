import { GenerationJournal } from './generation-journal';
import { modelBusId } from '../shared/model-generation';
import { z } from 'zod';

const quote = z.object({ user: z.string(), quoteId: z.string(), name: z.string(), expiresAt: z.number(), amount: z.number(),
  availableCredit: z.number(), mode: z.enum(['text', 'image']).default('text') });
export const intentSchema = z.object({
  user: z.string(), requestId: z.string(), quoteId: z.string(), quoteExpiresAt: z.number().optional(),
  name: z.string(), targetProjectId: z.string().optional(), startedAt: z.number().optional(),
  busId: modelBusId.optional(),
  taskId: z.string().optional(), generationState: z.string(), settlementState: z.string().optional(), deliveryState: z.string().optional(),
  artifactId: z.string().optional(), localState: z.enum(['PENDING', 'STORED', 'RETRY', 'EXPIRED']), localAssetId: z.string().optional(),
  reason: z.string().optional(), requote: z.literal(true).optional(),
  report: z.enum(['IMPORTED', 'INVALID_GLB', 'TOO_LARGE', 'NETWORK_ERROR', 'DISK_ERROR', 'DOWNLOAD_EXPIRED']).optional(),
  byteLength: z.number().optional(), remoteTerminal: z.boolean().optional(), nextPoll: z.number()
});
export type OfficialGenerationIntent = z.infer<typeof intentSchema>;
const schema = z.object({ version: z.literal([1, 2]).transform(() => 2 as const), quotes: z.array(quote), intents: z.array(intentSchema) });
type Journal = z.infer<typeof schema>;

export class OfficialGenerationStore extends GenerationJournal<Journal> {
  constructor(filename: string) {
    super(filename, value => schema.parse(value),
      () => ({ version: 2, quotes: [], intents: [] }),
      stored => typeof stored === 'object' && stored !== null && 'version' in stored && stored.version === 1);
  }
}
