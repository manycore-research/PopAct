import { Point2, selectionRect, ViewRect, ViewportSize } from '../../shared/editor-framing';

// Keep the selection gesture independent of scene picking and camera navigation.
export function bindBoxSelection(
    element: HTMLElement,
    callbacks: {
        draw: (rect: ViewRect) => void;
        finish: (rect?: ViewRect) => void;
    }
) {
    const viewport = element.getBoundingClientRect();
    const size: ViewportSize = { width: element.clientWidth, height: element.clientHeight };
    let start: Point2 | undefined;
    let end: Point2 | undefined;
    let pointer: number | undefined;
    let frame: number | undefined;
    let active = true;
    const point = (event: PointerEvent) => ({
        x: ((event.clientX - viewport.left) * size.width) / viewport.width,
        y: ((event.clientY - viewport.top) * size.height) / viewport.height,
    });
    const stop = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    const cleanup = () => {
        if (!active) return;
        active = false;
        if (frame !== undefined) cancelAnimationFrame(frame);
        element.removeEventListener('pointerdown', down);
        element.removeEventListener('pointermove', move);
        element.removeEventListener('pointerup', up);
        element.removeEventListener('pointercancel', cancel);
        element.removeEventListener('lostpointercapture', cancel);
        element.removeEventListener('contextmenu', context);
        element.removeEventListener('focusout', focusOut);
        for (const type of ['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'wheel'])
            element.removeEventListener(type, stop);
        window.removeEventListener('keydown', keyboard, true);
        window.removeEventListener('pointerdown', outside, true);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('resize', cancel);
        if (pointer !== undefined && element.hasPointerCapture(pointer))
            element.releasePointerCapture(pointer);
    };
    const finish = (rect?: ViewRect) => {
        if (!active) return;
        cleanup();
        callbacks.finish(rect);
    };
    const cancel = () => finish();
    const focusOut = (event: FocusEvent) => {
        const target = event.relatedTarget;
        if (
            !(target instanceof Element) ||
            (!element.contains(target) && !target.closest('[data-box-zoom-toggle]'))
        )
            cancel();
    };
    const context = (event: Event) => {
        stop(event);
        cancel();
    };
    const unchanged = () => {
        const current = element.getBoundingClientRect();
        return (
            current.width === viewport.width &&
            current.height === viewport.height &&
            current.left === viewport.left &&
            current.top === viewport.top
        );
    };
    const draw = () => {
        frame = undefined;
        if (active && start && end) callbacks.draw(selectionRect(start, end, size));
    };
    const down = (event: PointerEvent) => {
        stop(event);
        // Cancel on contextmenu so its default is suppressed before the surface unmounts.
        if (event.button === 2) return;
        if (event.button !== 0 || pointer !== undefined || !unchanged()) return;
        pointer = event.pointerId;
        start = end = point(event);
        element.setPointerCapture(pointer);
        draw();
    };
    const move = (event: PointerEvent) => {
        stop(event);
        if (event.pointerId !== pointer) return;
        if (!unchanged()) return cancel();
        end = point(event);
        if (frame === undefined) frame = requestAnimationFrame(draw);
    };
    const up = (event: PointerEvent) => {
        stop(event);
        if (event.pointerId !== pointer || event.button !== 0 || !start) return;
        finish(unchanged() ? selectionRect(start, point(event), size) : undefined);
    };
    const keyboard = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
            stop(event);
            cancel();
            return;
        }
        if (
            [
                'w',
                'a',
                's',
                'd',
                'q',
                'e',
                'r',
                'f',
                'g',
                ' ',
                'insert',
                'c',
                'delete',
                'backspace',
                'arrowup',
                'arrowdown',
                'arrowleft',
                'arrowright',
            ].includes(event.key.toLowerCase())
        )
            stop(event);
    };
    const outside = (event: PointerEvent) => {
        const target = event.target;
        if (
            target instanceof Element &&
            !element.contains(target) &&
            !target.closest('[data-box-zoom-toggle]')
        )
            cancel();
    };
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', cancel);
    element.addEventListener('lostpointercapture', cancel);
    element.addEventListener('contextmenu', context);
    element.addEventListener('focusout', focusOut);
    for (const type of ['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'wheel'])
        element.addEventListener(type, stop, { passive: false });
    window.addEventListener('keydown', keyboard, true);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    return cleanup;
}
