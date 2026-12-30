import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { referenceDrill } from './agent-reference-drill';
import type { SceneReference } from './agent-references';

function modified(event: MouseEvent | KeyboardEvent) {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

interface PreviewProps {
  active: boolean;
  paused: boolean;
  owns(target: Node): boolean;
  // null is empty editor canvas. undefined is outside the reference targets.
  resolve(event: PointerEvent): SceneReference[] | null | undefined;
  preview(ref: SceneReference | null): void;
  leave(): void;
}

export function useReferencePreview({ active, paused, owns, resolve, preview, leave }: PreviewProps) {
  const inside = useEffectEvent(owns);
  const hit = useEffectEvent(resolve);
  const update = useEffectEvent(preview);
  const cancel = useEffectEvent(leave);
  useLayoutEffect(() => {
    if (!active || paused) return;
    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    const drill = referenceDrill(update, update, 'preview');
    let press: { id: number; x: number; y: number; target: EventTarget | null; ref: SceneReference[] | null } | undefined;
    const moved = (e: PointerEvent) => press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4;
    const reset = () => { press = undefined; drill.cancelClick(); };
    window.addEventListener('pointerdown', e => {
      press = undefined;
      if (e.button !== 0 || !e.isPrimary || modified(e) || (e.target instanceof Node && inside(e.target))) {
        drill.cancelClick();
        return;
      }
      drill.down(e);
      const ref = hit(e);
      if (ref === undefined) { cancel(); return; }
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, target: e.target, ref };
    }, capture);
    window.addEventListener('pointermove', e => {
      if (press?.id === e.pointerId && moved(e)) reset();
    }, capture);
    window.addEventListener('pointerup', e => {
      if (!press || press.id !== e.pointerId) return;
      if (!moved(e)) {
        // A camera label transfers capture to the canvas, which may show another model behind it.
        const transferred = e.target !== press.target && e.target instanceof Element && e.target.hasPointerCapture?.(e.pointerId);
        const ref = transferred ? press.ref : hit(e);
        if (ref) drill.click(ref, e);
        else if (ref === null) { drill.cancelClick(); update(null); }
      }
      press = undefined;
    }, capture);
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.isComposing) cancel(); }, capture);
    window.addEventListener('pointercancel', reset, capture);
    window.addEventListener('dragstart', reset, capture);
    window.addEventListener('blur', reset, { signal: listeners.signal });
    return () => { drill.cancelClick(); listeners.abort(); };
  }, [active, paused]);
}

interface Props {
  panel: RefObject<HTMLDivElement | null>;
  list: RefObject<HTMLDivElement | null>;
  highlight?(ref?: SceneReference): void;
  origin?: { x: number; y: number };
  hint: string;
  paused: boolean;
  resolve(event: MouseEvent): SceneReference[] | null | undefined;
  choose(reference: SceneReference): void;
  cancel(): void;
}

