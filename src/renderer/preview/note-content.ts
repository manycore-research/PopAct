import type { SceneReference } from '../agents/agent-references';
import type { ShotDrawing, ShotNote } from '../../shared/shot-notes';

export type Tag = ShotDrawing | SceneReference;
export type Part = string | Tag;

export function loadContent(item: ShotNote | undefined, drawings: ShotDrawing[], targets: SceneReference[]): Part[] {
  if (!item?.content) return [...drawings, ...targets, ...(item?.comment ? [item.comment] : [])];
  return item.content.map(part => typeof part === 'string' ? part
    : 'drawing' in part ? drawings[part.drawing] : targets[part.reference]);
}

export function saveContent(parts: Part[], drawings: ShotDrawing[], targets: SceneReference[]): ShotNote['content'] {
  return parts.map(part => typeof part === 'string' ? part : 'mark' in part
    ? { drawing: drawings.indexOf(part) } : { reference: targets.indexOf(part) });
}

export function lengthOf(parts: Part[]) {
  return parts.reduce<number>((size, part) => size + (typeof part === 'string' ? part.length : 1), 0);
}

// A non-editable chip occupies one logical character, regardless of the language of its label.
export function editContent(parts: Part[], caret: number, keep: Tag[], insert?: Tag | Tag[]) {
  const before: Part[] = [];
  const after: Part[] = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      if (caret > 0) before.push(part.slice(0, caret));
      if (caret < part.length) after.push(part.slice(Math.max(0, caret)));
      caret -= part.length;
    } else {
      if (keep.includes(part)) (caret > 0 ? before : after).push(part);
      caret--;
    }
  }
  if (insert) before.push(...(Array.isArray(insert) ? insert : [insert]));
  return { parts: [...before, ...after], caret: lengthOf(before) };
}

// Only consume the expected token. Ordinary text deletion stays native.
export function removeBeforeCaret(parts: Part[], offset: number, token: 'reference' | '@') {
  for (const [i, part] of parts.entries()) {
    const size = typeof part === 'string' ? part.length : 1;
    if (offset > size) { offset -= size; continue; }
    if (offset < 1) return;
    const next = parts.slice();
    if (typeof part === 'string') {
      if (token !== '@' || part[offset - 1] !== '@') return;
      if (size > 1) next[i] = part.slice(0, offset - 1) + part.slice(offset);
      else next.splice(i, 1);
    } else {
      if (token !== 'reference' || 'mark' in part) return;
      next.splice(i, 1);
    }
    return next;
  }
}
