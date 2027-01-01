import { captureNoteImage } from './note-image';
import { WindowToast } from '../components/ui/toast';
import { fitEditorSelection } from '../../shared/editor-framing';
import type { FilmAdjustments } from './film-adjustments';
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight, CircleCheck, Copy, MessagesSquare, Trash2, X } from 'lucide-react';
import type { CameraView, DisplayedProject } from '../../shared/project';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { isSceneTarget, useReviewTargets } from './review-targets';
import { referenceKey, type SceneReference } from '../agents/agent-references';
import { formatTimelineTime } from '../../shared/timeline-time';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Switch } from '../components/ui/switch';
import { NoteTimeField, noteTimeLabel } from './note-time-field';
import { Button } from '../components/ui/button';
import type { Message } from '../i18n/locale';
import { notePatch, reviewBuffer } from './review-buffer';
import { NoteComposerTools } from './note-composer-tools';
import { InlineNote, NoteHint } from './inline-note';
import { ShortcutPanel } from '../components/shortcut-panel';
import { editContent, loadContent, removeBeforeCaret, saveContent, type Part, type Tag } from './note-content';
import { noteToolForKey } from './note-shortcuts';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { drawingFields, noteDrawings, noteReferences, type ShotDrawing, type ShotGuide, type ShotNote } from '../../shared/shot-notes';
import { Annotation, FilmSelectionMask, type Tool } from './shot-annotation';
import { noteInterval, appendDrawing, sameView, frameKey, guideView, numberedNotes, noteSummary, picturePoint, pictureRect, sceneMark, type Mark, type Point, type ShotFrame } from './shot-note';
import type { CameraPort } from './shot-preview';
import type { PreviewCamera } from './review-preview';

