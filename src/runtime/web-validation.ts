import { openPromise } from 'yauzl';
import { readZipEntry } from '../shared/zip-entry';
import { createHash } from 'node:crypto';
import type { StudioProject } from '../shared/project';
import { checkDelivery, type DeliveryFormat } from '../shared/web-delivery';

export function deliveryPrompt(project: StudioProject, format: DeliveryFormat, options: {
  acceptReport?: string; objectId?: string; revision: number;
}) {
  if (!project.webScene) return;
  const report = checkDelivery(project, format, options.objectId);
  if (report.blocked) return { status: 'unsupported', report };
  const { acceptReport, ...settings } = options;
  const key = Object.entries(settings).sort(([a], [b]) => a.localeCompare(b));
  const token = createHash('sha256').update(JSON.stringify([report, key])).digest('hex');
  if (report.needsConfirmation && (token !== acceptReport || options.revision !== project.revision))
    return { status: 'needs_confirmation', report, acceptReport: token };
}

export async function verifyArchiveEntry(path: string, name: string, expected: Buffer) {
  const zip = await openPromise(path, { autoClose: false, strictFileNames: true });
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== name) continue;
      if (entry.uncompressedSize !== expected.length || !(await readZipEntry(zip, entry)).equals(expected))
        throw new Error('Damaged export entry: ' + name);
      return;
    }
    throw new Error('Missing export entry: ' + name);
  } finally {
    zip.close();
  }
}
