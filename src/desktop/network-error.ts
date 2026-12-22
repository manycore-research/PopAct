// Raw fetch errors can contain signed URLs. Keep only transport codes.
export function networkErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return error.name;
  const chromium = /^net::(ERR_[A-Z0-9_]+)\b/.exec(error.message);
  if (chromium) return chromium[1];
  const cause = error.cause as { code?: unknown } | undefined;
  if (typeof cause?.code === 'string' && /^(?:UND_ERR_[A-Z_]+|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|ECONNREFUSED|EAI_AGAIN)$/.test(cause.code))
    return cause.code;
  return undefined;
}