// Keep the film framed above one row of input. Extra lines float over the picture.
function measureComposer(bar: HTMLDivElement) {
  const host = bar.parentElement!;
  const update = () => {
    const input = bar.querySelector<HTMLElement>('[data-note-input]');
    const extra = input ? Math.max(0, input.offsetHeight - parseFloat(getComputedStyle(input).minHeight)) : 0;
    const clearance = bar.offsetHeight + 12;
    host.style.setProperty('--note-clearance', clearance + 'px');
    host.style.setProperty('--note-film-inset', bar.dataset?.progressive ? '70px' : (clearance - extra + 8) + 'px');
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(bar);
  return () => {
    observer.disconnect();
    host.style.removeProperty('--note-clearance');
    host.style.removeProperty('--note-film-inset');
  };
}

function savedRange(item?: ShotNote) {
  if (item?.startMs !== undefined && item.endMs !== undefined) return { start: String(item.startMs / 1000), end: String(item.endMs / 1000) };
}

type Draft = { canvasPan?: ShotNote['canvasPan']; removedLastMark?: boolean; range?: ReturnType<typeof savedRange>; adjustments?: ShotNote['adjustments']; id: string; baseline?: string; parts: Part[]; drawings: ShotDrawing[]; targets: SceneReference[] };

function blankDraft(): Draft {
  return { id: crypto.randomUUID(), parts: [], drawings: [], targets: [] };
}

export interface NoteJump { projectId: string; id: string }

interface ShotNoteOptions {
  editableProject?: DisplayedProject;
  sourceProject?: DisplayedProject;
  camera?: PreviewCamera;
  timeMs: number;
  aspect: number;
  port: CameraPort | null;
  jumpRequest?: NoteJump;
  sceneEntry?: boolean;
  previewCameras?: readonly PreviewCamera[];
  nativeScene?: boolean;
  reviewDrawing?(view?: ReturnType<typeof guideView>): void;
  jumpToNote?(note: ShotNote): void;
  film?: FilmAdjustments;
  visibleSpan?: { current: number };
  clock?: { duration: number; playing?: boolean; seek(ms: number): void };
}

export function useShotNote({
  editableProject: project, sourceProject: source = project, camera, timeMs, aspect, port, jumpRequest,
  sceneEntry = false, previewCameras, nativeScene = false, reviewDrawing, jumpToNote, film, visibleSpan, clock
}: ShotNoteOptions) {
  const { t } = useLanguage();
  const [standalone, setStandalone] = useState(false);
  const surface = port?.noteSurface;
  const freeView = !surface || !!surface.freeView;
  const planar = source?.webScene?.cameraSpace === '2d' && source.webScene.camera !== 'page';
  const [exploring, setExploring] = useState(false);
  const [canvasPan, setCanvasPan] = useState<ShotNote['canvasPan']>();
  function panBy(dx: number, dy: number) {
    setPickAnchor(undefined);
    setCanvasPan(p => ({ x: (p?.x ?? 0) + dx, y: (p?.y ?? 0) + dy }));
  }
  function openPlane(pan?: ShotNote['canvasPan']) {
    setCanvasPan(pan);
    setExploring(!!pan);
  }
  const pickVersion = useRef(0);
  const [pickAnchor, setPickAnchor] = useState<{ frame: string; key: string; point: Point }>();
  const preview = !!previewCameras;
  const reviewing = preview || standalone;
  const [draft, setDraft] = useState<Draft>();
  const projectId = source?.projectId;
  const buffer = useMemo(() => reviewBuffer(source?.shotNotes, (revision, version, items, image, replay) =>
    window.studio.saveShotNotes(projectId!, revision, version, items, image, replay)), [projectId]);
  const { items, failed } = useSyncExternalStore(buffer.subscribe, buffer.read);
  useLayoutEffect(() => buffer.receive(source?.shotNotes), [buffer, source?.shotNotes]);
  const composerId = useId();
  // The displayed view can change freely. A mark keeps the view it was drawn in.
  const [sceneAspect, setSceneAspect] = useState<number>();
  const [lens, setLens] = useState<ShotGuide>();
  const scene = useRef<Extract<ShotGuide, { kind: 'scene' }> | undefined>(undefined);
  const [mention, setMention] = useState<false | { anchor: Range; offset: number }>(false);
  const [tool, setTool] = useState<Tool>();
  const [failureDismissed, setFailureDismissed] = useState(false);
  useEffect(() => { if (!failed) setFailureDismissed(false); }, [failed]);
  const [status, setStatus] = useState<'note.selectFailed' | 'note.saved' | 'history.conflict'>();
  const drafts = useMemo(() => new Map<string, Draft>(), [projectId]);
  const [savingNote, setSavingNote] = useState(false);
  const [closing, setClosing] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const { selected, choices, resolve, select, pending } = useReviewTargets(source, port, () => setStatus('note.selectFailed'));
  const busy = closing || pending || savingNote;
  const input = useRef<HTMLDivElement>(null);
  const caret = useRef(0);
  const restoreCaret = useRef(false);
  const frame: ShotFrame | undefined = project && camera && port ? {
    projectId: project.projectId, revision: project.revision, cameraId: camera.id,
    cameraName: camera.name, timeMs: Math.round(timeMs), aspect, shot: camera.activeShot
  } : undefined;
  const activeKey = frame ? frameKey(frame) : '';
  const live = useRef({ source, draft, frame, clock });
  useLayoutEffect(() => { live.current = { source, draft, frame, clock }; });
  const [replay, setReplay] = useState<{ time: number; draft: Draft; savedId?: string }>();
  function restoreDraft(next: Draft, time: number, savedId?: string) {
    setReplay({ time, draft: next, savedId });
  }

  const retiming = useRef<{ ms: number; from: number; key: string; id: string }>(undefined);
  const handled = useRef<typeof jumpRequest>(undefined);
  const loaded = useRef<string | undefined>(undefined);
  const targets = draft?.targets ?? [];
  const drawings = draft?.drawings ?? [];
  const existingKeys = new Set(targets.map(referenceKey));
  const editing = draft?.id;
  const stored = items.find(item => item.id === editing);
  // A text draft follows the playhead. Drawings stay with the frame they describe.
  const previousKey = loaded.current + '/' + (stored?.id ?? '');
  const portable = !!film && !!draft && !drawings.length && drafts.get(previousKey) === draft &&
    (targets.length > 0 || draft.parts.some(part => typeof part === 'string' && part.length));
  const open = reviewing && !!frame && !!draft && (loaded.current === activeKey || portable);
  const [writing, setWriting] = useState(false);
  const focusNext = useRef(false);
  const nextTool = useRef<Tool>(undefined);
  const composing = portable || open && (writing || !!stored || !!draft.range || !!draft.parts.length || !!draft.adjustments?.length);
  const pendingAdjustments = composing ? film?.pending ?? [] : [];
  useLayoutEffect(() => {
    if (!open) setWriting(false);
    if (open && nextTool.current) {
      setTool(nextTool.current);
      nextTool.current = undefined;
    }
    if (open && focusNext.current && input.current) {
      focusNext.current = false;
      input.current.focus({ preventScroll: true });
    }
  }, [open, draft]);
  const savedAdjustments = draft?.adjustments ?? [];
  const adjustments = pendingAdjustments.length
    ? [...savedAdjustments.filter(a => a.kind !== 'framing'), ...pendingAdjustments] : savedAdjustments;
  const [picked, setPicked] = useState<Set<string>>();
  const lastPick = picked && Array.from(picked).at(-1);
  const selectionPulseId = selected.find(ref => ref.kind === 'object' && referenceKey(ref) === lastPick)?.id;
  const temporary = preview ? selected.filter(ref => picked?.has(referenceKey(ref)) ||
    (!existingKeys.has(referenceKey(ref)) && !adjustments.some(a => a.kind !== 'framing' && a.objectId === ref.id))) : [];
  const viewportAspect = lens?.kind === 'scene' ? sceneAspect ?? aspect : aspect;
  const visibleMarks = (list: ShotDrawing[], original = aspect, displayed = lens) => list.filter(d => sameView(d.guide, displayed))
    .map(d => d.guide?.kind === 'scene' ? sceneMark(d.mark, d.guide.aspect ?? original, viewportAspect) : d.mark);
  const draftKey = (id?: string) => activeKey + '/' + (id ?? '');
  const range = open ? draft.range : undefined;
  const interval = frame && range ? noteInterval(frame, range.start, range.end) : undefined;
  const dirty = open && (pendingAdjustments.length > 0 || !!stored && stored.timeMs !== frame.timeMs || !!range && !interval ||
    !!stored && (interval?.startMs !== stored.startMs || interval?.endMs !== stored.endMs) ||
    JSON.stringify(draft.adjustments ?? []) !== JSON.stringify(stored?.adjustments ?? []) || (stored || draft.parts.some(p => typeof p !== 'string' || p.trim())) &&
    JSON.stringify(draft.parts) !== (draft.baseline ?? '[]'));
  const emptiedDrawing = stored && draft?.removedLastMark && !draft.parts.length && !adjustments.length;
  const canSave = dirty && (!range || !!interval) && (emptiedDrawing || adjustments.length > 0 ||
    draft.parts.some(part => typeof part !== 'string' || !!part.trim()));
  const saved = (displayed = lens) => frame && standalone && !preview ? items.flatMap(item => {
    if (item.id === editing || frameKey({ ...item, projectId: frame.projectId }) !== activeKey) return [];
    return [{ id: item.id, targets: noteReferences(item).filter(isSceneTarget),
      marks: visibleMarks(noteDrawings(item), item.aspect, displayed) }];
  }) : [];

  function showView(next?: ShotGuide) {
    if (next && !freeView) return;
    if (next?.kind === 'scene') scene.current = next;
    setLens(next);
    setStatus(undefined);
  }

  function revealDrawing(origin?: ShotGuide) {
    if (origin && !freeView) return;
    if (film) { film.review(origin && guideView(origin)); return; }
    showView(origin);
    reviewDrawing?.(origin && guideView(origin));
  }

  function activate() {
    if (busy || prompt || !frame) return;
    if (reviewing) {
      input.current?.focus();
      return;
    }
    setStandalone(true);
    showView(sceneEntry && port ? { kind: 'scene', view: port.read() } : undefined);
  }

  function chooseTool(next: Tool) {
    if (film && clock?.playing) {
      nextTool.current = next;
      clock.seek(timeMs);
      return;
    }
    if (frame && !busy) {
      if (nativeScene && !tool && port) showView({ kind: 'scene', view: port.read() });
      setTool(tool === next ? undefined : next);
    }
  }

  useLayoutEffect(() => {
    const jump = jumpRequest && handled.current !== jumpRequest && jumpRequest.projectId === projectId ? jumpRequest : undefined;
    if (!reviewing && !jump) {
      void buffer.flush();
      loaded.current = undefined;
      setTool(undefined);
      setMention(false);
      setLens(undefined);
      setDraft(undefined);
      return;
    }
    if (replay && frame && preview) {
      if (frame.timeMs !== Math.min(replay.time, clock?.duration ?? Infinity)) return;
      const next = replay.draft;
      if (planar && next.drawings.length) openPlane(next.canvasPan);
      loaded.current = activeKey;
      for (const [key, local] of drafts) if (local.id === next.id) drafts.delete(key);
      if (next.parts.length || next.range || next.adjustments?.length || replay.savedId) drafts.set(draftKey(replay.savedId), next);
      setReplay(undefined);
      setPicked(undefined);
      setTool(undefined);
      setMention(false);
      setStatus(undefined);
      setWriting(false);
      setDraft(next);
      void select(next.targets);
      const framing = next.adjustments?.find(a => a.kind === 'framing');
      if (film && freeView && next.drawings.length) revealDrawing(next.drawings[0].guide);
      else if (film && freeView && framing) film.review({ ...camera?.view, ...framing.to });
      return;
    }
    const move = retiming.current;
    retiming.current = undefined;
    if (move && !jump && frame && frame.timeMs === move.ms && draft?.id === move.id) {
      // Only an explicit time edit carries the composer to the newly sampled shot.
      loaded.current = activeKey;
      drafts.delete(move.key);
      if (dirty && !drafts.has(draftKey(stored?.id))) drafts.set(draftKey(stored?.id), draft);
      if (stored) {
        // An erased drawing still belongs to the saved frame until the user submits the edit.
        if (noteDrawings(stored).length) return;
        const { timeMs, cameraId, cameraName, shot } = frame;
        void saveTiming({ ...stored, timeMs, cameraId, cameraName, shot, startMs: undefined, endMs: undefined });
      } else if (film?.history) {
        const apply = (time: number) => {
          const current = live.current.draft;
          restoreDraft(current?.id === draft.id ? current : draft, time);
        };
        film.history.record({ time: move.from, redoTime: move.ms, kind: 'retime', label: 'history.timing', redoLocation: frame,
          undo: () => apply(move.from), redo: () => apply(move.ms) });
      }
      return;
    }
    if (!frame || !activeKey) {
      setMention(false);
      void buffer.flush();
      return;
    }
    if (loaded.current === activeKey && !jump) return;
    if (!jump && portable) {
      loaded.current = activeKey;
      drafts.delete(previousKey);
      const next = draft.range && !interval ? { ...draft, range: undefined } : draft;
      drafts.set(draftKey(stored?.id), next);
      if (next !== draft) setDraft(next);
      setPicked(undefined);
      return;
    }
    // Never reuse another live camera's drawing at the same time. Older
    // notes from deleted cameras remain reachable through timeline cues.
    const matches = items.filter(note => {
      if (Math.round(note.timeMs) !== frame.timeMs) return false;
      if (note.cameraId === frame.cameraId) return true;
      const cameras = previewCameras ?? source?.cinematography?.cameras;
      if (cameras?.some(c => c.id === note.cameraId)) return false;
      return !preview || note.id === jump?.id;
    }).reverse();
    // Time locates the picture. Only an explicit cue or list click identifies a note.
    const item = matches.find(note => note.id === jump?.id)
      ?? (preview ? undefined : matches.find(note => note.id === draft?.id) ?? matches[0]);
    if (jump) {
      if (preview && item && pendingAdjustments.length && draft && loaded.current && item.id !== editing) {
        drafts.set(loaded.current + '/' + (stored?.id ?? ''), { ...draft, adjustments });
        film?.reset();
      }
      handled.current = jump;
      if (!item && !reviewing) return;
      if (!preview) setStandalone(true);
    }
    void buffer.flush();
    const first = loaded.current === undefined;
    loaded.current = activeKey;
    const refs = item ? noteReferences(item) : first && !preview ? selected : [];
    const list = item ? noteDrawings(item).filter(d => d.mark.kind !== 'pin' || !item.reference || !!item.content) : [];
    if (preview) {
      // A change of time or camera must not switch the user's viewport.
      if (jump && list.length) revealDrawing(list.find(d => sameView(d.guide, lens))?.guide ?? list[0].guide);
    } else if (item && list.length && !list.some(d => sameView(d.guide, lens))) showView(list[0].guide);
    // Reopening a viewport must not replace the live selection with a saved comment.
    if (jump || (!preview && (refs.some(isSceneTarget) || targets.some(isSceneTarget) || selected.length || pending))) {
      void select(refs);
    }
    const parts = loadContent(item, list, refs);
    const local = preview ? drafts.get(draftKey(item?.id)) : undefined;
    if (planar && (jump || local?.drawings.length)) openPlane(local ? local.canvasPan : item?.canvasPan);
    if (local && local.drawings.length && film && freeView) {
      const savedView = local.drawings[0].guide;
      film.review(savedView && guideView(savedView));
    }
    const savedFraming = (local ?? item)?.adjustments?.find(a => a.kind === 'framing');
    if (freeView && film && savedFraming && !(local?.drawings ?? list).length && (jump || local)) {
      film.review({ ...camera?.view, ...savedFraming.to });
    }
    caret.current = 0;
    setPicked(undefined);
    setDraft(local || { canvasPan: item?.canvasPan, range: savedRange(item), adjustments: item?.adjustments, id: item?.id ?? crypto.randomUUID(), parts, baseline: JSON.stringify(parts), drawings: list, targets: refs });
    setStatus(undefined);
    setMention(false);
    setTool(undefined);
  }, [activeKey, reviewing, jumpRequest, buffer, preview, replay]);

  useEffect(() => () => { void buffer.flush(); }, [buffer]);

  function change(patch: Partial<Draft>, typing = false, clear?: (undo: boolean) => void, timingSaved = false) {
    if (!frame || !draft || closing || savingNote || loaded.current !== activeKey) return;
    const next = { ...draft, ...patch, canvasPan };
    if (typing) film?.history?.discardRedo();
    const refsChanged = patch.targets && JSON.stringify(patch.targets) !== JSON.stringify(draft.targets);
    const kind = clear ? 'clear' : refsChanged ? 'reference' : patch.drawings && patch.drawings !== draft.drawings
      ? 'drawing' : 'range' in patch && !timingSaved ? 'range' : undefined;
    if (film?.history && kind) {
      const key = draftKey(stored?.id);
      const label = kind === 'clear' ? 'history.clearDraft' : kind === 'reference' ? 'history.reference'
        : kind === 'range' ? 'history.timing' : next.drawings.length < draft.drawings.length ? 'history.removeDrawing'
        : next.drawings.length > draft.drawings.length ? 'history.draw' : 'history.editDrawing';
      const apply = (snapshot: Draft) => {
        const active = live.current.draft;
        const local = drafts.get(key);
        const current = active?.id === draft.id ? active : local?.id === draft.id ? local : draft;
        const body = current.parts.filter(part => typeof part === 'string' || !('mark' in part));
        let restored = snapshot;
        if (kind === 'drawing') {
          restored = { ...current, canvasPan: snapshot.canvasPan, drawings: snapshot.drawings, removedLastMark: snapshot.removedLastMark,
            parts: [...snapshot.drawings, ...body] };
        } else if (kind === 'range') {
          restored = { ...current, range: snapshot.range };
        } else if (kind === 'reference') {
          const text = (parts: Part[]) => parts.filter(part => typeof part === 'string').join('');
          const parts = text(body) === text(snapshot.parts) ? snapshot.parts.filter(p => typeof p === 'string' || !('mark' in p))
            : [...snapshot.targets, ...body.filter(p => typeof p === 'string')];
          restored = { ...current, targets: snapshot.targets, parts: [...current.drawings, ...parts] };
        }
        clear?.(snapshot === draft);
        restoreDraft(restored, frame.timeMs, stored?.id);
      };
      film.history.record({ kind: kind + ':' + draft.id, label, time: frame.timeMs, location: frame,
        undo: () => apply(draft), redo: () => apply(next) });
    }
    setDraft(next);
    setStatus(undefined);
    if (preview) {
      const key = draftKey(stored?.id);
      if (JSON.stringify(next.range) === JSON.stringify(savedRange(stored)) && JSON.stringify(next.parts) === (next.baseline ?? '[]') &&
          JSON.stringify(next.adjustments ?? []) === JSON.stringify(stored?.adjustments ?? [])) drafts.delete(key);
      else drafts.set(key, next);
      return;
    }
    buffer.change(frame.revision, updatedItems(next, frame), typing);
  }

  function updatedItems(next: Draft, frame: ShotFrame) {
    const current = buffer.read().items;
    const existing = current.find(item => item.id === next.id);
    const comment = next.parts.filter(part => typeof part === 'string').join('').trim();
    if (!next.adjustments?.length && !comment && !next.drawings.length && !next.targets.length) {
      return existing ? current.filter(item => item.id !== next.id) : current;
    }
    const { projectId, ...details } = frame;
    const item: ShotNote = { ...details, ...(planar && canvasPan && { canvasPan }), number: existing?.number, completed: false, ...(next.range && noteInterval(frame, next.range.start, next.range.end)), ...(next.adjustments?.length && { adjustments: next.adjustments }), id: next.id, comment,
      content: saveContent(next.parts, next.drawings, next.targets), ...drawingFields(next.drawings, capture),
      reference: next.targets.at(-1), references: next.targets.length > 1 ? next.targets : undefined };
    return existing ? current.map(old => old.id === item.id ? item : old) : [...current, item];
  }

  function addSelection() {
    if (!open || !temporary.length) return;
    if (targets.length + temporary.length > 256) return setStatus('note.selectFailed');
    const body = draft.parts.filter(part => typeof part === 'string' || !('mark' in part));
    const additions = temporary.map(ref => ({ ...ref }));
    const inserted = editContent(body, caret.current, targets, additions);
    const refs = inserted.parts.filter((part): part is SceneReference => typeof part !== 'string' && !('mark' in part));
    setWriting(true);
    setPicked(undefined);
    caret.current = inserted.caret;
    restoreCaret.current = true;
    change({ parts: [...drawings, ...inserted.parts], targets: refs });
  }

  function type(body: Part[]) {
    if (!draft) return;
    const refs = body.filter((part): part is SceneReference => typeof part !== 'string' && !('mark' in part));
    if (refs.length > 256) return setStatus('note.selectFailed');
    setPicked(undefined);
    if (refs.length !== targets.length) void select(refs);
    change({ parts: [...drawings, ...body], targets: refs }, true);
  }

  function edit(list: ShotDrawing[], refs: SceneReference[], insert?: Tag) {
    if (!draft) return;
    const body = draft.parts.filter(p => typeof p === 'string' || !('mark' in p));
    const next = refs === targets ? { parts: body, caret: caret.current }
      : editContent(body, caret.current, refs, insert && !('mark' in insert) ? insert : undefined);
    caret.current = next.caret;
    change({ drawings: list, targets: refs, parts: [...list, ...next.parts],
      removedLastMark: !!drawings.length && !list.length && !next.parts.length });
  }

  function replaceDrawing(index: number, drawing: ShotDrawing) {
    if (!draft) return;
    const list = drawings.slice();
    list[index] = drawing;
    change({ drawings: list, parts: draft.parts.map(p => p === drawings[index] ? drawing : p) });
  }

  function close() {
    void buffer.flush();
    setPrompt(true);
  }

  async function clearAll() {
    if (!source || closing) return;
    if (preview) {
      await deleteNotes(filtered.map(row => row.note.id));
      setPrompt(false);
      return;
    }
    setClosing(true);
    const cleared = await buffer.clear(source.revision);
    setPrompt(false);
    setClosing(false);
    if (!cleared) return;
    drafts.clear();
    film?.reset();
    if (targets.length) void select([]);
    setTool(undefined);
    setMention(false);
    setDraft(undefined);
    setStandalone(false);
    loaded.current = undefined;
    scene.current = undefined;
  }

  const switchNoteTool = useEffectEvent((event: KeyboardEvent) => {
    if (!open || busy || prompt || mention) return;
    const next = noteToolForKey(event);
    if (!next) return;
    event.preventDefault();
    chooseTool(next);
  });
  useEffect(() => {
    if (!reviewing) return;
    window.addEventListener('keydown', switchNoteTool);
    return () => window.removeEventListener('keydown', switchNoteTool);
  }, [reviewing]);

  const escapeReview = useEffectEvent((event: KeyboardEvent) => {
    if (!draft || !reviewing || prompt || mention || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    if ((event.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="listbox"], [role="menu"], [data-ink-text], .agent-draft-inline')) return;
    pickVersion.current++;
    if (!tool && nativeScene) return;
    if (preview && !tool) {
      // Consume this press before the preview can also reset the camera.
      if (open && (selected.length || event.repeat)) {
        event.preventDefault();
        event.stopPropagation();
        if (!busy && !event.repeat) {
          setPicked(undefined);
          void select([]);
        }
      }
      return;
    }
    if (!tool && (event.target as HTMLElement | null)?.closest?.('.framing-preview')) return;
    event.preventDefault();
    event.stopPropagation();
    if (tool) {
      const target = event.target as HTMLElement | null;
      target?.closest?.<HTMLButtonElement>('button[data-note-tool]')?.blur();
      setTool(undefined);
      return;
    }
    if (!open || busy) return;
    if (targets.length) {
      edit(drawings, []);
      void select([]);
    }
  });
  useEffect(() => {
    if (!reviewing) return;
    window.addEventListener('keydown', escapeReview, { capture: true });
    return () => window.removeEventListener('keydown', escapeReview, { capture: true });
  }, [reviewing]);

  const guide = reviewing ? lens : undefined;
  const capture = guide?.kind === 'scene' ? { ...guide, aspect: viewportAspect } : guide;
  const alternate = useMemo(() => guide && guideView(guide), [guide]);
  const view = alternate ?? camera?.view;
  function hit(point: Point, part: boolean, cameraView = view) {
    if (surface) return;
    const ref = cameraView && port?.pickShot(cameraView, viewportAspect, point);
    return ref && resolve(ref).at(part ? -1 : 0);
  }
  function pickReference(ref?: SceneReference, additive = false, keepSelected = false) {
    // Selecting a mesh never edits the draft. Only the explicit action inserts it.
    const key = ref && referenceKey(ref);
    const repeat = key && existingKeys.has(key) && !picked?.has(key);
    setPicked(key ? new Set([...(additive ? picked ?? [] : []), key]) : undefined);
    void select(ref ? [ref] : [], additive ? 'toggle' : keepSelected || repeat ? 'replace' : 'pick');
  }

  const pickFrame = surface && JSON.stringify([activeKey, canvasPan, viewportAspect, film?.view ?? view, editing]);
  const pickContext = surface && JSON.stringify([pickFrame, open, tool, savingNote, closing, selected.map(referenceKey)]);
  useLayoutEffect(() => () => { pickVersion.current++; }, [surface, pickContext]);
  function mask(cameraView: CameraView, aspect: number, parts?: string[], maxEdge?: number) {
    if (!surface) return port?.shotMask?.(cameraView, aspect, parts, maxEdge);
    return frame && surface.mask?.({ ...frame, view: cameraView, aspect }, parts, maxEdge);
  }

  function inspect(point: Point, part = false, additive = false, cameraView = view, keepSelected = false) {
    if (!surface) return pickReference(hit(point, part, cameraView), additive, keepSelected);
    if (!surface.pick || !frame || !cameraView || !pickFrame) return;
    const version = ++pickVersion.current;
    const request = { ...frame, view: cameraView, aspect: viewportAspect };
    void surface.pick(request, point).then(target => {
      if (version !== pickVersion.current) return;
      const ref = target && resolve(target).at(part ? -1 : 0);
      setPickAnchor(ref ? { frame: pickFrame, key: referenceKey(ref), point } : undefined);
      pickReference(ref, additive, keepSelected);
    }).catch(() => {
      if (version === pickVersion.current) setStatus('note.selectFailed');
    });
  }

  function insertReference(ref: SceneReference) {
    if (targets.length >= 256) return setStatus('note.selectFailed');
    const body = draft?.parts.filter(part => typeof part === 'string' || !('mark' in part)) ?? [];
    const replaced = mention ? removeBeforeCaret(body, mention.offset, '@') : undefined;
    if (mention && replaced) caret.current = mention.offset - 1;
    // Identity distinguishes repeated mentions when removing or serializing a chip.
    setPicked(undefined);
    const occurrence = { ...ref };
    const next = [...targets, occurrence];
    restoreCaret.current = true;
    const inserted = editContent(replaced ?? body, caret.current, next, occurrence);
    caret.current = inserted.caret;
    change({ parts: [...drawings, ...inserted.parts], targets: next });
    if (isSceneTarget(ref)) void select(next);
  }

  function removeReference(ref: SceneReference) {
    setPicked(undefined);
    const next = targets.filter(target => target !== ref);
    restoreCaret.current = true;
    edit(drawings, next);
    if (isSceneTarget(ref)) void select(next);
  }

  function draw(mark: Mark, origin: ShotGuide | undefined = capture) {
    if (!open || busy || tool !== mark.kind) return;
    if (film && input.current) focusNext.current = true;
    const last = drawings.at(-1);
    const list = last ? appendDrawing(drawings, mark, origin) : [...drawings, { mark, guide: origin }];
    if (list.length === drawings.length) replaceDrawing(list.length - 1, list.at(-1)!);
    else edit(list, targets, list.at(-1));
  }

  function removeDrawing(index: number) {
    const next = drawings.slice();
    next.splice(index, 1);
    edit(next, targets);
  }

  function switchView(kind: 'film' | 'scene') {
    if (busy || !port) return;
    setTool(undefined);
    if (nativeScene) scene.current = { kind: 'scene', view: port.read() };
    showView(kind === 'scene' ? scene.current ?? { kind, view: port.read() } : undefined);
  }

  const label = t('note.title');
  const entry = <Button type="button" size="sm" variant={reviewing ? 'secondary' : 'outline'}
    aria-expanded={reviewing} aria-controls={reviewing ? composerId : undefined} disabled={busy || !!prompt || !frame}
    onClick={activate}><MessagesSquare/>{label}</Button>;
  const activeTool = open ? tool : undefined;
  const viewLocked = !!film && open && drawings.length > 0;
  function clearInk() {
    if (busy) return;
    setLockHint(undefined);
    setTool(undefined);
    edit([], targets);
  }
  const timeLocked = viewLocked && dirty;
  const [lockHint, setLockHint] = useState<'view' | 'time'>();
  const showLockHint = lockHint === 'time' ? open && drawings.length > 0 : lockHint === 'view' && viewLocked && !activeTool;
  function prepareTimeChange(jumpingToNote = false) {
    if (!film) return true;
    if (timeLocked) {
      setLockHint('time');
      return false;
    }
    if (!jumpingToNote && (selected.length || pending)) {
      setPicked(undefined);
      void select([]);
    }
    return true;
  }
  useEffect(() => {
    if (!showLockHint) {
      setLockHint(undefined);
      return;
    }
    const timer = setTimeout(() => setLockHint(undefined), 4500);
    return () => clearTimeout(timer);
  }, [showLockHint, lockHint, editing]);
  const [listOpen, setListOpen] = useState(!nativeScene);
  const drawerRef = useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = useState(false);
  useLayoutEffect(() => {
    // Follow the actual drawer transition, including reversals and reduced motion.
    const slide = drawerRef.current?.getAnimations().find(animation =>
      'transitionProperty' in animation && animation.transitionProperty === 'margin-right');
    setResizing(!!slide);
    if (!slide) return;
    let active = true;
    const finish = () => { if (active) setResizing(false); };
    slide.finished.then(finish, finish);
    return () => { active = false; };
  }, [preview, listOpen]);
  // Remount on mode changes so Escape also cancels a stroke that still holds pointer capture.
  const [pulsingId, setPulsingId] = useState<string>();
  function renderLayer(cameraView = view, navigate?: (next: CameraView) => void, dragMode?: 'orbit' | 'pan' | 'locked', locateView = navigate, stopObservation?: () => void) {
    if (!open || !port || !cameraView) return;
    const panning = planar && exploring;
    if (!freeView) {
      navigate = locateView = undefined;
      dragMode = 'locked';
    }
    const { target, distance, yaw, pitch, fov, near, far, up, rectified, projectionOffset, clippingEnabled } = cameraView;
    const original = camera?.view;
    const changed = film ? !!film.view : cameraView !== original;
    const origin: ShotGuide | undefined = navigate && changed
      ? { kind: 'scene', aspect: viewportAspect, view: { target, distance, yaw, pitch, fov, near, far, up, rectified, projectionOffset, clippingEnabled } } : capture;
    const visible = drawings.filter(d => sameView(d.guide, origin));
    const selectedRef = temporary.at(-1);
    function fitTarget(ref: SceneReference, width: number, height: number) {
      const points = port?.objectPoints?.(ref.ownerId ?? ref.id);
      return cameraView && points && fitEditorSelection(cameraView, points, { width, height });
    }
    const { highlight, pick } = surface ?? {};
    return <Annotation noteId={draft.id}
      hoverPick={frame && highlight && pick ? point =>
        pick({ ...frame, view: cameraView, aspect: viewportAspect }, point, true) : undefined}
      highlightObject={frame && highlight ? id => highlight(frame.cameraId, id) : undefined}
      panOnly={panning} panCanvas={panning ? panBy : undefined}
      blocked={(navigate || panning) && viewLocked ? () => setLockHint('view') : undefined}
      inkLock={(freeView || planar) && viewLocked ? {
        hint: t('preview.inkLockHint'), entry: t('preview.enterFreeView'), clearLabel: t('preview.clearInk'),
        clear: busy ? undefined : clearInk
      } : undefined}
      addToNote={selectedRef && !activeTool && !busy ? {
        anchor: pickAnchor && pickAnchor.frame === pickFrame && pickAnchor.key === referenceKey(selectedRef)
          ? pickAnchor.point : undefined,
        target: selectedRef, label: t('note.title'), hint: t('note.addToNote'), confirm: () => {
          stopObservation?.();
          addSelection();
        },
        observing: !!stopObservation,
        locateLabel: t('preview.observe'), observingLabel: t('preview.observing'),
        locateHint: stopObservation && t('preview.stopOrbit'),
        locate: locateView && (!surface || !!port.objectPoints) ? (width, height) => {
          if (stopObservation) return stopObservation();
          if (viewLocked) return;
          const next = fitTarget(selectedRef, width, height);
          if (next) locateView(next);
        } : undefined
      } : undefined}
      eraseTarget={activeTool === 'eraser' && !busy ? (target, frame) => {
        const key = referenceKey(target);
        setPicked(undefined);
        if (frame) {
          const remaining = targets.filter(ref => referenceKey(ref) !== key);
          if (remaining.length !== targets.length) edit(drawings, remaining);
        }
        if (selected.some(ref => referenceKey(ref) === key)) {
          void select(selected.filter(ref => referenceKey(ref) !== key));
        }
      } : undefined}
      resizing={resizing} pulsingId={pulsingId} dragMode={panning ? 'pan' : dragMode} key={activeKey + ':' + frame?.revision + (activeTool ?? '') + (navigate ? 'free' : guide?.kind === 'scene' ? 'scene' : JSON.stringify(guide))}
      aspect={viewportAspect} tool={activeTool} textLabel={t('note.typeHint')} exitKey={t('shortcuts.keyEsc')} exitLabel={showLockHint ? '' : t('note.exitTool')}
      exitTool={() => setTool(undefined)} zoomBounds={port.zoomBounds}
      scene={panning || navigate ? cameraView : guide?.kind === 'scene' ? guide.view : undefined}
      pivot={navigate ? point => {
        if (surface) return cameraView.target;
        const ref = hit(point, false, cameraView);
        const center = ref && port.objectPoints?.(ref.id)?.at(-1);
        return center ?? (ref ? port.shotPivot?.(cameraView, viewportAspect, point) :
          port.shotPivot?.(cameraView, viewportAspect, { x: .5, y: .5 }, true)) ?? cameraView.target;
      } : undefined}
      navigate={navigate ?? (next => { if (!activeTool) showView({ kind: 'scene', view: next }); })}
      locate={navigate && dragMode !== 'locked' && !closing && !savingNote && !activeTool ? (point, width, height) => {
        const ref = hit(point, false, cameraView);
        if (!ref) return;
        const next = fitTarget(ref, width, height);
        if (next) {
          pickReference(ref, false, true);
          navigate(next);
        }
      } : undefined}
      inspect={preview && !activeTool ? (point, part, additive) => inspect(point, part, additive, cameraView, !!navigate) : undefined}
      referenced={targets.filter(isSceneTarget)}
      snapshot={(parts, maxEdge) => mask(cameraView, viewportAspect, parts, maxEdge)} selected={preview ? selected : targets.filter(isSceneTarget)}
      describe={(ref, part) => resolve(ref).at(part ? -1 : 0)} saved={saved(origin)}
      erase={(visibleIndex, stroke) => {
        if (activeTool !== 'eraser' || busy) return;
        const drawing = visible[visibleIndex];
        if (!drawing) return;
        const i = drawings.indexOf(drawing);
        const { mark } = drawing;
        if (mark.kind === 'brush' && stroke !== undefined && mark.strokes.length > 1) {
          const strokes = mark.strokes.filter((_, j) => j !== stroke);
          replaceDrawing(i, { ...drawing, mark: { ...mark, strokes, from: strokes[0][0] } });
        } else removeDrawing(i);
      }}
      marks={visibleMarks(drawings, aspect, origin)} commit={mark => draw(mark, origin)}/>;
  }
  const layer = renderLayer();
  const plane = planar && preview ? {
    canvasPan, exploring, showControls: open && !busy && !clock?.playing && !activeTool && !viewLocked,
    enter: () => setExploring(true), reset: () => setCanvasPan(undefined), leave: () => openPlane()
  } : undefined;
  function explore(cameraView: CameraView, navigate: (next: CameraView) => void, dragMode: 'orbit' | 'pan' | 'locked' = 'orbit', locateView = navigate, stopObservation?: () => void) {
    return renderLayer(cameraView, navigate, dragMode, locateView, stopObservation);
  }
  const lockToast = showLockHint && <WindowToast onClose={() => setLockHint(undefined)}>
    {t(lockHint === 'view' ? 'preview.inkLocked' : 'note.timeLocked')}
    <Button type="button" size="xs" variant="ghost" disabled={busy}
      className="pointer-events-auto ml-2 underline underline-offset-4 hover:bg-current/15 hover:text-current"
      onClick={clearInk}>{t('preview.clearInk')}</Button>
  </WindowToast>;
  const viewLabels = { film: 'note.film', scene: 'note.scene' } as const;
  const hints = { film: 'note.objectHint', scene: 'note.sceneHint' } as const;

  const filmSelection = {
    overlay: !resizing && port && view && selected.length > 0 && <FilmSelectionMask
      key={JSON.stringify([timeMs, source?.revision, aspect, view])} selected={selected}
      snapshot={() => mask(view, aspect)}/>,
    click(canvas: HTMLCanvasElement, event: React.PointerEvent<HTMLCanvasElement>) {
      const bounds = canvas.getBoundingClientRect();
      const point = picturePoint(pictureRect(bounds.width, bounds.height, aspect),
        event.clientX - bounds.left, event.clientY - bounds.top);
      if (point) inspect(point, event.altKey, event.shiftKey || event.metaKey, surface ? film?.view ?? view : view);
    },
    clear: () => { pickVersion.current++; void select([]); }
  };
  const viewSwitch = freeView && <div className="shot-note-toolbar flex shrink-0 items-center gap-0.5 rounded-full border p-1"
    role="group" aria-label={t('preview.viewMode')}>
    {(['film', 'scene'] as const).map(kind => {
      const active = (guide ? 'scene' : 'film') === kind;
      return <ViewportTooltip key={kind} label={t(hints[kind])}>
        <Button size="xs" variant={active ? 'default' : 'ghost'} aria-pressed={active} disabled={busy}
          onClick={() => switchView(kind)}>{t(viewLabels[kind])}</Button>
      </ViewportTooltip>;
    })}
  </div>;
  function renderTag(tag: Tag) {
    if ('mark' in tag) return null;
    return <Button size="xs" disabled={busy} variant="ghost" tabIndex={-1}
      className="rounded-full border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 hover:text-blue-800 dark:bg-blue-950 dark:text-blue-200 dark:hover:bg-blue-900"
      aria-label={t('note.unmention', { name: tag.name })} onPointerDown={e => e.preventDefault()}
      onClick={() => removeReference(tag)}><span className="max-w-36 truncate">@{tag.name}</span><X/></Button>;
  }

  const header = reviewing && <header className="flex min-w-0 shrink-0 items-center gap-3 border-b bg-card px-3 py-2 text-xs">
    {viewSwitch}
    {failed ? <span role="alert" className="text-destructive">{t('note.saveFailed')}</span>
      : status ? <span role="status" className="text-muted-foreground">{t(status)}</span>
      : <span className="min-w-0 flex-1 truncate text-muted-foreground" title={t('note.agentHint')}>{t('note.agentHint')}</span>}
    <div className="ml-auto flex shrink-0 items-center gap-2">
      <ShortcutPanel reviewing/>
      <Button type="button" variant="outline" size="sm" aria-label={t('note.close')} disabled={busy} onClick={close}>
        <X/>{t('note.close')}
      </Button>
    </div>
  </header>;
  const listLabel = t('note.list', { count: items.length });
  const panelId = useId();
  const [filter, setFilter] = useState<'pending' | 'completed' | 'all'>('pending');
  useLayoutEffect(() => { setFilter('pending'); }, [projectId]);
  const completedCount = items.filter(item => item.completed).length;
  const numbered = useMemo(() => numberedNotes(items), [items]);
  const filtered = numbered.filter(({ note: item }) => filter === 'all' || !!item.completed === (filter === 'completed'));
  const clearLabel = t(filter === 'pending' ? 'note.clearPending' : filter === 'completed' ? 'note.clearCompleted' : 'note.clearAll');
  // A persisted command moves between stacks only after the versioned write succeeds.
  function recordNotes(before: ShotNote[], id: string, label: Message, savedDraft?: Draft) {
    if (!film?.history || !source) return;
    const after = buffer.read().items;
    const patch = notePatch(before, after);
    const old = before.find(item => item.id === id);
    const saved = after.find(item => item.id === id);
    const anchor = old ?? saved;
    if (!patch || !anchor) return;
    const originalRevision = source.revision;
    const time = (item: ShotNote) => Math.min(item.timeMs, live.current.clock?.duration ?? Infinity);
    const apply = async (undo: boolean) => {
      const current = live.current.source;
      if (!current || current.projectId !== projectId) return false;
      const rows = patch(buffer.read().items, undo);
      if (!rows) {
        setStatus('history.conflict');
        return false;
      }
      setSavingNote(true);
      try {
        if (!await buffer.commit(current.revision, rows, undefined, true)) return false;
        if (live.current.source?.projectId !== projectId) return false;
        setStatus(undefined);
        const item = undo ? old : saved;
        const active = live.current.draft;
        if (undo && !old && saved && savedDraft && current.revision === originalRevision) {
          film.restoreView?.();
          restoreDraft(savedDraft, time(saved));
        } else if (!undo && !old && saved && active?.id === id) {
          for (const [key, local] of drafts) if (local.id === id) drafts.delete(key);
          film.reset();
          restoreDraft(blankDraft(), time(saved));
        } else if (item && (old && saved || !active?.parts.length || active.id === id)) {
          const drawings = noteDrawings(item);
          const targets = noteReferences(item);
          const parts = loadContent(item, drawings, targets);
          const timingOnly = label === 'history.timing' && active?.id === id;
          const restored = timingOnly ? { ...active, range: savedRange(item) }
            : { id, canvasPan: item.canvasPan, drawings, targets, parts, baseline: JSON.stringify(parts), range: savedRange(item), adjustments: item.adjustments };
          restoreDraft(restored, time(item), id);
        } else if (!item && active && !rows.some(row => row.id === active.id) &&
            (active.id === id || before.some(row => row.id === active.id))) {
          for (const [key, local] of drafts) if (local.id === active.id) drafts.delete(key);
          film.reset();
          restoreDraft(blankDraft(), time(anchor));
        }
        return true;
      } finally {
        setSavingNote(false);
      }
    };
    film.history.record({ kind: 'notes', label, persisted: true, time: time(old ?? anchor),
      redoTime: time(saved ?? anchor), location: old ?? anchor, redoLocation: saved ?? anchor,
      undo: () => apply(true), redo: () => apply(false) });
  }
  async function deleteNotes(ids: string[]) {
    if (!source || busy || !ids.length) return;
    const removed = new Set(ids);
    setSavingNote(true);
    try {
      const ok = await buffer.commit(source.revision, items.filter(row => !removed.has(row.id)));
      if (!ok) return;
      recordNotes(items, ids[0], ids.length > 1 ? 'note.clear' : 'note.delete');
      for (const [key, local] of drafts) if (removed.has(local.id)) drafts.delete(key);
      if (stored && removed.has(stored.id) && loaded.current === activeKey) discardEdit();
    } finally {
      setSavingNote(false);
    }
  }
  useLayoutEffect(() => { setListOpen(!nativeScene); }, [projectId, nativeScene]);
  const noteList = preview && !listOpen && <Button type="button" variant="outline" size="sm"
    className="absolute inset-y-0 right-full z-40 my-auto h-fit min-w-8 flex-col transition-[padding-right,box-shadow,background-color] duration-150 ease-out motion-reduce:transition-none active:not-aria-[haspopup]:translate-y-0 gap-1 rounded-l-xl rounded-r-none border-r-0 bg-card px-1.5 py-2 text-xs tabular-nums shadow-sm hover:pr-4 hover:shadow-md focus-visible:pr-4" aria-label={listLabel} title={listLabel}
    aria-expanded={false} onClick={() => setListOpen(true)}>
    <MessagesSquare aria-hidden="true"/>
    <span aria-hidden="true" className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-bold tabular-nums ${items.length ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-200' : 'bg-muted text-muted-foreground'}`}>
      {items.length}
    </span>
  </Button>;
  const [copyStatus, setCopyStatus] = useState<'note.promptCopied' | 'note.promptFailed'>();
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(undefined), 2400);
    return () => clearTimeout(timer);
  }, [copyStatus]);
  async function copyNotePrompt() {
    try {
      if (!source?.projectId || live.current.source?.projectId !== source.projectId) {
        setCopyStatus('note.promptFailed');
        return;
      }
      const prompt = t('note.readPrompt', { name: JSON.stringify(source.name), projectId: source.projectId });
      await navigator.clipboard.writeText(prompt);
      if (live.current.source?.projectId !== source.projectId) return;
      setCopyStatus('note.promptCopied');
    } catch {
      setCopyStatus('note.promptFailed');
    }
  }
  const panel = preview && <aside id={panelId} inert={!listOpen} aria-label={listLabel}
    className="flex min-h-0 w-full min-w-0 flex-col border-l bg-card text-card-foreground">
    <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
      <h3 className="text-sm font-semibold">{listLabel}</h3>
      <ViewportTooltip label={t('common.close')}>
        <Button size="icon-xs" variant="ghost" aria-label={t('common.close')} onClick={() => setListOpen(false)}><X/></Button>
      </ViewportTooltip>
    </div>
    <div role="group" aria-label={listLabel} className="mx-3 mb-2 flex shrink-0 rounded-full bg-muted p-0.5">
      {(['pending', 'completed', 'all'] as const).map(key => {
        const count = key === 'all' ? items.length : key === 'completed' ? completedCount : items.length - completedCount;
        return <Button key={key} size="xs" variant="ghost" aria-pressed={filter === key}
          className="min-w-0 flex-1 gap-1 rounded-full px-1 text-xs aria-pressed:bg-card aria-pressed:shadow-sm"
          onClick={() => setFilter(key)}>
          <span className="truncate">{t(`note.${key}`)}</span>
          <span className="text-[11px] text-muted-foreground tabular-nums">{count}</span>
        </Button>;
      })}
    </div>
    {!items.length ? <div className="min-h-0 overflow-y-auto border-t px-4 py-5">
      <svg aria-hidden="true" viewBox="0 0 280 108" className="mb-3 block w-full text-muted-foreground">
        <defs>
          <radialGradient id={composerId + '-aura'}>
            <stop stopColor="#60acff" stopOpacity=".46"/>
            <stop offset=".58" stopColor="#60acff" stopOpacity=".15"/>
            <stop offset="1" stopColor="#60acff" stopOpacity="0"/>
          </radialGradient>
          <linearGradient id={composerId + '-trace'} x2="1" y2=".4">
            <stop stopColor="#79baff"/>
            <stop offset=".55" stopColor="#2486f9"/>
            <stop offset="1" stopColor="#69b2ff"/>
          </linearGradient>
        </defs>
        <ellipse cx="140" cy="54" rx="122" ry="54" fill={'url(#' + composerId + '-aura)'}/>
        <g fill="var(--card)" stroke="currentColor" strokeOpacity=".35" strokeWidth=".7">
          <rect x="78" y="22" width="94" height="58" rx="7" opacity=".32"/>
          <rect x="86" y="26" width="94" height="58" rx="7" opacity=".5"/>
          <rect x="94" y="30" width="94" height="58" rx="7" fillOpacity=".72"/>
        </g>
        <g fill="none" stroke={'url(#' + composerId + '-trace)'} strokeWidth=".75">
          {Array.from({ length: 14 }, (_, i) => <path key={i} opacity={.35 + i * .04}
            d={`M101 ${65 - i * .55} C121 ${80 - i * 2.4} 127 ${35 + i * 3} 143 ${45 + i * 2} S166 ${83 - i * 3} 181 ${56 + i * .65}`}/>)}
        </g>
        <g fill="none" strokeLinecap="round">
          <path d="M114 39H106V47M168 39H176V47M106 71V79H114M176 71V79H168" stroke="currentColor" strokeOpacity=".5"/>
          <path d="M148 52 175 18H204" stroke="#428ff5" strokeWidth="1.2"/>
          <circle cx="148" cy="52" r="8" stroke="#428ff5" strokeOpacity=".4"/>
          <circle cx="148" cy="52" r="4" fill="#2082fa" stroke="white" strokeWidth="1.5"/>
        </g>
        <path d="M208 8Q209 17 218 18Q209 19 208 28Q207 19 198 18Q207 17 208 8" fill={'url(#' + composerId + '-trace)'}/>
      </svg>
      <h4 className="text-sm font-semibold">{t('note.empty')}</h4>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">{t('note.emptyHint')}</p>
    </div> : !filtered.length ? <p className="px-4 py-3 text-xs text-muted-foreground">
      {t(filter === 'completed' ? 'note.noCompleted' : 'note.noPending')}
    </p> :
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t p-2">
        {filtered.map(({ note: item, number }) => {
          const summary = noteSummary(item, t);
          const action = t('note.delete');
          return <div key={item.id} className="relative">
            <Button type="button" variant="ghost" disabled={busy || !jumpToNote}
              className="relative h-auto w-full flex-col items-start gap-1.5 rounded-lg py-2.5 pr-10 pl-3 text-left text-xs font-normal whitespace-normal aria-pressed:bg-blue-50 aria-pressed:before:absolute aria-pressed:before:inset-y-2 aria-pressed:before:left-0 aria-pressed:before:w-[3px] aria-pressed:before:rounded-full aria-pressed:before:bg-blue-600 dark:aria-pressed:bg-blue-500/15"
              aria-pressed={open && item.id === editing} onClick={() => {
                void buffer.flush();
                setTool(undefined);
                jumpToNote?.(item);
              }}>
              <span className="flex w-full items-center gap-2">
                <span className="note-number">{'#' + number}</span>
                <span className={noteTimeLabel}>{item.startMs !== undefined && item.endMs !== undefined ? formatTimelineTime(item.startMs) + ' – ' + formatTimelineTime(item.endMs) : formatTimelineTime(item.timeMs)}</span>
                <span className="truncate text-muted-foreground">{item.shot?.name || item.cameraName}</span>
              </span>
              <span className="line-clamp-3 w-full leading-5 wrap-anywhere" title={summary}>{summary}</span>
            </Button>
            <ViewportTooltip label={action}>
              <Button type="button" variant="ghost" size="icon-xs" className="absolute top-2 right-2 rounded-full text-muted-foreground hover:text-destructive"
                aria-label={action} disabled={busy || !source} onClick={() => deleteNotes([item.id])}>
                <Trash2/>
              </Button>
            </ViewportTooltip>
          </div>;
        })}
      </div>}
    {(filter === 'pending' || filtered.length > 0) && <div className="mt-auto flex shrink-0 items-center justify-end gap-1 border-t p-2">
      {filter === 'pending' && <Button type="button" variant="ghost" size="sm"
        className="h-auto min-h-8 min-w-0 max-w-full flex-auto cursor-pointer gap-1 px-1 py-1 text-xs whitespace-normal text-foreground"
        aria-label={t('note.copyReadPrompt')} title={t(copyStatus ?? 'note.copyReadPrompt')} onClick={copyNotePrompt}>
        {copyStatus === 'note.promptCopied' ? <CircleCheck/> : <Copy/>}
        <span className="min-w-0 wrap-anywhere" aria-live="polite">{t(copyStatus ?? 'note.copyReadPrompt')}</span>
      </Button>}
      {filtered.length > 0 && <ViewportTooltip label={clearLabel}>
        <Button type="button" variant="ghost" size="icon-sm"
          className="shrink-0 cursor-pointer text-destructive hover:bg-destructive/10 hover:text-destructive"
          aria-label={clearLabel} disabled={busy} onClick={close}>
          <Trash2 aria-hidden="true"/>
        </Button>
      </ViewportTooltip>}
    </div>}
  </aside>;
  function resumeNewNote() {
    setWriting(false);
    setPicked(undefined);
    caret.current = 0;
    const next = drafts.get(draftKey()) ?? blankDraft();
    setTool(undefined);
    setMention(false);
    if (planar && next.drawings.length) openPlane(next.canvasPan);
    if (next.drawings.length && film && freeView) {
      const savedView = next.drawings[0].guide;
      film.review(savedView && guideView(savedView));
    }
    setDraft(next);
  }
  function discardEdit() {
    if (busy || !stored) return;
    drafts.delete(draftKey(stored.id));
    film?.reset();
    setStatus(undefined);
    resumeNewNote();
    if (selected.length) void select([]);
  }
  async function commitDraft(next: Draft) {
    if (!frame || busy) return;
    setSavingNote(true);
    setTool(undefined);
    const before = buffer.read().items;
    const items = updatedItems(next, frame);
    const image = preview && items.some(item => item.id === next.id)
      ? await captureNoteImage({ ...frame, view: film?.view ?? view }, next.id, next.drawings.length, surface).catch(() => undefined) : undefined;
    if (before !== buffer.read().items) {
      setSavingNote(false);
      setStatus('history.conflict');
      return;
    }
    const ok = await buffer.commit(frame.revision, items, image);
    setSavingNote(false);
    if (!ok) return;
    recordNotes(before, next.id, !stored ? 'note.saveBrief' : emptiedDrawing ? 'note.delete' : 'note.update', draft);
    film?.saved();
    drafts.delete(draftKey(stored?.id));
    if (loaded.current !== activeKey) return;
    if (preview) {
      if (selected.length) void select([]);
      resumeNewNote();
    } else setDraft(current => current?.id === next.id ? { ...next, baseline: JSON.stringify(next.parts) } : current);
    if (loaded.current === activeKey && (next.parts.length || next.adjustments?.length)) setStatus('note.saved');
  }
  function saveCurrent() {
    if (!open || !canSave || busy) return;
    return commitDraft({ ...draft, adjustments });
  }
  function clearCurrent() {
    if (!open || busy) return;
    setWriting(false);
    setPicked(undefined);
    caret.current = 0;
    setTool(undefined);
    setMention(false);
    const empty = { ...draft, removedLastMark: false, range: undefined, adjustments: undefined, parts: [], targets: [], drawings: [] };
    if (film?.history) change(empty, false, film.clearDraft());
    else {
      film?.reset();
      change(empty);
    }
    if (selected.length) void select([]);
  }
  useEffect(() => {
    if (status !== 'note.saved') return;
    const timer = setTimeout(() => setStatus(undefined), 1600);
    return () => clearTimeout(timer);
  }, [status]);
  async function saveTiming(next: ShotNote) {
    if (!frame) return;
    const before = buffer.read().items;
    const original = before.find(item => item.id === next.id);
    if (!original || (original.timeMs === next.timeMs && original.startMs === next.startMs && original.endMs === next.endMs)) return;
    setSavingNote(true);
    const updated = { ...next, completed: false };
    if (await buffer.commit(frame.revision, before.map(item => item.id === next.id ? updated : item))) {
      recordNotes(before, next.id, 'history.timing');
    }
    setSavingNote(false);
  }
  const shot = frame?.shot;
  function toggleRange() {
    if (range) return change({ range: undefined });
    if (!shot || !frame) return;
    const start = Math.max(Math.ceil(shot.start), Math.min(frame.timeMs, Math.floor(shot.end) - 1));
    const end = Math.min(Math.floor(shot.end), start + Math.max(1, Math.min(5000, Math.round((visibleSpan?.current || shot.end - shot.start) / 3))));
    change({ range: { start: String(start / 1000), end: String(end / 1000) } });
  }
  const [lastHint, setLastHint] = useState<'object' | 'draw' | 'range' | 'view'>();
  const selectedKey = selected.map(referenceKey).join(',');
  useLayoutEffect(() => {
    if (selectedKey) setLastHint('object');
  }, [selectedKey]);
  useLayoutEffect(() => {
    if (exploring) setLastHint('view');
  }, [exploring, film?.view]);
  useLayoutEffect(() => {
    if (range) setLastHint('range');
  }, [!!range]);
  useLayoutEffect(() => {
    if (drawings.length) setLastHint('draw');
  }, [drawings.length]);
  const hasObject = temporary.length + targets.length > 0;
  const context = lastHint === 'object' && hasObject ? 'object' :
    lastHint === 'range' && range ? 'range' : lastHint === 'view' && exploring ? 'view' :
    drawings.length ? 'draw' : range ? 'range' : exploring ? 'view' : hasObject ? 'object' : 'idle';
  const editingSaved = preview && open && numbered.find(entry => entry.note === stored);
  const saveLabel = t(emptiedDrawing ? 'note.delete' : editingSaved ? 'note.update' : preview ? 'note.saveBrief' : 'note.saveCurrent');
  const exitLabel = t(editingSaved ? 'note.closeEdit' : 'note.close');
  const exitEdit = <Button type="button" size="icon-xs" variant="ghost" className="ml-auto rounded-full"
    aria-label={exitLabel} disabled={!open || busy}
    onClick={!editingSaved ? clearCurrent : dirty ? undefined : discardEdit}><X/></Button>;
  const composer = reviewing && <div ref={measureComposer} id={composerId} aria-label={label} role="group"
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setWriting(false);
    }}
    data-progressive={film ? true : undefined} data-compact={film && !composing || undefined}
    className="shot-note-composer mx-auto w-[min(760px,calc(100%-24px))] min-w-0 shrink-0 rounded-[14px] border bg-card p-1.5 text-xs shadow-lg">
    {preview && <div inert={!!film && !composing} className="composer-details flex h-8 items-center gap-3 pr-1 pl-3 tabular-nums">
      <span aria-live="polite" className={editingSaved ? 'font-semibold text-muted-foreground' : 'font-medium text-muted-foreground'}>
        {editingSaved ? <span className="inline-flex items-center gap-1.5">
          {t('note.editing')} <span className="note-number">{'#' + editingSaved.number}</span>
        </span> : t('note.creating')}
      </span>
      <span aria-hidden="true" className="h-3 w-px bg-border"/>
      {range ? <div className="flex items-center gap-1">
        {(['start', 'end'] as const).map(key => <span key={key} className="flex items-center gap-1">
          {key === 'end' && '–'}
          <NoteTimeField disabled={busy || !open} ms={Math.round(Number(range[key]) * 1000)}
            min={key === 'start' ? Math.ceil(shot?.start ?? 0) : Math.round(Number(range.start) * 1000) + 1}
            max={key === 'end' ? Math.floor(Math.min(shot?.end ?? 0, clock?.duration ?? Infinity)) : Math.round(Number(range.end) * 1000) - 1}
            aria-label={t(key === 'start' ? 'note.start' : 'note.end')}
            commit={ms => {
              const next = { ...range, [key]: String(ms / 1000) };
              const timing = frame && noteInterval(frame, next.start, next.end);
              change({ range: next }, false, undefined, !!stored && !!timing);
              if (stored && timing) void saveTiming({ ...stored, ...timing });
            }}/>
        </span>)}
      </div> : <NoteTimeField key={editing} aria-label={t('timeline.playhead')} ms={Math.round(timeMs)}
        min={0} max={Math.round(clock?.duration ?? timeMs)} disabled={busy || !open || !clock}
        commit={ms => {
          if (!open || !clock || ms === frame.timeMs) return;
          // Browsing may leave a saved note, but retiming must never move its ink.
          if (drawings.length) return setLockHint('time');
          if (!prepareTimeChange()) return;
          retiming.current = { ms, from: frame.timeMs, key: draftKey(stored?.id), id: draft.id };
          clock.seek(ms);
        }}/>}
      <label className="flex cursor-pointer items-center gap-1.5">
        <Switch size="sm" className="data-checked:border-blue-600 data-checked:bg-blue-600" aria-label={t('note.rangeToggle')} checked={!!range} onCheckedChange={toggleRange}
          disabled={busy || !open || (!range && (!shot || Math.floor(shot.end) <= Math.ceil(shot.start)))}/>
        {t('note.rangeToggle')}
      </label>
      {range && !interval && <span role="alert" className="truncate text-destructive">{t('note.invalidRange')}</span>}
      {editingSaved && dirty ? <Popover key={`close-${editingSaved.note.id}`}>
        <ViewportTooltip label={exitLabel}><PopoverTrigger render={exitEdit}/></ViewportTooltip>
        <PopoverContent side="top" align="end" className="w-52 gap-3 rounded-xl p-3">
          <p className="text-sm font-medium">{t('note.saveChanges')}</p>
          <div className="flex justify-end gap-1">
            <Button size="sm" variant="ghost" className="rounded-full text-xs" disabled={busy}
              onClick={discardEdit}>{t('preview.discardChanges')}</Button>
            <Button variant="brand" size="sm" className="rounded-full text-xs" disabled={busy || !canSave}
              onClick={saveCurrent}>{t('note.saveCurrent')}</Button>
          </div>
        </PopoverContent>
      </Popover> : <ViewportTooltip label={exitLabel}>{exitEdit}</ViewportTooltip>}
    </div>}
    <div className="flex min-w-0 items-center gap-1" role="toolbar" aria-label={label}>
    <NoteComposerTools choices={choices} targets={targets} mention={mention && mention.anchor} open={setMention}
      insert={insertReference} tool={activeTool} choose={chooseTool} disabled={(!open && !(film && clock?.playing)) || busy}>
      <div className="flex min-w-0 flex-1 items-center gap-1" onKeyDown={e => e.stopPropagation()}>
        {/* Keep the hint mounted while the playhead switches between frame drafts. */}
        {open || portable || (film && !clock?.playing) ? <InlineNote key={film ? stored?.id : draft?.id}
          input={input} caret={caret} restoreCaret={restoreCaret} renderTag={renderTag} parts={open || portable ? draft.parts : []} disabled={!open || closing || savingNote}
          context={film ? context : undefined} save={canSave && !busy ? saveCurrent : undefined}
          focus={() => setWriting(true)} change={type} mention={anchor => setMention({ anchor, offset: caret.current })} blur={() => void buffer.flush()}/>
          : film && clock?.playing ? <button type="button" aria-label={t('note.remark')}
            className="h-9 min-w-0 flex-1 px-2 text-left" onClick={() => {
              focusNext.current = true;
              clock.seek(timeMs);
            }}><NoteHint context="playing"/></button>
          : <div className="h-9 min-w-0 truncate px-2 py-1.5 leading-6 text-muted-foreground opacity-50">
            {t('note.instruction')}
          </div>}
      </div>
    </NoteComposerTools>
    <div hidden={!!film && !composing} className="flex shrink-0 items-center gap-1">
      <ViewportTooltip label={saveLabel}>
        <Button type="button" size="icon-sm" variant={emptiedDrawing ? "destructive" : "brand"} className="rounded-full" aria-label={saveLabel}
          disabled={busy || !canSave} onClick={saveCurrent}>{emptiedDrawing ? <Trash2/> : <ArrowRight strokeWidth={2.5}/>}</Button>
      </ViewportTooltip>
    </div>
    </div>
  </div>;
  const dialog = prompt && <Dialog open onOpenChange={value => { if (!value && !closing) setPrompt(false); }}>
    <DialogContent showCloseButton={false}>
      <DialogTitle>{preview ? clearLabel : t('note.exit')}</DialogTitle>
      <DialogDescription>{t(preview ? 'note.clearHint' : 'note.exitHint', { count: preview ? filtered.length : items.length })}</DialogDescription>
      <DialogFooter>
        <Button variant="outline" disabled={closing} onClick={() => setPrompt(false)}>{t('note.cancel')}</Button>
        <Button variant="destructive" disabled={closing || savingNote || (preview && !filtered.length)} onClick={() => void clearAll()}>{preview ? clearLabel : t('note.clearExit')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
  return { open, reviewing, historyBusy: busy || prompt || !!replay, savingNote, entry, header, composer, panel, drawerRef, panelOpen: preview && listOpen, noteList, interval, layer, alternate, dialog, items, viewSwitch, switchView,
    viewLocked, lockToast, prepareTimeChange, setPulsingId, selectionPulseId,
    filmSelection, explore, setExploring, plane,
    resetTool: () => setTool(undefined),
    syncScene: () => { if (port) showView({ kind: 'scene', view: port.read() }); },
    viewportAspect, setSceneAspect, activeTool, flush: buffer.flush,
    saved: !failed && status === 'note.saved',
    dismissAlert: () => {
      if (failed) setFailureDismissed(true);
      setStatus(undefined);
    },
    alert: failed && !failureDismissed ? t('note.saveFailed') : status ? t(status) : undefined,
    feedback: failed ? t('note.saveFailed') : status ? t(status) : t('note.agentHint'),
    resetView: () => { if (planar) openPlane(); showView(undefined); },
    activeNote: preview ? (open ? stored?.id : undefined) : editing };
}
