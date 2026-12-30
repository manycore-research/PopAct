import { useReferencePreview } from './agent-reference-picker';
import type { CameraPort } from '../preview/shot-preview';
import { Popover } from '@base-ui/react/popover';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { Send, X } from 'lucide-react';
import type { DisplayedProject } from '../../shared/project';
import { useLanguage } from '../i18n/language';
import { Button } from '../components/ui/button';
import { AgentConnectionBar } from './agent-connection-bar';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { useAgentConnections } from './use-agent-connections';
import { readPreference, removePreference, savePreference } from '../lib/preferences';
import { ownerKey, readDraft, referenceKey, referencePath, referenceToken, resolvePartReference, restoreDraft, sceneReferences, serializeDraft, type AssetPartNames, type SceneReference } from './agent-references';

const emptyPartNames: AssetPartNames = new Map();
const emptyParts = { subscribe: () => () => {}, getSnapshot: () => emptyPartNames };

export const AgentDraftPanel = memo(function AgentDraftPanel({ project, pickScene, referenceParts = emptyParts, pickingPaused }: {
  project: DisplayedProject;
  pickScene?: CameraPort['pickReference'];
  referenceParts?: CameraPort['referenceParts'];
  pickingPaused: boolean;
}) {
  const { t } = useLanguage();
  const connections = useAgentConnections();
  const key = 'studio.agentDraft.' + project.projectId;
  const [initial] = useState(() => restoreDraft(readPreference(key)));
  const [agentName, setAgentName] = useState<string>();
  const activeAgent = connections?.find(connection => connection.name === agentName && connection.state === 'connected');
  const open = !!activeAgent;
  const draftId = useId();
  const [previewArmed, setPreviewArmed] = useState(false);
  const [content, setContent] = useState(initial);
  const [query, setQuery] = useState<string>();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'copied' | 'codexRequested' | 'failed' | 'limit' | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const caret = useRef<Range | null>(null);
  const mention = useRef<Range | null>(null);
  const pending = useRef<{ token: HTMLElement; space: Text } | null>(null);
  const composing = useRef(false);
  const draftVersion = useRef(0);
  const sendRequest = useRef<symbol>(undefined);
  const { modeling, island, boxes, assetInstances, webScene, cinematography } = project;
  const choices = useMemo(() => sceneReferences({ modeling, island, boxes, assetInstances, webScene, cinematography }, t),
    [modeling, island, boxes, assetInstances, webScene, cinematography, t]);
  const results = useMemo(() => {
    const term = query?.toLocaleLowerCase() ?? '';
    return choices.filter(r => r.name.toLocaleLowerCase().includes(term));
  }, [query, choices]);
  const active = Math.min(index, results.length - 1);
  const linkedAgent = project.agent ?? (project.hasCodexChat ? 'Codex' : undefined);
  const sendsToCodex = activeAgent?.name === 'Codex' && linkedAgent === 'Codex';
  const hasText = content.some(part => typeof part === 'string' && part.trim());
  const isEmpty = !hasText && content.every(part => typeof part === 'string');
  const byId = useMemo(() => new Map(choices.map(item => [referenceKey(item), item])), [choices]);
  const assetParts = useSyncExternalStore(referenceParts.subscribe, referenceParts.getSnapshot);
  function resolve(ref: SceneReference) {
    return ref.kind === 'part' || ref.kind === 'node' ? resolvePartReference(project, assetParts, ref.ownerId, ref.id) : byId.get(referenceKey(ref));
  }
  const invalid = content.some(part => typeof part !== 'string' && !resolve(part));

  useLayoutEffect(() => {
    const root = editor.current!;
    root.replaceChildren(...initial.map(p => typeof p === 'string' ? document.createTextNode(p) : referenceToken(p)));
  }, [initial]);

  useLayoutEffect(() => {
    const root = editor.current;
    if (!open || !root) return;
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    focusCaret(range);
  }, [open, agentName]);

  useLayoutEffect(() => {
    if (agentName && !activeAgent) selectDraft();
  }, [agentName, activeAgent]);

  function publish() {
    draftVersion.current++;
    const parts = readDraft(editor.current!);
    setContent(parts);
    setStatus(null);
    if (pending.current) return;
    if (serializeDraft(parts).trim()) savePreference(key, JSON.stringify(parts));
    else removePreference(key);
  }
  function remember() {
    const selected = window.getSelection();
    if (!selected?.rangeCount) return null;
    const range = selected.getRangeAt(0);
    if (!editor.current?.contains(range.commonAncestorContainer)) return null;
    caret.current = range.cloneRange();
    return range;
  }
  function closeCandidates() {
    mention.current = null;
    setQuery(undefined);
  }
  useLayoutEffect(() => {
    if (!open) return;
    function outsidePress(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node) || list.current?.contains(target)) return;
      closeCandidates();
      if (container.current?.contains(target)) return;
      if (remember()) window.getSelection()?.removeAllRanges();
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && container.current?.contains(focused)) focused.blur();
    }
    window.addEventListener('pointerdown', outsidePress, true);
    return () => window.removeEventListener('pointerdown', outsidePress, true);
  }, [open]);
  function queryAtCaret() {
    const range = remember();
    const node = range?.startContainer;
    const match = range?.collapsed && node?.nodeType === Node.TEXT_NODE &&
      (node.textContent ?? '').slice(0, range.startOffset).match(/@([^\s@]*)$/u);
    if (!match || !range || !node) { setQuery(undefined); mention.current = null; return; }
    mention.current = range.cloneRange();
    mention.current.setStart(node, range.startOffset - match[0].length);
    setQuery(match[1]);
    setIndex(0);
  }
  function focusCaret(range: Range) {
    editor.current!.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  function confirmPending(restoreCaret = false) {
    const preview = pending.current;
    if (!preview) return;
    pending.current = null;
    delete preview.token.dataset.agentPending;
    preview.token.title = preview.token.textContent?.replace(/^@/, '') ?? '';
    if (restoreCaret) {
      const range = document.createRange();
      range.setStartAfter(preview.space);
      range.collapse(true);
      caret.current = range.cloneRange();
      focusCaret(range);
    }
    publish();
  }
  function discardPending() {
    const preview = pending.current;
    if (!preview) return;
    const range = document.createRange();
    range.setStartBefore(preview.token);
    range.collapse(true);
    caret.current = range;
    preview.token.remove();
    preview.space.remove();
    pending.current = null;
    publish();
  }
  function insert(ref: SceneReference, source: 'candidate' | 'preview') {
    const preview = source === 'preview';
    if (preview) discardPending();
    else confirmPending();
    const root = editor.current!;
    const used = new Set(readDraft(root).flatMap(p => typeof p === 'string' ? [] : [ownerKey(p)]));
    if (used.size >= 10 && !used.has(ownerKey(ref))) { publish(); setStatus('limit'); return; }
    let range = (source === 'candidate' ? mention.current ?? caret.current : caret.current)?.cloneRange();
    if (!range || !root.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }
    if (preview) range.collapse(false);
    else range.deleteContents();
    const token = referenceToken(ref);
    const space = document.createTextNode(' ');
    const frag = document.createDocumentFragment();
    frag.append(token, space);
    range.insertNode(frag);
    range.setStart(space, 1);
    range.collapse(true);
    caret.current = range.cloneRange();
    if (preview) {
      token.dataset.agentPending = 'true';
      token.title = t('agent.pendingReference');
      pending.current = { token, space };
    } else focusCaret(range);
    mention.current = null;
    setQuery(undefined);
    publish();
  }
  function referenceAt(event: MouseEvent) {
    const target = event.target;
    if (pickingPaused || !(target instanceof Element) || composing.current || container.current?.contains(target)) return;
    const node = target.closest<HTMLElement>('[data-ref-kind][data-ref-id]');
    if (target.closest('.camera-timeline')) {
      if (node?.dataset.refKind !== 'clip' && node?.dataset.refKind !== 'shot' && node?.dataset.refKind !== 'segment') return;
      if (target.closest('[data-edge], button') !== node) return;
    }
    if (node?.matches(':disabled') || node?.closest('[inert]')) return;
    const ref = node ? { kind: node.dataset.refKind, id: node.dataset.refId, ownerId: node.dataset.refOwner }
      : pickScene?.(target, event.clientX, event.clientY, false);
    if (!ref?.id) return ref === null ? null : undefined;
    if (ref.kind === 'part' && ref.ownerId) return referencePath(project, assetParts, ref.ownerId, ref.id);
    const choice = choices.find(item => item.kind === ref.kind && item.id === ref.id && item.ownerId === ref.ownerId);
    return choice && [choice];
  }
  useReferencePreview({
    active: open && previewArmed,
    paused: pickingPaused,
    owns: target => !!container.current?.contains(target) || !!list.current?.contains(target),
    resolve: referenceAt,
    preview: ref => { if (ref) insert(ref, 'preview'); else discardPending(); },
    leave: () => {
      setPreviewArmed(false);
      discardPending();
    }
  });
  useEffect(() => {
    if (query !== undefined) list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);

  function selectDraft(name?: string) {
    if (agentName === name) return;
    discardPending();
    setPreviewArmed(false);
    closeCandidates();
    caret.current = null;
    sendRequest.current = undefined;
    setBusy(false);
    setStatus(null);
    setAgentName(name);
  }
  function candidateKey(event: KeyboardEvent) {
    if (query === undefined || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const target = event.target;
    if (!(target instanceof Node) || !(editor.current?.contains(target) || list.current?.contains(target))) return;
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      closeCandidates();
      editor.current?.focus({ preventScroll: true });
      setPreviewArmed(false);
    } else if (event.key === 'Enter') {
      if (results[active]) insert(results[active], 'candidate');
    } else {
      setIndex(Math.max(0, Math.min(results.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
    }
  }
  async function send() {
    if (!activeAgent || sendRequest.current || invalid || !hasText) return;
    confirmPending();
    const request = Symbol();
    sendRequest.current = request;
    setBusy(true);
    setStatus(null);
    try {
      const parts = readDraft(editor.current!).map(part => typeof part === 'string' ? part : resolve(part));
      if (!parts.every(part => part !== undefined)) return;
      const version = draftVersion.current;
      const savedDraft = readPreference(key);
      const text = serializeDraft(parts);
      if (sendsToCodex) {
        await window.studio.prepareAgentDraft(project.projectId, 'Codex', text);
        if (sendRequest.current !== request || draftVersion.current !== version) return;
        if (!editor.current) {
          if (readPreference(key) === savedDraft) removePreference(key);
          return;
        }
        editor.current.replaceChildren();
        caret.current = null;
        closeCandidates();
        setPreviewArmed(false);
        publish();
      } else if (activeAgent.name === 'WorkBuddy' && linkedAgent === 'WorkBuddy') {
        await window.studio.prepareAgentDraft(project.projectId, 'WorkBuddy', text);
      } else {
        await navigator.clipboard.writeText(text);
      }
      if (sendRequest.current === request) setStatus(sendsToCodex ? 'codexRequested' : 'copied');
    } catch {
      if (sendRequest.current === request) setStatus('failed');
    } finally {
      if (sendRequest.current === request) {
        sendRequest.current = undefined;
        setBusy(false);
      }
    }
  }
  const draftIssue = invalid ? 'agent.stale' : status === 'failed' ? 'agent.failed' : status === 'limit' ? 'agent.limit' : undefined;
  const draftStatus = busy && sendsToCodex ? 'agent.openingCodex'
    : status === 'codexRequested' ? 'agent.codexRequested'
    : draftIssue ?? (status === 'copied' ? 'agent.copiedToPaste' : undefined);
  const sendLabel = sendsToCodex ? t('agent.sendToCodex') : t('agent.copyToPaste', { agent: activeAgent?.name ?? '' });
  const placeholder = t('agent.placeholder');

  const draft = (
    <section ref={panel} id={draftId} hidden={!open} aria-label={t('agent.panel')}
      className="agent-draft-inline relative flex h-8 w-[22rem] min-w-0 items-center rounded-full border border-border bg-card p-[3px]">
      <ViewportTooltip label={t('agent.collapse')}>
        <Button variant="ghost" size="icon-xs" onClick={() => selectDraft()} aria-label={t('agent.collapse')}><X /></Button>
      </ViewportTooltip>
      <Popover.Root open={open && query !== undefined} modal={false}>
        <Popover.Portal>
          <Popover.Positioner anchor={panel} positionMethod="fixed" side="bottom" align="start" sideOffset={4} collisionPadding={8}
            className="z-[52] w-[min(20rem,var(--available-width))]">
            <Popover.Popup ref={list} id="agent-reference-options" role="listbox" aria-label={t('agent.references')}
              initialFocus={false} finalFocus={false} onMouseDown={e => e.preventDefault()}
              className="max-h-[min(15rem,var(--available-height))] overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-lg">
              {results.map((r, i) => <button type="button" role="option" id={'agent-reference-' + i} key={referenceKey(r)}
                aria-selected={i === active} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-accent aria-selected:bg-accent"
                onMouseMove={() => setIndex(i)} onFocus={() => setIndex(i)} onClick={() => insert(r, 'candidate')}>
                <small className="shrink-0 text-muted-foreground">{t(r.category)}</small>
                <span className="min-w-0 flex-1 truncate" title={r.name}>{r.name}</span>
              </button>)}
              {!results.length && <p className="p-1 text-muted-foreground">{t('agent.noMatch')}</p>}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <div className="relative ms-[16px] me-[8px] min-w-0 flex-1">
        {isEmpty && <span aria-hidden="true" className="pointer-events-none absolute inset-x-2 top-0 truncate text-xs leading-6 text-muted-foreground">
          {placeholder}
        </span>}
        <div ref={editor} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true"
          aria-label={t('agent.panel')} aria-placeholder={placeholder}
          aria-controls={query === undefined ? undefined : 'agent-reference-options'}
          aria-activedescendant={query !== undefined && active >= 0 ? 'agent-reference-' + active : undefined}
          className="h-6 overflow-auto rounded-lg bg-muted px-2 text-xs leading-6 whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onFocus={() => { setPreviewArmed(true); confirmPending(true); }}
          onPointerDown={event => {
            if (event.button !== 0 || !pending.current) return;
            event.preventDefault();
            confirmPending(true);
          }}
          onPointerUp={remember} onBlur={remember}
          onCompositionStart={() => { composing.current = true; setQuery(undefined); }}
          onCompositionEnd={() => { composing.current = false; publish(); queryAtCaret(); }}
          onInput={() => { setPreviewArmed(true); confirmPending(); publish(); if (!composing.current) queryAtCaret(); }}
          onPaste={e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }}
          onDrop={e => e.preventDefault()}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.currentTarget !== document.activeElement || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              if (!event.repeat) void send();
            }
          }}
          onKeyUp={remember} />
      </div>
      <ViewportTooltip label={sendLabel} side="bottom">
        <Button size="xs" className="relative h-6 min-w-0 gap-1 px-2" aria-label={sendLabel}
          disabled={!open || !hasText || busy || invalid} onClick={() => void send()}>
          <Send aria-hidden="true" />
          <span className="truncate">{activeAgent?.name}</span>
          {open && <span aria-hidden="true" className="absolute right-0 bottom-0 size-1.5 rounded-full bg-green-500 ring-1 ring-card" />}
        </Button>
      </ViewportTooltip>
      {open && draftStatus && <p role="status" className={query === undefined
        ? 'absolute top-full left-0 mt-1 w-max max-w-[min(20rem,80vw)] rounded-lg border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm'
        : 'sr-only'}>{t(draftStatus, { agent: activeAgent?.name ?? '' })}</p>}
    </section>
  );
  return <div ref={container} onKeyDownCapture={candidateKey} className="relative z-[51] flex min-w-0">
    <AgentConnectionBar projectId={project.projectId} connections={connections} draftAgent={activeAgent}
      draftId={draftId} selectDraft={selectDraft} draft={draft} />
  </div>;
});
