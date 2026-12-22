// Navigation and transform tools consume their own gestures before this listener.
export function bindModelClicks(canvas: HTMLCanvasElement, actions: {
  blocked(): boolean;
  pick(x: number, y: number): string | undefined;
  select(id: string | null, toggle: boolean): void;
  clearModels(): void;
  doubleClick(id: string, toggle: boolean, x: number, y: number): void;
}, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let down: { id: number; button: number; x: number; y: number } | undefined;
  let previous: string | undefined;
  let doubleTarget: string | undefined;
  function cancelPending() {
    clearTimeout(timer);
    timer = undefined;
  }
  function reset() {
    cancelPending();
    down = undefined;
    previous = undefined;
    doubleTarget = undefined;
  }
  function click(id: string | undefined, event: PointerEvent) {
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
    else click(actions.pick(e.offsetX, e.offsetY), e);
  }, listen);
  canvas.addEventListener('dblclick', e => {
    if (!doubleTarget || e.button !== 0 || e.defaultPrevented || actions.blocked()) return;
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
