import type { Tool } from './shot-annotation';

export const noteShortcuts = { brush: 'B', line: 'I', arrow: 'L', box: 'F', ellipse: 'O', text: 'T', eraser: 'X' } as const satisfies Record<Tool, string>;

export const transformShortcuts = { position: '1', rotation: '2', scale: '3' } as const;

function plainKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const target = event.target as HTMLElement | null;
  if (target?.isContentEditable || target?.closest?.(
    'input, textarea, select, [contenteditable], [role="textbox"], [role="dialog"], [role="listbox"], [role="menu"], [data-slot="popover-content"], .agent-draft-inline'
  )) return;
  return event.code;
}

export function transformForKey(event: KeyboardEvent) {
  const code = plainKey(event);
  return (Object.keys(transformShortcuts) as (keyof typeof transformShortcuts)[]).find(field =>
    code === 'Digit' + transformShortcuts[field] || code === 'Numpad' + transformShortcuts[field]);
}

export function noteToolForKey(event: KeyboardEvent): Tool | undefined {
  const code = plainKey(event);
  return (Object.keys(noteShortcuts) as Tool[]).find(tool => code === 'Key' + noteShortcuts[tool]);
}
