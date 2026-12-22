// Scene edits are durably deduplicated by request ID and payload. A lost
// response is the only case in which the same write can be retried blindly.
export async function retrySceneEdit<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    const transient = error instanceof Error && (error.name === 'TimeoutError' ||
      (error instanceof TypeError && error.message === 'fetch failed') ||
      (error instanceof TypeError && error.message === 'terminated'));
    if (!transient) throw error;
    return send();
  }
}
