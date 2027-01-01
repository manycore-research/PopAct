import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { Crosshair, Eraser, MessageSquarePlus, Pause } from 'lucide-react';
import { inkLabel, inkPaths } from './note-ink';
import { ballTurn, controlFrame, cornerFactor, projectRing, type Handle } from './film-handles';
import { bindPartModifier } from '../viewport-controls/model-clicks';
import type { ShotGuide } from '../../shared/shot-notes';
import { bindViewportNavigation } from '../viewport-controls/keyboard-navigation';
import type { ReferenceTarget, SceneReference } from '../agents/agent-references';
import type { ShotMask } from './shot-picker';
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { orbitView } from '../viewport-controls/orbit-drag';
import { groundPanView } from '../viewport-controls/ground-pan';
import { brushMark, panScene, makeMark, picturePoint, pictureRect, type Mark, type Point } from './shot-note';

const inkFont = '"Bradley Hand", "Chalkboard SE", "Yuanti SC", "Kaiti SC", KaiTi, cursive';

export type Tool = 'box' | 'arrow' | 'brush' | 'line' | 'ellipse' | 'text' | 'eraser';
type SceneView = Extract<ShotGuide, { kind: 'scene' }>['view'];

// The film editor owns pointer gestures. Its selection mask is display-only.
export function FilmSelectionMask({ snapshot, selected }: {
  snapshot(): ShotMask | undefined;
  selected: SceneReference[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const mask = useRef<ShotMask | undefined>(undefined);
  const selection = JSON.stringify(selected);
  useLayoutEffect(() => {
    mask.current ??= snapshot();
    if (canvas.current) mask.current?.paint(canvas.current, selected);
  }, [selection]);
  return <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0"/>;
}

export function Annotation({ hoverPick, highlightObject, addToNote, eraseTarget, noteId, blocked, inkLock, pulsingId, resizing, panOnly, panCanvas, dragMode, pivot, scene, navigate, zoomBounds, tool, textLabel, exitLabel, exitKey, exitTool, aspect, marks, saved, selected, referenced = [], snapshot, describe, inspect, locate, erase, commit }: {
  hoverPick?(point: Point): Promise<ReferenceTarget | undefined>;
  highlightObject?(id?: string): void;
  addToNote?: {
    anchor?: Point;
    target: SceneReference; label: string; hint: string; confirm(): void;
    observing?: boolean; locateHint?: string; locateLabel: string; observingLabel: string; locate?(width: number, height: number): void;
  };
  blocked?(): void;
  inkLock?: { hint: string; entry: string; clearLabel: string; clear?: () => void };
  pulsingId?: string;
  resizing?: boolean;
  panOnly?: boolean;
  panCanvas?(dx: number, dy: number): void;
  dragMode?: 'orbit' | 'pan' | 'locked';
  pivot?(point: Point): SceneView['target'] | undefined;
  scene?: SceneView;
  navigate(view: SceneView): void;
  snapshot(parts?: string[], maxEdge?: number): ShotMask | undefined;
  describe(target: ReferenceTarget, part: boolean): SceneReference | undefined;
  selected: SceneReference[];
  referenced?: SceneReference[];
  locate?(point: Point, width: number, height: number): void;
  inspect?(point: Point, part: boolean, additive: boolean): void;
  saved: { id: string; marks: Mark[]; targets: SceneReference[] }[];
  tool?: Tool;
  textLabel?: string;
  exitLabel: string; exitKey: string;
  exitTool(): void;
  zoomBounds?: () => [number, number];
  aspect: number;
  eraseTarget?(target: ReferenceTarget, frame: boolean): void;
  noteId: string;
  marks: Mark[];
  erase?(index: number, stroke?: number): void;
  commit(mark: Mark): void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const click = useRef<{ id: number; x: number; y: number; point: Point } | null>(null);
  const [rect, setRect] = useState(() => pictureRect(0, 0, aspect));
  const orbit = useRef<{ id: number; x: number; y: number; view: SceneView; center?: SceneView['target']; kind: 'orbit' | 'pan' | 'ground' | 'height'; moved: boolean } | null>(null);
  // Rebuild the selection mask once at rest instead of reading GPU pixels throughout an orbit.
  const [navigating, setNavigating] = useState(false);
  const moving = navigating || !!resizing;
  const zoomEnd = useRef<number | undefined>(undefined);
  useLayoutEffect(() => () => window.clearTimeout(zoomEnd.current), []);
  const [writing, setWriting] = useState<Point>();
  const erasing = useRef<number | undefined>(undefined);
  function eraseAt(event: PointerEvent<HTMLDivElement>) {
    const node = document.elementFromPoint(event.clientX, event.clientY)?.closest<SVGElement>('[data-ink], [data-reference]');
    if (node && surface.current?.contains(node)) {
      if (node.dataset.reference !== undefined) {
        const frame = frames[Number(node.dataset.reference)];
        if (frame) eraseTarget?.(frame.target, true);
      } else erase?.(Number(node.dataset.ink), node.dataset.stroke === undefined ? undefined : Number(node.dataset.stroke));
      return;
    }
    const point = position(event);
    if (!point || !eraseTarget || !selected.length) return;
    const hit = pixels.current?.selectedAt(point.x, point.y, selected);
    if (hit && !referenced.some(ref => ref.kind === hit.kind && ref.id === hit.id && ref.ownerId === hit.ownerId)) {
      eraseTarget(hit, false);
    }
  }
  const drag = useRef<{ id: number; from: Point; points: Point[] } | null>(null);
  const [preview, setPreview] = useState<Mark>();
  useLayoutEffect(() => {
    const host = surface.current!;
    const resize = () => setRect(pictureRect(host.clientWidth, host.clientHeight, aspect));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    return () => observer.disconnect();
  }, [aspect]);

  const overlay = useRef<HTMLCanvasElement>(null);
  const [frames, setFrames] = useState<ReturnType<ShotMask['referenceBoxes']>>([]);
  const pixels = useRef<ShotMask | undefined>(undefined);
  const pointer = useRef<Point | undefined>(undefined);
  const owners = useRef(new Set<string>());
  useLayoutEffect(() => {
    pixels.current = undefined;
    owners.current.clear();
  }, [scene, aspect]);
  // A view change mid-pulse can capture the enlarged mesh. Re-pick at rest.
  useLayoutEffect(() => {
    if (!pulsingId) pixels.current = undefined;
  }, [pulsingId]);
  function mask(owner?: string) {
    // Only split merged geometry for owners whose individual parts are needed.
    if (owner && !owners.current.has(owner)) {
      owners.current.add(owner);
      pixels.current = undefined;
    }
    return pixels.current ??= snapshot([...owners.current]);
  }
  const [hit, updateHit] = useState<ReferenceTarget>();
  const hoverVersion = useRef(0);
  function setHit(next?: ReferenceTarget) {
    hoverVersion.current++;
    updateHit(next);
  }
  const [alt, setAlt] = useState(false);
  const hovered = hit && describe(hit, alt);
  const pinned = saved.flatMap(item => item.targets);
  const highlight = !!hovered || selected.length > 0 || pinned.length > 0 || referenced.length > 0;
  // Keep hit testing and the note button anchored to the resting pose during the pulse.
  const visible = (ref: SceneReference) => (ref.ownerId ?? ref.id) !== pulsingId;
  const outlined = pulsingId ? selected.filter(visible) : selected;
  const outlinedHover = hovered && visible(hovered) ? hovered : undefined;
  const boxed = pulsingId ? referenced.filter(visible) : referenced;
  const focus = outlinedHover ?? outlined.filter(t => !boxed.some(b => b.id === t.id)).at(-1);
  const outlineId = !moving && !tool && focus?.kind === 'object' ? focus.id : undefined;
  const highlightRef = useRef(highlightObject);
  useLayoutEffect(() => { highlightRef.current = highlightObject; });
  useLayoutEffect(() => {
    highlightRef.current?.(outlineId);
    return () => highlightRef.current?.(undefined);
  }, [outlineId]);
  useLayoutEffect(() => {
    if (moving) setHit(undefined);
    return () => { hoverVersion.current++; };
  }, [moving]);
  const targetKey = JSON.stringify([outlined, outlinedHover, pinned, boxed]);
  const selectionBar = useRef<HTMLDivElement>(null);
  const referenceKey = JSON.stringify([boxed, addToNote?.target, addToNote?.anchor]);
  const rectKey = JSON.stringify(rect);
  function placeSelectionBar() {
    const button = selectionBar.current;
    if (!button || !addToNote) return;
    // Keep the last anchor while the orbit is running, even if the subject is occluded.
    const placed = !!button.style.transform;
    if (placed && addToNote.observing && button.dataset.orbitSize === rectKey) return;
    const bounds = pixels.current?.visibleBounds(addToNote.target);
    if (!addToNote.observing) delete button.dataset.orbitSize;
    else if (bounds) button.dataset.orbitSize = rectKey;
    // A picked object can be referenced before the renderer supports masks.
    const point = addToNote.anchor;
    const anchor = point && { left: point.x, right: point.x, top: point.y, bottom: point.y };
    const box = bounds ?? anchor ?? (addToNote.observing && !placed
      ? { left: .5, right: .5, top: .2, bottom: .8 } : undefined);
    if (!box) {
      if (!addToNote.observing) button.style.visibility = 'hidden';
      return;
    }
    const width = button.offsetWidth, height = button.offsetHeight;
    const x = (box.left + box.right) * rect.width / 2 - width / 2;
    const below = box.bottom * rect.height + 10;
    const above = box.top * rect.height - height - 10;
    const y = below + height <= rect.height - 6 || above < 6 ? below : above;
    const left = rect.left + Math.max(6, Math.min(x, rect.width - width - 6));
    const top = rect.top + Math.max(6, Math.min(y, rect.height - height - 6));
    button.style.transitionProperty = placed && button.style.visibility === 'visible' ? '' : 'none';
    button.style.visibility = 'visible';
    button.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  function updateFrames() {
    placeSelectionBar();
    if (boxed.length) setFrames(pixels.current?.referenceBoxes(boxed, rect.width, rect.height) ?? []);
  }
  const current = useRef({ scene, navigate });
  useLayoutEffect(() => { current.current = { scene, navigate }; });
  const navigable = !!scene && dragMode !== 'locked';
  const freelyMoving = navigable && !blocked && !tool && !panOnly;
  useLayoutEffect(() => {
    if (!freelyMoving || !surface.current) return;
    if (document.activeElement === document.body || document.activeElement?.closest('.shot-note-toolbar')) {
      surface.current.focus({ preventScroll: true });
    }
    return bindViewportNavigation(surface.current, {
      read: () => current.current.scene!,
      apply: next => {
        current.current.scene = next;
        current.current.navigate(next);
      }
    }, undefined, { activateOnFocus: true });
  }, [freelyMoving]);
  useLayoutEffect(() => {
    if (!hit) return;
    const controller = new AbortController();
    bindPartModifier(active => {
      setAlt(active);
      const point = pointer.current;
      if (active && point && hit.kind === 'object') setHit(mask(hit.id)?.hit(point.x, point.y));
    }, controller.signal);
    return () => controller.abort();
  }, [hit]);
  useLayoutEffect(() => {
    if (moving) return;
    if (highlight) {
      for (const target of [...selected, ...pinned, ...referenced]) {
        if (target.ownerId && !owners.current.has(target.ownerId)) {
          owners.current.add(target.ownerId);
          pixels.current = undefined;
        }
      }
      mask();
    }
    if (overlay.current) pixels.current?.paint(overlay.current, outlined, outlinedHover, pinned, boxed);
  }, [targetKey, scene, moving, aspect, pulsingId]);
  useLayoutEffect(() => {
    if (!moving) updateFrames();
  }, [referenceKey, scene, moving, aspect, rect, addToNote?.label, addToNote?.locateLabel, addToNote?.observingLabel, addToNote?.observing, pulsingId]);

  function hover(event: PointerEvent<HTMLDivElement>) {
    const p = position(event);
    if (!p) return setHit(undefined);
    pointer.current = p;
    if (hoverPick) {
      const version = ++hoverVersion.current;
      void hoverPick(p).then(target => {
        if (version === hoverVersion.current) setHit(target);
      });
      return;
    }
    const target = mask()?.hit(p.x, p.y);
    setAlt(event.altKey);
    setHit(event.altKey && target?.kind === 'object' ? mask(target.id)?.hit(p.x, p.y) : target);
  }

  function position(event: PointerEvent<HTMLDivElement>, clamp = false) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return picturePoint(rect, event.clientX - bounds.left, event.clientY - bounds.top, clamp);
  }
  function update(event: PointerEvent<HTMLDivElement>, done: boolean) {
    if (!tool || tool === 'text' || tool === 'eraser' || drag.current?.id !== event.pointerId) return;
    const point = position(event, true);
    if (!point) return;
    const { points, from } = drag.current;
    if (tool === 'brush') {
      const last = points[points.length - 1];
      const distance = Math.hypot((point.x - last.x) * rect.width, (point.y - last.y) * rect.height);
      if (distance >= 2 || (done && distance > 0)) points.push(point);
    }
    const next = tool === 'brush' ? brushMark(points, rect.width, rect.height)
      : makeMark(tool, from, point, rect.width, rect.height);
    if (!done) return setPreview(next);
    drag.current = null;
    setPreview(undefined);
    if (next) commit(next);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const start = orbit.current;
    if (!start) {
      if (drag.current) update(event, false);
      else if (!moving && inspect) hover(event);
      return;
    }
    if (tool || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    const { kind, view } = start;
    if (!start.moved && (kind === 'height' ? Math.abs(dy) : Math.hypot(dx, dy)) < 4) return;
    if (blocked) {
      orbit.current = null;
      return blocked();
    }
    if (!start.moved && kind === 'orbit' && pivot) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const point = picturePoint(rect, start.x - bounds.left, start.y - bounds.top);
      if (point) start.center = pivot(point);
    }
    start.moved = true;
    setNavigating(true);
    if (panCanvas) {
      start.x = event.clientX;
      start.y = event.clientY;
      panCanvas(dx / rect.width, dy / rect.height);
    } else if (kind === 'orbit') {
      start.view = orbitView(view, dx, dy, rect.width, rect.height, start.center);
      start.x = event.clientX;
      start.y = event.clientY;
      navigate(start.view);
    } else if (kind === 'pan') navigate(panScene(view, dx / rect.width, dy / rect.height, aspect));
    else navigate(groundPanView(view, dx, dy, rect.height, kind === 'height'));
  }
  function cancel() {
    erasing.current = undefined;
    click.current = null;
    orbit.current = null;
    setNavigating(false);
    drag.current = null;
    setPreview(undefined);
  }
  const caret = writing && inkLabel('', writing, rect.width, rect.height);
  function draw(current: Mark, key: string, index?: number, owner = noteId, order = index ?? marks.length) {
    const x = current.from.x * rect.width;
    const y = current.from.y * rect.height;
    const frame = key.startsWith('reference-');
    const guide = key === 'preview' || frame;
    const editable = tool === 'eraser' && (frame || index !== undefined);
    const pick = editable ? { [frame ? 'data-reference' : 'data-ink']: order, cursor: 'cell' } : {};
    const label = current.kind === 'text' && inkLabel(current.text, current.from, rect.width, rect.height, current.fontSize);
    return <g key={key} data-draft-mark={index} data-note-reference={frame || undefined} opacity={index === undefined && !guide ? .68 : 1}>
      {label ? <text x={label.x} y={label.y} dominantBaseline="hanging"
        textAnchor="start" fontSize={current.kind === 'text' ? current.fontSize ?? 18 : 18} fontWeight="600" fontFamily={inkFont}
        fill="currentColor" stroke="white" strokeWidth="3" paintOrder="stroke" strokeLinejoin="round"
        {...pick} pointerEvents={editable ? 'bounding-box' : 'none'}>
          {label.lines.map((line,i) => <tspan key={i} x={label.x} dy={i ? label.lineHeight : 0}>{line}</tspan>)}
        </text>
      : current.kind === 'pin' ? <circle cx={x} cy={y} r="5" fill="currentColor" stroke="white"
          {...pick} pointerEvents={editable ? 'all' : 'none'}/>
      : inkPaths(current, rect.width, rect.height, owner, order).map((path, i) => <g key={i}>
        <path d={path.d} fill={path.filled ? 'currentColor' : 'none'} stroke="currentColor"
          strokeWidth={path.filled ? .35 : path.echo ? 1.45 : 2.2} opacity={path.echo ? .82 : 1}
          strokeLinecap="round" strokeLinejoin="round"/>
        {editable && !path.echo && <path d={path.d} fill="none" stroke="transparent" strokeWidth="16"
          strokeLinecap="round" pointerEvents="stroke" {...pick} data-stroke={path.stroke}/>}
      </g>)}
    </g>;
  }
  const cursor = tool === 'text' ? 'cursor-text' : tool === 'eraser' ? 'cursor-cell' : tool ? 'cursor-crosshair' :
    hovered && inspect ? 'cursor-pointer' : dragMode === 'orbit' ? 'cursor-move' : navigable ? 'cursor-grab active:cursor-grabbing' : '';
  return <div className={'shot-note-surface absolute inset-0 touch-none select-none ' + cursor} ref={surface} tabIndex={-1}
    onDoubleClick={event => {
      if (!locate || tool) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      const point = picturePoint(rect, event.clientX - bounds.left, event.clientY - bounds.top);
      if (point && blocked) return blocked();
      if (point) locate(point, rect.width, rect.height);
    }}
    onContextMenu={event => { if (scene) event.preventDefault(); }}
    onWheel={event => {
      if (panCanvas || !navigable || tool || drag.current || orbit.current || !event.deltaY) return;
      if (blocked) return blocked();
      const [min, max] = zoomBounds?.() ?? [scene.near ?? .001, scene.far ?? 1e6];
      const distance = Math.max(min, Math.min(max, scene.distance * (pivot || panOnly ? Math.exp(event.deltaY * .001) : 1 + event.deltaY * .001)));
      setHit(undefined);
      setNavigating(true);
      window.clearTimeout(zoomEnd.current);
      zoomEnd.current = window.setTimeout(() => setNavigating(false), 100);
      navigate({ ...scene, distance });
    }}
    onPointerDown={event => {
      if (!event.isPrimary || drag.current || orbit.current) return;
      if (tool === 'text' && event.button === 0) {
        const point = position(event);
        if (point) {
          event.preventDefault();
          surface.current?.focus({ preventScroll: true });
          setWriting(point);
        }
        return;
      }
      surface.current?.focus({ preventScroll: true });
      if (tool || !navigable ? event.button !== 0 : event.button > 2) return;
      if (!tool && !navigable && !inspect) return;
      const from = position(event);
      if (!from) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      if (tool === 'eraser') {
        erasing.current = event.pointerId;
        eraseAt(event);
        return;
      }
      if (!tool && inspect && event.button === 0) {
        click.current = { id: event.pointerId, x: event.clientX, y: event.clientY, point: from };
      }
      if (!tool) {
        if (!navigable) return;
        const kind = panOnly ? 'pan' : event.button === 2 ? 'height' : event.button === 1 ? 'ground' : dragMode ?? (event.shiftKey ? 'pan' : 'orbit');
        orbit.current = { id: event.pointerId, x: event.clientX, y: event.clientY, view: scene, kind, moved: false };
      } else drag.current = { id: event.pointerId, from, points: [from] };
      setHit(undefined);
    }}
    onPointerLeave={() => {
      setHit(undefined);
      pointer.current = undefined;
      if (!selected.length && !pinned.length && !referenced.length) {
        pixels.current = undefined;
        owners.current.clear();
      }
    }}
    onPointerMove={event => {
      if (erasing.current === event.pointerId) return eraseAt(event);
      if (tool === 'eraser') return;
      const down = click.current;
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) >= 4) click.current = null;
      move(event);
    }}
    onPointerUp={event => {
      if (tool === 'eraser') { erasing.current = undefined; return; }
      const down = click.current;
      if (!moving && !tool && down?.id === event.pointerId && !orbit.current?.moved &&
          Math.hypot(event.clientX - down.x, event.clientY - down.y) < 4) inspect?.(down.point, event.altKey, event.shiftKey || event.metaKey);
      if (tool) update(event, true);
      else cancel();
    }}
    onPointerCancel={cancel} onLostPointerCapture={cancel}>
    {(inkLock || (tool && exitLabel)) && <div className="annotation-actions"
      onPointerDown={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()}
      onPointerMove={event => event.stopPropagation()} onPointerEnter={() => setHit(undefined)}
      onDoubleClick={event => event.stopPropagation()}>
      {inkLock && <ViewportTooltip side="bottom" label={inkLock.hint}>
        <button type="button" className="exploration-entry" aria-disabled="true">
          <span className="free-view-icon" aria-hidden="true"><i/><i/><i/></span>{inkLock.entry}
        </button>
      </ViewportTooltip>}
      {inkLock && <button type="button" className="exploration-entry" disabled={!inkLock.clear} onClick={inkLock.clear}>
        <Eraser size={14} aria-hidden="true"/>{inkLock.clearLabel}
      </button>}
      {tool && exitLabel && <button type="button" className="exploration-entry" aria-keyshortcuts="Escape" onClick={exitTool}>
        {exitLabel}<kbd className="font-sans text-[11px] text-muted-foreground">{exitKey}</kbd>
      </button>}
    </div>}
    {!moving && highlight && <canvas aria-hidden="true" className="pointer-events-none absolute" style={rect} ref={overlay}/>}
    {(preview || marks.length > 0 || saved.length > 0 || referenced.length > 0) && <svg data-note-image={noteId} aria-hidden="true" className="pointer-events-none absolute overflow-visible text-blue-500 drop-shadow-[0_0_1px_white]" style={rect}>
      {!moving && boxed.length > 0 && frames.map((frame, i) => draw(frame, 'reference-' + i, undefined, noteId, i))}
      {saved.map(item => item.marks.map((mark, i) => draw(mark, item.id + '-' + i, undefined, item.id, i)))}
      {marks.map((mark, i) => draw(mark, 'draft-' + i, i))}
      {preview && draw(preview, 'preview')}
    </svg>}
    {writing && caret && tool === 'text' && <textarea autoFocus rows={1} maxLength={256} key={writing.x + ':' + writing.y}
      data-ink-text="" aria-label={textLabel} spellCheck={false}
      className="absolute z-10 min-w-1 resize-none border-0 bg-transparent p-0 text-[18px] leading-[22px] font-semibold text-blue-500 shadow-none outline-none field-sizing-content"
      style={{ left: rect.left + caret.x, top: rect.top + caret.y, fontFamily: inkFont,
        textShadow: '0 0 2px white', textAlign: 'left', maxHeight: rect.height - caret.y,
        width: caret.span, overflowWrap: 'anywhere' }}
      onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') event.currentTarget.value = '';
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          event.currentTarget.blur();
          surface.current?.focus({ preventScroll: true });
        }
      }}
      onBlur={event => {
        const text = event.currentTarget.value.replace(/[\r\n]+/g, ' ').trim();
        setWriting(undefined);
        if (text) commit({ kind: 'text', from: writing, text });
      }}/>}
    {!moving && !pulsingId && addToNote && <div key={JSON.stringify(addToNote.target)} ref={selectionBar}
      className="pointer-events-auto invisible absolute top-0 left-0 z-10 flex motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out items-center rounded-full bg-card p-0.5 text-xs font-medium whitespace-nowrap text-card-foreground shadow-md ring-1 ring-black/5"
      onPointerDown={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()}
      onPointerMove={event => event.stopPropagation()} onPointerEnter={() => setHit(undefined)}
      onDoubleClick={event => event.stopPropagation()}>
      <button type="button" title={addToNote.hint} aria-label={addToNote.hint} onClick={addToNote.confirm}
        className="flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 hover:bg-muted">
        <MessageSquarePlus size={14} aria-hidden="true"/>{addToNote.label}
      </button>
      {addToNote.locate && <>
        <span aria-hidden="true" className="h-3 w-px bg-border"/>
        <ViewportTooltip label={inkLock?.hint ?? addToNote.locateHint} disabled={!inkLock && !addToNote.locateHint}>
          <button type="button" aria-disabled={inkLock ? true : undefined} aria-pressed={addToNote.observing}
            onMouseDown={event => event.preventDefault()}
            onClick={inkLock ? undefined : () => addToNote.locate?.(rect.width, rect.height)}
            className="flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 enabled:hover:bg-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-pressed:bg-blue-50 aria-pressed:text-blue-600">
            {addToNote.observing ? <Pause size={14} fill="currentColor" aria-hidden="true"/> : <Crosshair size={14} aria-hidden="true"/>}
            <span className="grid">
              <span className="col-start-1 row-start-1" style={{ visibility: addToNote.observing ? 'hidden' : undefined }}>{addToNote.locateLabel}</span>
              <span className="col-start-1 row-start-1" style={{ visibility: addToNote.observing ? undefined : 'hidden' }}>{addToNote.observingLabel}</span>
            </span>
          </button>
        </ViewportTooltip>
      </>}
    </div>}
  </div>;
}

