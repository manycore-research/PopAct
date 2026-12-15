// Transport calls have their own shorter timeouts. Cloud renders and model imports wait
// until the service reports a result or the signed-in session ends. This bounds only the
// hidden snapshot page, which has failed to confirm that it is ready.
export const renderPreparationLimitMs = 30 * 60_000;

export async function untilAborted<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([operation, aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export async function withinRenderDeadline<T>(operation: Promise<T>, limitMs: number, signal?: AbortSignal): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('RENDER_TIMEOUT')), limitMs);
    timer.unref();
  });
  try {
    return await untilAborted(Promise.race([operation, expired]), signal);
  } finally {
    clearTimeout(timer);
  }
}