export function AgentReferencePicker({ panel, list, origin, hint, paused, resolve, choose, cancel, highlight }: Props) {
  const tip = useRef<HTMLDivElement>(null);
  const lastPointer = useRef<PointerEvent | undefined>(undefined);
  const press = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const hit = useEffectEvent(resolve);
  const confirm = useEffectEvent(choose);
  const dismiss = useEffectEvent(cancel);

  // A completed pick can close the picker before the native click reaches a timeline button.
  const claimedButton = useRef<number | null>(null);
  useLayoutEffect(() => {
    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    const reset = () => { claimedButton.current = null; };
    const suppress = (event: MouseEvent) => {
      if (event.button !== claimedButton.current || (event.type === 'click' && event.detail === 0)) return;
      if (event.type === 'click') reset();
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('pointerdown', reset, capture);
    window.addEventListener('pointerup', event => { if (event.button === 2) suppress(event); }, capture);
    for (const type of ['mousedown', 'mouseup', 'click', 'auxclick', 'contextmenu'] as const) {
      window.addEventListener(type, suppress, capture);
    }
    window.addEventListener('pointercancel', reset, capture);
    window.addEventListener('blur', reset, { signal: listeners.signal });
    return () => listeners.abort();
  }, []);

  useLayoutEffect(() => {
    if (!origin) return;
    const root = document.documentElement;
    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    let frame: number | undefined;

    function show(x: number, y: number, available: boolean, name?: string) {
      const el = tip.current!;
      el.textContent = name || hint;
      el.hidden = false;
      el.style.left = Math.max(0, Math.min(x + 20, window.innerWidth - el.offsetWidth - 4)) + 'px';
      el.style.top = Math.max(0, Math.min(y + 24, window.innerHeight - el.offsetHeight - 4)) + 'px';
      root.dataset.agentPick = available ? 'available' : 'unavailable';
    }
    const drill = referenceDrill(confirm, ref => {
      highlight?.(ref);
      const pointer = lastPointer.current;
      if (pointer) show(pointer.clientX, pointer.clientY, true, ref.name);
    });
    function hover(pointer: PointerEvent) {
      const path = hit(pointer);
      const ref = path && drill.current(path);
      highlight?.(ref ?? undefined);
      show(pointer.clientX, pointer.clientY, !!ref, ref?.name);
    }
    show(origin.x, origin.y, !paused);

    const outside = (e: Event) => !(e.target instanceof Node && (panel.current?.contains(e.target) || list.current?.contains(e.target)));
    const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const moved = (e: PointerEvent) => press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 4;
    function reset() {
      drill.cancelClick();
      highlight?.();
      press.current = undefined;
      lastPointer.current = undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      if (tip.current) tip.current.hidden = true;
    }

    window.addEventListener('pointermove', e => {
      if (press.current?.id === e.pointerId && moved(e)) { drill.cancelClick(); press.current = undefined; }
      lastPointer.current = e;
      if (frame === undefined) frame = requestAnimationFrame(() => {
        frame = undefined;
        const latest = lastPointer.current;
        if (latest) hover(latest);
      });
    }, capture);
    window.addEventListener('pointerdown', e => {
      press.current = undefined;
      if (modified(e) || !outside(e)) { drill.cancelClick(); return; }
      if (e.button !== 2 && (e.button !== 0 || !e.isPrimary)) { drill.cancelClick(); return; }
      drill.down(e);
      stop(e);
      claimedButton.current = e.button;
      if (e.button === 2) { dismiss(); return; }
      if (hit(e) !== undefined) {
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    }, capture);
    window.addEventListener('pointerup', e => {
      if (claimedButton.current !== e.button) return;
      stop(e);
      const ref = press.current?.id === e.pointerId && !moved(e) ? hit(e) : undefined;
      press.current = undefined;
      lastPointer.current = e;
      if (ref) drill.click(ref, e);
      else drill.cancelClick();
    }, capture);
    window.addEventListener('dragstart', e => { if (claimedButton.current === 0 && outside(e)) stop(e); }, capture);
    window.addEventListener('dblclick', e => { if (e.button === 0 && !modified(e) && outside(e)) stop(e); }, capture);
    window.addEventListener('contextmenu', e => { if (!modified(e)) { stop(e); dismiss(); } }, capture);
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        stop(e);
        if (!drill.up()) dismiss();
        else if (lastPointer.current) hover(lastPointer.current);
      }
      else if (outside(e) && !modified(e)) stop(e);
    }, capture);
    window.addEventListener('pointercancel', reset, capture);
    window.addEventListener('blur', reset, { signal: listeners.signal });
    return () => {
      listeners.abort();
      reset();
      delete root.dataset.agentPick;
    };
  }, [origin, panel, list, hint, paused, highlight]);

  return origin ? createPortal(<div ref={tip} role="status" className="agent-pick-hint">{hint}</div>, document.body) : null;
}
