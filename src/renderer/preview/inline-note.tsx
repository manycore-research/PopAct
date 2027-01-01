import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../i18n/language';
import { lengthOf, removeBeforeCaret, type Part, type Tag } from './note-content';

type Context = 'idle' | 'playing' | 'object' | 'view' | 'draw' | 'range';

export function NoteHint({ context, paused = false }: { context: Context; paused?: boolean }) {
  const { t } = useLanguage();
  const [step, setStep] = useState(0);
  const index = step % 3 as 0 | 1 | 2;
  useEffect(() => {
    if (paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setStep(i => i + 1), 5000);
    return () => window.clearInterval(timer);
  }, [paused, context]);
  const line = t(`note.hint.${context}.line${index}`);
  const letters = Array.from(line);
  const delay = Math.min(85, 1800 / letters.length);
  return <span aria-hidden={true} className="note-hint pointer-events-none flex h-6 items-center text-left leading-6 text-muted-foreground">
    {!paused && <span className="shrink-0 whitespace-pre font-medium text-blue-600 dark:text-blue-400">{t('note.hintPrefix')}</span>}
    {paused ? <span className="min-w-0 truncate">{line}</span> : <>
      <span key={step} className="min-w-0 truncate">{letters.map((letter, i) =>
        <span key={i} style={{ animationDelay: i * delay + 'ms' }}>{letter}</span>)}</span>
      <span key={`caret-${step}`} className="note-hint-caret" style={{ animationDelay: letters.length * delay + 'ms' }}/>
    </>}
  </span>;
}

type Chip = { element: HTMLSpanElement; tag: Tag };
const gap = '\u200b';

function read(root: Node, chips: Chip[]) {
  const parts: Part[] = [];
  function visit(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replaceAll(gap, '');
      if (text) parts.push(text);
    } else if (node instanceof HTMLElement) {
      const index = node.dataset.noteChip;
      if (index !== undefined) {
        const tag = chips[Number(index)]?.tag;
        if (tag && !parts.includes(tag)) parts.push(tag);
      } else if (node.tagName === 'BR') {
        if (node.nextSibling) parts.push('\n');
      } else {
        if (node.tagName === 'DIV' && parts.length) parts.push('\n');
        node.childNodes.forEach(visit);
      }
    }
  }
  root.childNodes.forEach(visit);
  return parts;
}

function placeCaret(root: HTMLElement, offset: number) {
  const position = document.createRange();
  position.selectNodeContents(root);
  position.collapse(false);
  for (const node of Array.from(root.childNodes)) {
    const text = node.nodeType === Node.TEXT_NODE;
    const size = text ? (node.textContent ?? '').replaceAll(gap, '').length : 1;
    if (text && offset <= size) {
      position.setStart(node, size ? Math.max(0, offset) : 1);
      position.collapse(true);
      break;
    }
    offset -= size;
  }
  root.focus({ preventScroll: true });
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(position);
}