export function TransformOverlay({ frame, rect, kind, grip, delta }: {
  frame: ReturnType<typeof controlFrame>; rect: ReturnType<typeof pictureRect>;
  kind: 'position' | 'rotation' | 'scale'; grip?: Handle; delta?: Point;
}) {
  const { x, y, radius, corners } = frame;
  const dx = delta?.x ?? 0, dy = delta?.y ?? 0;
  const scaling = grip?.kind === 'corner' || kind === 'scale';
  const factor = grip?.kind === 'corner' ? cornerFactor(grip, dx, dy)
    : kind === 'scale' ? Math.min(10, Math.max(.1, Math.exp(dx / 160))) : 1;
  const { x: left, y: top } = corners[0];
  const width = corners[3].x - left, height = corners[3].y - top;
  const turn = grip?.kind === 'ball' ? ballTurn(grip, dx, dy) : undefined;
  return <svg aria-hidden="true" className="pointer-events-none absolute text-blue-500" style={rect} fill="none" stroke="currentColor">
    {kind === 'rotation' ? <g transform={`translate(${x} ${y})`}>
      <circle r={radius} fill="currentColor" fillOpacity=".035" strokeWidth="1.5" pointerEvents="all" cursor="grab"/>
      {[[0, .954, .3], [.9165, 0, .4], [.9165, 0, -.4]].map((normal, index) => {
        const { angle, ratio } = projectRing(normal, turn);
        return <g key={index} transform={`rotate(${angle}) scale(${radius} ${radius * ratio})`}>
          <path d="M-1 0 A1 1 0 0 1 1 0" vectorEffect="non-scaling-stroke" opacity=".28" strokeDasharray="3 4"/>
          <path d="M-1 0 A1 1 0 0 0 1 0" vectorEffect="non-scaling-stroke" opacity=".85" strokeWidth="1.25"/>
        </g>;
      })}
    </g> : <g transform={scaling ? undefined : `translate(${dx} ${dy})`}>
      <rect x={left} y={top} width={width} height={height} strokeWidth="1.25"/>
      {corners.map((corner, index) => {
        const size = scaling ? 10 : 8;
        return <g key={index} transform={`translate(${corner.x} ${corner.y})`}>
          <rect width={size} height={size} x={-size/2} y={-size/2} rx="2" fill="white" strokeWidth="1.5"/>
          <rect width="20" height="20" x="-10" y="-10" pointerEvents="all" stroke="none"
            cursor={index === 0 || index === 3 ? 'nwse-resize' : 'nesw-resize'}/>
        </g>;
      })}
      {scaling && delta && <g transform={`translate(${x} ${Math.max(15, top - 20)})`} stroke="none">
        <rect x="-27" y="-11" width="54" height="22" rx="11" fill="currentColor"/>
        <text fill="white" textAnchor="middle" y="4" fontSize="12">{Math.round(factor * 100)}%</text>
      </g>}
    </g>}
  </svg>;
}
