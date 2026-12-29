// Navigation and transform tools consume their own gestures before this listener.
export function bindModelClicks(canvas: HTMLCanvasElement, actions: {
  blocked(): boolean;
  pick(x: number, y: number): string | undefined;
  pickAsync?(x: number, y: number): Promise<string | undefined>;
  select(id: string | null, toggle: boolean): void;
  clearModels(): void;
  doubleClick(id: string, toggle: boolean, x: number, y: number): void;
}, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let down: { id: number; button: number; x: number; y: number } | undefined;
  let previous: string | undefined;
  let doubleTarget: string | undefined;
  let generation = 0;
  function cancelPending() {
    generation++;
    clearTimeout(timer);
    timer = undefined;
  }
  function reset() {
    cancelPending();
    down = undefined;
    previous = undefined;
    doubleTarget = undefined;
  }
  function click(id: string | undefined, event: MouseEvent) {
    cancelPending();
    if (actions.blocked()) return;
    doubleTarget = previous === id ? id : undefined;
    previous = id;
    if (!id) {
      actions.select(null, false);
      return;
    }
    const toggle = event.shiftKey || event.metaKey;
    timer = setTimeout(() => {
      timer = undefined;
      if (!actions.blocked()) actions.select(id, toggle);
    }, 200);
  }
  const listen = { signal };
  // A new interaction (including a label, camera handle or timeline click)
  // supersedes an earlier hit that is still waiting for the double-click window.
  window.addEventListener('pointerdown', e => {
    if (e.target !== canvas || e.button !== 0) reset();
    else {
      cancelPending();
      doubleTarget = undefined;
      down = undefined;
    }
  }, { ...listen, capture: true });
  window.addEventListener('wheel', reset, { ...listen, capture: true, passive: true });
  window.addEventListener('blur', reset, listen);
  canvas.addEventListener('pointerdown', e => {
    if (!actions.blocked() && e.isPrimary && (e.button === 0 || e.button === 2) && !e.defaultPrevented)
      down = { id: e.pointerId, button: e.button, x: e.clientX, y: e.clientY };
  }, listen);
  function moved(e: PointerEvent) {
    return down && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 4;
  }
  canvas.addEventListener('pointermove', e => {
    if (down?.id === e.pointerId && moved(e)) reset();
  }, listen);
  canvas.addEventListener('pointerup', e => {
    if (!down || down.id !== e.pointerId || e.button !== down.button) return;
    const isClick = !moved(e) && !actions.blocked();
    down = undefined;
    if (!isClick) return;
    if (e.button === 2) actions.clearModels();
    else if (actions.pickAsync) {
      const token = ++generation;
      void actions.pickAsync(e.offsetX, e.offsetY).then(id => {
        if (token === generation && !signal.aborted) click(id, e);
      });
    } else click(actions.pick(e.offsetX, e.offsetY), e);
  }, listen);
  canvas.addEventListener('dblclick', e => {
    if (e.button !== 0 || e.defaultPrevented || actions.blocked()) return;
    if (actions.pickAsync) {
      // The second SDK reply may arrive after the native double-click event.
      const first = previous;
      reset();
      const token = generation;
      void actions.pickAsync(e.offsetX, e.offsetY).then(id => {
        if (!id || generation !== token || signal.aborted || actions.blocked()) return;
        if (first && first !== id) click(id, e);
        else actions.doubleClick(id, e.shiftKey || e.metaKey, e.offsetX, e.offsetY);
      });
      return;
    }
    if (!doubleTarget) return;
    const id = doubleTarget;
    reset();
    actions.doubleClick(id, e.shiftKey || e.metaKey, e.offsetX, e.offsetY);
  }, listen);
  canvas.addEventListener('pointerleave', () => { if (down) reset(); }, listen);
  canvas.addEventListener('pointercancel', reset, listen);
  canvas.addEventListener('lostpointercapture', e => { if (down?.id === e.pointerId) reset(); }, listen);
  signal.addEventListener('abort', reset, { once: true });
  return { click, reset, cancelPending, pending: () => timer !== undefined || !!down };
}
