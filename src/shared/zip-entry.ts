import { crc32 } from 'node:zlib';
import type { Entry, ZipFile as ZipReader } from 'yauzl';

// Callers cap the uncompressed size before reading the entry.
export async function readZipEntry(zip: ZipReader, entry: Entry) {
  const bytes = Buffer.allocUnsafe(entry.uncompressedSize);
  let offset = 0;
  for await (const chunk of await zip.openReadStreamPromise(entry)) {
    if (offset + chunk.length > bytes.length) throw new Error('Invalid ZIP entry size.');
    offset += chunk.copy(bytes, offset);
  }
  if (offset !== bytes.length || crc32(bytes) !== entry.crc32) throw new Error('Damaged ZIP entry.');
  return bytes;
}
