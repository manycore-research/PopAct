import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

const releaseFormat = /^(\d+)\.(\d+)\.(\d+)(?:-(\d{8})\.(\d{4}))?$/;

function releaseParts(version: string) {
  const match = releaseFormat.exec(version);
  if (!match) throw new Error('Unexpected client version');
  return match.slice(1).map(part => Number(part ?? 0));
}

export function compareReleases(left: string, right: string) {
  const a = releaseParts(left);
  const b = releaseParts(right);
  return a.map((part, i) => part - b[i]).find(delta => delta !== 0) ?? 0;
}

export interface Installer {
  version: string;
  filename: string;
  sha256: string;
  size: number;
}

export class UpdateRegistry {
  constructor(private readonly baseUrl: string, private readonly request: typeof fetch = fetch) {}

  private async get(path: string, timeout: number) {
    const url = new URL(path, this.baseUrl);
    const response = await this.request(url.href, {
      credentials: 'omit', redirect: path.endsWith('.json') ? 'error' : 'follow',
      cache: 'no-store', signal: AbortSignal.timeout(timeout)
    });
    if (!response.ok) throw new Error('Update server HTTP ' + response.status);
    return response;
  }

  async latest(current: string, suffix: string): Promise<Installer | null> {
    // Each platform has its own pointer so publishing one cannot hide another.
    const platform = suffix.slice(0, suffix.lastIndexOf('.'));
    const response = await this.get(platform + '.json', 30_000);
    const { edition, version, size, sha256 } = await response.json();
    if (edition !== 'open-source') throw new Error('Expected a PopAct open-source update manifest');
    if (typeof version !== 'string' || !releaseFormat.test(version) || !Number.isSafeInteger(size) || size < 1
      || typeof sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(sha256)) {
      throw new Error('Invalid public update manifest');
    }
    if (compareReleases(version, current) <= 0) return null;
    const filename = 'PopAct-' + version.split('-')[0] + '-' + suffix;
    return { version, filename, size, sha256: sha256.toLowerCase() };
  }

  async download(installer: Installer, path: string, progress: (percent: number) => void) {
    const response = await this.get(installer.version + '/' + installer.filename, 30 * 60_000);
    if (!response.body) throw new Error('Empty installer');
    const hash = createHash('sha256');
    let bytes = 0;
    let last = -1;
    const verify = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > installer.size) return done(new Error('Oversized installer'));
        hash.update(chunk);
        const percent = Math.floor(bytes * 100 / installer.size);
        if (percent !== last) { last = percent; progress(percent); }
        done(null, chunk);
      }
    });
    await pipeline(response.body, verify, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    if (bytes !== installer.size || hash.digest('hex') !== installer.sha256) throw new Error('Installer checksum mismatch');
  }
}
