import type { NoteImage, ShotNote, ShotNotes } from '../../shared/shot-notes';

type Save = (revision: number, version: number, items: ShotNote[], image?: NoteImage, replay?: boolean) => Promise<ShotNotes>;

// A seek must never retarget an edit that is waiting for disk. Each write owns an
// immutable snapshot, and only the preceding acknowledgement advances its version.
export function reviewBuffer(initial: ShotNotes | undefined, save: Save) {
  let committed = initial ?? { version: 0, items: [] };
  let snapshot = { items: committed.items, failed: false };
  let queued: { revision: number; items: ShotNote[] } | undefined;
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  function publish(items: ShotNote[], failed = false) {
    snapshot = { items, failed };
    listeners.forEach(listener => listener());
  }

  async function drain() {
    while (queued) {
      const write = queued;
      queued = undefined;
      try {
        committed = await save(write.revision, committed.version, write.items);
        if (!queued) publish(committed.items);
      } catch {
        queued ??= write;
        publish(snapshot.items, true);
        break;
      }
    }
  }

  function flush() {
    clearTimeout(timer);
    if (!running && queued) {
      running = drain().finally(() => { running = undefined; });
    }
    return running;
  }

  return {
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    receive(next?: ShotNotes) {
      if (!next || next.version <= committed.version || queued || running) return;
      committed = next;
      publish(next.items);
    },
    change(revision: number, items: ShotNote[], typing: boolean) {
      queued = { revision, items };
      publish(items);
      clearTimeout(timer);
      if (typing) timer = setTimeout(flush, 250);
      else void flush();
    },
    flush,
    // A composer draft must not appear on the timeline before the write succeeds.
    async commit(revision: number, items: ShotNote[], image?: NoteImage, replay?: boolean) {
      const version = committed.version;
      await flush();
      if (committed.version !== version || queued) {
        publish(snapshot.items, true);
        return false;
      }
      try {
        const saved = await save(revision, version, items, image, replay);
        if (saved.version < committed.version) return false;
        committed = saved;
        publish(committed.items);
        return true;
      } catch {
        publish(snapshot.items, true);
        return false;
      }
    },
    async clear(revision: number) {
      clearTimeout(timer);
      const pending = queued;
      queued = undefined;
      await running;
      try {
        if (committed.items.length) committed = await save(revision, committed.version, []);
        queued = undefined;
        publish([]);
        return true;
      } catch {
        queued = pending ?? queued;
        publish(snapshot.items, true);
        return false;
      }
    }
  };
}

// Replay only the affected IDs. Agent status changes and unrelated notes belong to the live list.
export function notePatch(before: ShotNote[], after: ShotNote[]) {
  const content = ({ completed, ...note }: ShotNote) => JSON.stringify(note);
  const index = (list: ShotNote[]) => new Map(list.map(note => [note.id, note]));
  const old = index(before), saved = index(after);
  const changed = new Set([...old.keys(), ...saved.keys()]);
  for (const id of changed) {
    const a = old.get(id), b = saved.get(id);
    if (a && b && content(a) === content(b)) changed.delete(id);
  }
  const capture = (list: ShotNote[]) => list.flatMap((note, position) =>
    changed.has(note.id) ? [{ note, position }] : []);
  const previous = capture(before), next = capture(after);
  if (!changed.size) return;
  return (current: ShotNote[], undo: boolean) => {
    const live = index(current);
    const expected = index((undo ? next : previous).map(row => row.note));
    const target = undo ? previous : next;
    const keep = new Set(target.map(row => row.note.id));
    for (const id of changed) {
      const a = expected.get(id), b = live.get(id);
      if (!a || !b) {
        if (a !== b) return;
      } else if (content(a) !== content(b) || (!keep.has(id) && !!a.completed !== !!b.completed)) return;
    }
    const result = current.filter(note => !changed.has(note.id));
    for (const { note, position } of target) {
      const active = live.get(note.id);
      // Restore the edit's status transition unless the Agent has since changed it.
      const preserveStatus = active && !!active.completed !== !!expected.get(note.id)?.completed;
      result.splice(position, 0, preserveStatus ? { ...note, completed: active.completed } : note);
    }
    return result;
  };
}