// Leave native text and IME composition under Chromium's control. Rebuild the
// editable DOM only for external changes such as picking a mesh or seeking.
export function InlineNote({ parts, caret, restoreCaret, input, disabled, renderTag, change, mention, focus, blur, context, save }: {
  context?: Context;
  save?(): void;
  parts: Part[];
  caret: RefObject<number>;
  restoreCaret: RefObject<boolean>;
  input: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  renderTag(tag: Tag): ReactNode;
  change(parts: Part[]): void;
  focus(): void;
  mention(anchor: Range): void;
  blur(): void;
}) {
  const { t } = useLanguage();
  const [focused, setFocused] = useState(false);
  const [chips, setChips] = useState<Chip[]>([]);
  const published = useRef<Part[]>(undefined);
  const composing = useRef(false);
  const [imeActive, setImeActive] = useState(false);
  function setComposition(active: boolean) {
    composing.current = active;
    setImeActive(active);
  }
  function remember() {
    if (restoreCaret.current) return;
    readCaret();
  }
  function readCaret() {
    const root = input.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.endContainer)) return;
    const prefix = range.cloneRange();
    prefix.setStart(root, 0);
    caret.current = lengthOf(read(prefix.cloneContents(), chips));
  }

  useLayoutEffect(() => {
    const root = input.current;
    if (!root || composing.current) return;
    const visible = parts.filter(part => typeof part === 'string' || !('mark' in part));
    if (published.current?.length === visible.length && visible.every((part, i) => part === published.current?.[i])) return;
    const restore = !!published.current;
    published.current = visible;
    const nodes: Node[] = [];
    const next: Chip[] = [];
    for (const part of visible) {
      if (typeof part === 'string') {
        if (part) nodes.push(document.createTextNode(part));
        continue;
      }
      if (nodes.at(-1)?.nodeType !== Node.TEXT_NODE) nodes.push(document.createTextNode(gap));
      const element = document.createElement('span');
      element.contentEditable = 'false';
      element.className = 'inline-flex align-middle select-none';
      element.dataset.noteChip = String(next.length);
      next.push({ tag: part, element });
      nodes.push(element);
    }
    if (next.length && nodes.at(-1)?.nodeType !== Node.TEXT_NODE) nodes.push(document.createTextNode(gap));
    root.replaceChildren(...nodes);
    setChips(next);
    if (restore && !disabled && document.activeElement === root) placeCaret(root, caret.current);
  }, [parts, disabled]);

  useLayoutEffect(() => {
    if (input.current && !disabled && restoreCaret.current) {
      placeCaret(input.current, caret.current);
      restoreCaret.current = false;
    }
  });

  function publish() {
    if (!input.current || composing.current) return;
    readCaret();
    const next = read(input.current, chips);
    const textLength = next.reduce<number>((n, part) => n + (typeof part === 'string' ? part.length : 0), 0);
    if (textLength > 4000) {
      document.execCommand('undo');
      return;
    }
    published.current = next;
    change(next);
    return true;
  }

  const placeholder = t('note.instruction');
  return <div className="relative min-w-0 flex-1">
    {!imeActive && !parts.some(part => typeof part === 'string' ? part.length : !('mark' in part)) &&
      <div className="pointer-events-none absolute inset-x-2 top-1.5 truncate text-xs leading-6 text-muted-foreground">
        {context ? <NoteHint key={context} context={context} paused={focused}/> : placeholder}
      </div>}
    <div ref={input} data-note-input="" role="textbox" aria-multiline="true" aria-label={t('note.remark')} aria-placeholder={placeholder}
      className="min-h-9 max-h-[84px] overflow-y-auto caret-blue-600 px-2 py-1.5 text-xs leading-6 whitespace-pre-wrap wrap-anywhere outline-none"
      contentEditable={!disabled} suppressContentEditableWarning
      onFocus={event => {
        if (event.target !== event.currentTarget) return;
        setFocused(true);
        if (!restoreCaret.current) focus();
      }}
      onBlur={() => { setFocused(false); remember(); blur(); }} onPointerUp={remember} onKeyUp={remember} onSelect={remember}
      onCompositionStart={() => setComposition(true)}
      onCompositionEnd={event => { setComposition(false); if (event.data) publish(); }}
      onInput={event => {
        if (!publish() || (event.nativeEvent as InputEvent).data !== '@') return;
        const selection = window.getSelection();
        if (!selection?.rangeCount || !selection.isCollapsed) return;
        const anchor = selection.getRangeAt(0).cloneRange();
        if (anchor.endContainer.nodeType !== Node.TEXT_NODE || !anchor.endOffset) return;
        anchor.setStart(anchor.endContainer, anchor.endOffset - 1);
        if (anchor.toString() === '@') mention(anchor);
      }} onPaste={e => {
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      }}
      onDrop={e => e.preventDefault()}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
        if (e.key === 'Enter' && context && !e.shiftKey) {
          e.preventDefault();
          if (!e.repeat) save?.();
        } else if (e.key === 'Backspace' && !e.altKey && !e.metaKey && !e.ctrlKey && window.getSelection()?.isCollapsed) {
          readCaret();
          const next = removeBeforeCaret(read(e.currentTarget, chips), caret.current, 'reference');
          if (!next) return;
          e.preventDefault();
          caret.current--;
          restoreCaret.current = true;
          change(next);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          document.execCommand('insertText', false, '\n');
        }
      }}/>
    {chips.map((chip, i) => createPortal(
      <span className="mx-1 inline-flex">{renderTag(chip.tag)}</span>, chip.element, String(i)))}
  </div>;
}
