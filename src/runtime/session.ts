import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export interface Session { port: number; token: string }
export function sessionFile() {
  const directory = process.env.STUDIO_USER_DATA
    ? resolve(process.env.STUDIO_USER_DATA) : join(homedir(), '.popact');
  return join(directory, 'runtime-session.json');
}
