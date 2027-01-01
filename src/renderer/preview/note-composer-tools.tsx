import { useState, type ReactNode } from 'react';
import { ArrowLeftRight, ArrowUpRight, Square, Pencil, Minus, Circle, Type, Eraser } from 'lucide-react';
import { referenceKey, type SceneReference } from '../agents/agent-references';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { noteShortcuts } from './note-shortcuts';
import { useLanguage } from '../i18n/language';
import type { Tool } from './shot-annotation';

const tools = [
  { kind: 'brush', icon: Pencil },
  { kind: 'line', icon: Minus },
  { kind: 'arrow', icon: ArrowUpRight },
  { kind: 'box', icon: Square },
  { kind: 'ellipse', icon: Circle },
  { kind: 'text', icon: Type },
  { kind: 'eraser', icon: Eraser }
] as const;

export function NoteComposerTools({ choices, targets, mention, open, insert, tool, choose, disabled, children }: {
  children: ReactNode;
  choices: SceneReference[];
  targets: SceneReference[];
  mention: Range | false;
  open(value: false): void;
  insert(ref: SceneReference): void;
  tool?: Tool;
  choose(tool: Tool): void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const CurrentIcon = tools.find(item => item.kind === tool)?.icon ?? Pencil;
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const counts = new Map<string, number>();
  for (const key of targets.map(referenceKey)) counts.set(key, (counts.get(key) ?? 0) + 1);
  const matches = choices.filter(ref => ref.name.toLowerCase().includes(query.trim().toLowerCase()));
  function close() {
    setIndex(0);
    setQuery('');
    open(false);
  }
  return <div className="relative flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1">
    <Popover open={!!mention} onOpenChange={value => { if (!value) close(); }}>
      <PopoverContent finalFocus={false} anchor={mention || undefined} side="top" align="center" aria-label={t('note.choose')} className="w-60 gap-1 rounded-xl p-2">
        <Input autoFocus placeholder={t('note.choose')} aria-label={t('note.target')} className="h-8 md:text-xs"
          value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || disabled || !matches.length) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              insert(matches[index] ?? matches[0]);
              close();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
              setIndex(next);
              event.currentTarget.nextElementSibling?.children[next]?.scrollIntoView({ block: 'nearest' });
            }
          }}/>
        <div className="max-h-48 overflow-y-auto">
          {matches.map((ref, i) => <Button key={referenceKey(ref)} size="xs" variant={index === i ? 'secondary' : 'ghost'} disabled={disabled}
            className="w-full justify-start"
            onClick={() => { insert(ref); close(); }}>
            <span className="truncate">@{ref.name}</span>
            {counts.has(referenceKey(ref)) && <span className="ml-auto text-muted-foreground">{'×' + counts.get(referenceKey(ref))}</span>}
          </Button>)}
          {!matches.length && <span className="p-2 text-xs text-muted-foreground">{t('note.noMatch')}</span>}
        </div>
      </PopoverContent>
    </Popover>
    <Popover open={paletteOpen && !disabled} onOpenChange={setPaletteOpen}>
      <PopoverTrigger render={<Button data-note-tool={tool} size="sm" variant="secondary" disabled={disabled}
        className="relative h-8 min-w-24 cursor-pointer gap-1.5 rounded-full text-xs"/>}>
        <span aria-hidden={!!tool} className={`inline-flex items-center gap-1.5 ${tool ? 'invisible' : ''}`}>
          <Pencil/>{t('note.addAnnotation')}
        </span>
        {tool && <span className="absolute inset-0 flex items-center justify-center gap-1.5">
          <CurrentIcon className="text-blue-600 dark:text-blue-400"/>{t(`note.${tool}`)}
          <ArrowLeftRight aria-hidden="true" className="size-3.5 text-muted-foreground"/>
        </span>}
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} aria-label={t('note.markTools')}
        className="w-max max-w-[calc(100vw-24px)] flex-row flex-wrap gap-1 rounded-xl p-1.5">
        {tools.map(({ kind, icon: Icon }) =>
          <ViewportTooltip key={kind} label={kind === 'text' ? t('note.typeHint') :
            kind === 'eraser' ? t('note.eraseHint') : t(`note.${kind}`)}>
            <Button size="icon" variant="ghost" aria-label={t(`note.${kind}`)} aria-pressed={tool === kind}
              aria-keyshortcuts={noteShortcuts[kind]} disabled={disabled}
              className="relative size-10 rounded-lg aria-pressed:bg-blue-50 aria-pressed:text-blue-700 dark:aria-pressed:bg-blue-950 dark:aria-pressed:text-blue-200"
              onClick={() => { setPaletteOpen(false); choose(kind); }}>
              <Icon className="size-[17px]" strokeWidth={1.7}/>
              <kbd aria-hidden="true" className="absolute right-1 bottom-0.5 font-sans text-[10px] leading-none opacity-50">{noteShortcuts[kind]}</kbd>
            </Button>
          </ViewportTooltip>)}
      </PopoverContent>
    </Popover>
    {children}
  </div>;
}
