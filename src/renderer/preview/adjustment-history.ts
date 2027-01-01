import type { Message } from '../i18n/locale';

type Location = { cameraId: string; shot?: { id: string } };
type Replay = () => void | Promise<boolean>;
type Step = {
  time: number; redoTime?: number; kind: string; label?: Message; persisted?: boolean;
  location?: Location; redoLocation?: Location;
  undo: Replay; redo: Replay;
};

// A drag, a wheel burst or a held movement key makes one edit, regardless of frame rate.
export function adjustmentHistory() {
  const past: Step[] = [], future: Step[] = [];
  const listeners = new Set<() => void>();
  let version = 0;
  let pending = false;
  function publish() {
    version++;
    listeners.forEach(listener => listener());
  }
  let merge = false;
  let wheel = -Infinity;
  function boundary() { merge = false; wheel = -Infinity; }
  function scroll(event: WheelEvent) {
    if (event.timeStamp - wheel > 220) boundary();
    wheel = event.timeStamp;
  }
  function key(event: KeyboardEvent) {
    if (!event.repeat && event.key !== 'Shift') boundary();
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => version,
    get undoLabel() { return past.at(-1)?.label; },
    get redoLabel() { return future.at(-1)?.label; },
    get canUndo() { return !pending && past.length > 0; },
    get canRedo() { return !pending && future.length > 0; },
    listen(target: Window) {
      const controller = new AbortController();
      const options = { capture: true, passive: true, signal: controller.signal };
      target.addEventListener('pointerdown', boundary, options);
      target.addEventListener('keydown', key, options);
      target.addEventListener('wheel', scroll, options);
      return () => controller.abort();
    },
    record(step: Step) {
      const last = past.at(-1);
      if (merge && !step.persisted && last && last.kind === step.kind && last.time === step.time) last.redo = step.redo;
      else past.push(step);
      if (past.length > 100) past.shift();
      future.length = 0;
      merge = !step.persisted;
      publish();
    },
    discardRedo() {
      if (!future.length || pending) return;
      future.length = 0;
      boundary();
      publish();
    },
    restore(action: 'undo' | 'redo', locate?: (time: number, location?: Location) => void) {
      boundary();
      const undo = action === 'undo';
      const from = undo ? past : future;
      const item = from.at(-1);
      if (!item || pending) return;
      function finish(ok: boolean) {
        pending = false;
        if (!ok || !item || from.at(-1) !== item) {
          publish();
          return;
        }
        from.pop();
        (undo ? future : past).push(item);
        publish();
        const time = undo ? item.time : item.redoTime ?? item.time;
        locate?.(time, undo ? item.location : item.redoLocation ?? item.location);
        return time;
      }
      const result = item[action]();
      if (!result) return finish(true);
      pending = true;
      publish();
      return result.then(finish, () => finish(false));
    },
    // Only draft and camera callbacks depend on the old scene geometry.
    invalidateFrame() {
      boundary();
      for (const stack of [past, future]) {
        for (let i = stack.length - 1; i >= 0; i--) if (!stack[i].persisted) stack.splice(i, 1);
      }
      publish();
    },
    clear() {
      boundary();
      past.length = future.length = 0;
      publish();
    }
  };
}
