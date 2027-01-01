import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StudioProject } from '../shared/project';
import type { NoteImage, ShotNote } from '../shared/shot-notes';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const maxNoteImageBytes = 1024 * 1024;

// Status changes preserve the original pixels. A changed note must never reuse them.
export { filename as noteImageFilename };
function filename({ completed, ...note }: ShotNote) {
  return digest(JSON.stringify(note)) + '.jpg';
}

function valid(bytes: Buffer) {
  return bytes.length <= maxNoteImageBytes && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
    bytes.at(-2) === 255 && bytes.at(-1) === 217;
}

// Only exact snapshots previously removed from this project may reclaim a number.
// Keep retired images out of the on-disk, Agent-readable gallery.
export class NoteRecovery {
  private project?: string;
  private numbers = new Map<string, number>();
  private images = new Map<string, Buffer>();
  private size = 0;

  forProject(projectId: string) {
    if (this.project !== projectId) {
      this.project = projectId;
      this.numbers.clear();
      this.images.clear();
      this.size = 0;
    }
    return this;
  }

  number(note: ShotNote) {
    return this.numbers.get(filename(note));
  }

  remember(previous: ShotNote[], keep: Set<string>) {
    previous.forEach((note, i) => {
      const key = filename(note);
      if (!keep.has(key)) this.numbers.set(key, note.number ?? i + 1);
    });
    while (this.numbers.size > 50000) this.numbers.delete(this.numbers.keys().next().value!);
  }

  retire(key: string, bytes: Buffer) {
    if (!this.numbers.has(key) || !valid(bytes)) return;
    this.size -= this.images.get(key)?.length ?? 0;
    this.images.set(key, bytes);
    this.size += bytes.length;
    while (this.size > 64 * maxNoteImageBytes) {
      const [old, data] = this.images.entries().next().value!;
      this.images.delete(old);
      this.size -= data.length;
    }
  }

  image(key: string) {
    return this.images.get(key);
  }
}

// Reserve revision zero for older evidence only when the source has stale notes.
// Never give stale notes a future revision that could match after another edit.
export function copiedReview({ shotNotes, revision }: StudioProject) {
  if (!shotNotes) return { revision: 0 };
  const current = shotNotes.items.some(note => note.revision !== revision) ? 1 : 0;
  const items = shotNotes.items.map(note => ({ ...note, revision: note.revision === revision ? current : 0 }));
  return { revision: current, shotNotes: { ...shotNotes, items } };
}

export function noteImages(directory: string, projectId: string) {
  const folder = join(directory, '.note-images', digest(projectId));
  async function readBytes(note: ShotNote) {
    const bytes = await readFile(join(folder, filename(note))).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    return bytes && valid(bytes) ? bytes : undefined;
  }
  return {
    readBytes,
    async restore(note: ShotNote, bytes: Buffer) {
      if (!valid(bytes)) throw new Error('Invalid project note image.');
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(join(folder, filename(note)), bytes, { flag: 'wx', mode: 0o600 });
    },
    async available(notes: ShotNote[], strict = false) {
      const files = new Set(await readdir(folder).catch(error => {
        if (strict && error.code !== 'ENOENT') throw error;
        return [];
      }));
      return new Set(notes.filter(note => files.has(filename(note))).map(note => note.id));
    },
    async read(note: ShotNote) {
      return (await readBytes(note).catch(() => undefined))?.toString('base64');
    },
    clear: () => rm(folder, { recursive: true, force: true }),
    async update(notes: ShotNote[], image?: NoteImage, recovery?: NoteRecovery, previous: ShotNote[] = [], replay = false) {
      const note = notes.find(item => item.id === image?.noteId);
      const keep = new Set(notes.map(filename));
      recovery?.remember(previous, keep);
      const files = new Set(await readdir(folder).catch(() => []));
      // A range describes when the request applies, not which frame was captured.
      // Keep the existing on-disk keys and move only an otherwise identical image.
      const oldNotes = new Map(previous.map(item => [item.id, item]));
      for (const item of notes) {
        const old = oldNotes.get(item.id);
        if (!old || (old.startMs === item.startMs && old.endMs === item.endMs)) continue;
        const from = filename(old);
        const to = filename(item);
        if (!files.has(from) || files.has(to) ||
          filename({ ...old, startMs: item.startMs, endMs: item.endMs }) !== to) continue;
        await rename(join(folder, from), join(folder, to));
        files.delete(from);
        files.add(to);
      }
      for (const file of files) {
        if (keep.has(file) || !/^[a-f0-9]{64}\.jpg$/.test(file)) continue;
        const path = join(folder, file);
        if (recovery) {
          const data = await readFile(path).catch(() => undefined);
          if (data) recovery.retire(file, data);
        }
        await rm(path, { force: true });
      }
      if (replay && recovery) {
        for (const file of keep) {
          const data = !files.has(file) && recovery.image(file);
          if (data) await writeFile(join(folder, file), data, { flag: 'wx', mode: 0o600 });
        }
      }
      if (!note || !image || typeof image.data !== 'string' || image.data.length > 1400000) return;
      const bytes = Buffer.from(image.data, 'base64');
      if (!valid(bytes)) return;
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const tmp = join(folder, randomUUID() + '.tmp');
      try {
        await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
        await rename(tmp, join(folder, filename(note)));
      } finally {
        await rm(tmp, { force: true });
      }
    }
  };
}
