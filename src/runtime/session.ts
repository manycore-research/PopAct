import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { writeAtomicText } from './project-library';

export interface Session { port: number; token: string }
const descriptorName = 'runtime-session.json';

export function sessionFile(profile = process.env.STUDIO_USER_DATA) {
  const directory = profile ? resolve(profile) : join(homedir(), '.popact');
  return join(directory, descriptorName);
}

function pathDigest(path: string) {
  return createHash('sha256').update(path).digest('hex');
}

export function desktopSessionDirectory(workspaceRoot: string) {
  return join(homedir(), '.popact', 'desktop-sessions', pathDigest(workspaceRoot));
}

export async function publishDesktopSession(path: string, session: Session & { workspaceRoot: string; profile: string | null },
  directory = desktopSessionDirectory(session.workspaceRoot)) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeAtomicText(path, JSON.stringify(session));
  const entry = join(directory, pathDigest(path) + '.json');
  let registered = false;
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeAtomicText(entry, path);
    registered = true;
  } catch (error) {
    console.warn('[MCP] Could not register the desktop session', (error as NodeJS.ErrnoException).code ?? 'unknown_error');
  }
  return async () => {
    await Promise.all([rm(path, { force: true }), registered && rm(entry, { force: true })]);
  };
}

export async function registeredDesktopSessions(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const paths = await Promise.all(entries.filter(entry => entry.isFile() && /^[a-f0-9]{64}\.json$/.test(entry.name))
    .map(entry => readFile(join(directory, entry.name), 'utf8').catch(() => '')));
  return paths.filter(path => isAbsolute(path) && basename(path) === descriptorName);
}
