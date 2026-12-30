// Count completed draws over a rolling second, independent of the timeline and the display clock.
export function previewFrameRate() {
  const times: number[] = [];
  function expire(now: number) {
    let expired = 0;
    while (expired < times.length && times[expired] <= now - 1000) expired++;
    if (expired) times.splice(0, expired);
  }
  return {
    record(now: number) {
      expire(now);
      times.push(now);
    },
    read(now: number) {
      expire(now);
      return times.length;
    }
  };
}
