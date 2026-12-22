import { lstatSync } from 'node:fs';
import { parse, join } from 'node:path';
import type { VideoFormat } from '../shared/video-export';

export function videoFilename(projectName: string, time: number, format: VideoFormat) {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('');
  const clock = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('');
  const cleaned = projectName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/^[. ]+|[. ]+$/g, '');
  let name = '';
  // Allow room within a 255-byte filename for the timestamp, extension and a collision suffix.
  for (const char of cleaned) {
    if (Buffer.byteLength(name + char) > 220) break;
    name += char;
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) name = '_' + name;
  return (name || 'Project') + '_' + day + '_' + clock + '.' + format;
}

export function availableVideoPath(preferred: string, reserved: Iterable<string> = []) {
  const { dir, name, ext } = parse(preferred);
  const occupied = new Set(Array.from(reserved, path => path.normalize().toLowerCase()));
  let path = preferred;
  let index = 2;
  while (occupied.has(path.normalize().toLowerCase()) || lstatSync(path, { throwIfNoEntry: false })) {
    path = join(dir, name + ' (' + index++ + ')' + ext);
  }
  return path;
}
