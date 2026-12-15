import { dialog, type BrowserWindow } from 'electron';
import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { ModelGenerationError } from '../shared/model-generation';

const formats = [
  { mime: 'image/png', label: 'PNG', extensions: ['png'] },
  { mime: 'image/jpeg', label: 'JPEG', extensions: ['jpg', 'jpeg'] },
  { mime: 'image/webp', label: 'WebP', extensions: ['webp'] }
];

interface PickerOptions {
  mimeTypes: readonly string[]; maxBytes: number; providerName: string;
}

export interface PickedModelImage {
  bytes: Uint8Array<ArrayBuffer>;
  name: string;
  mime: string;
}

function allowedFormats(options: PickerOptions) {
  const allowed = formats.filter(format => options.mimeTypes.includes(format.mime));
  if (!allowed.length || !Number.isSafeInteger(options.maxBytes) || options.maxBytes <= 0) {
    throw new ModelGenerationError('INVALID_PROVIDER_CONFIG', 'The image input configuration is invalid.');
  }
  return allowed;
}

export async function pickModelImage(window: BrowserWindow, options: PickerOptions): Promise<PickedModelImage> {
  const allowed = allowedFormats(options);
  const title = 'Choose a reference image for ' + options.providerName;
  const selection = await chooseImages(window, title, allowed);
  if (selection.canceled || selection.filePaths.length !== 1) {
    throw new ModelGenerationError('IMAGE_SELECTION_CANCELLED', 'No reference image was selected.');
  }
  return readModelImage(selection.filePaths[0], allowed, options.maxBytes);
}

export async function pickModelImages(window: BrowserWindow, options: PickerOptions, maxImages: number,
  signal: AbortSignal): Promise<PickedModelImage[]> {
  signal.throwIfAborted();
  const allowed = allowedFormats(options);
  const main = await chooseImages(window, 'Choose the main reference image for ' + options.providerName, allowed);
  signal.throwIfAborted();
  if (main.canceled || main.filePaths.length !== 1) {
    throw new ModelGenerationError('IMAGE_SELECTION_CANCELLED', 'No reference image was selected.');
  }
  const first = await readModelImage(main.filePaths[0], allowed, options.maxBytes, signal);
  signal.throwIfAborted();
  const rest = await chooseImages(window, 'Choose additional views (optional)', allowed, true);
  signal.throwIfAborted();
  const paths = rest.canceled ? [] : rest.filePaths.filter(path => path !== main.filePaths[0]);
  if (paths.length >= maxImages) throw new ModelGenerationError('INVALID_IMAGE', `Choose up to ${maxImages} reference images.`);
  const images = [first];
  let remaining = options.maxBytes - first.bytes.length;
  for (const path of paths) {
    const image = await readModelImage(path, allowed, remaining, signal);
    remaining -= image.bytes.length;
    images.push(image);
  }
  return images;
}

function chooseImages(window: BrowserWindow, title: string, allowed: typeof formats, multiple = false) {
  const filters = [{ name: allowed.map(f => f.label).join(' / '), extensions: allowed.flatMap(f => f.extensions) }];
  return dialog.showOpenDialog(window, { title, ...(process.platform === 'darwin' ? { message: title } : {}),
    properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'], filters });
}

async function readModelImage(path: string, allowed: typeof formats, maxBytes: number,
  signal?: AbortSignal): Promise<PickedModelImage> {
  signal?.throwIfAborted();
  const suffix = extname(path);
  const format = allowed.find(item => item.extensions.includes(suffix.slice(1).toLowerCase()));
  function invalid() { return new ModelGenerationError('INVALID_IMAGE', 'The selected reference image could not be read in the supported format and size.'); }
  if (!format) throw invalid();
  const file = await open(path, 'r').catch(() => { throw invalid(); });
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) throw invalid();
    const bytes = new Uint8Array(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw invalid();
      offset += bytesRead;
    }
    if ((await file.stat()).size !== bytes.length) throw invalid();
    return { bytes, name: basename(path, suffix).slice(0, 100), mime: format.mime };
  } catch { throw invalid(); }
  finally { await file.close(); }
}
