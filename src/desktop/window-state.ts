import { screen, type BrowserWindow } from 'electron';
import { renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const rectangle = z.object({ x: z.int32(), y: z.int32(), width: z.int32().positive(), height: z.int32().positive() });
const windowState = z.object({
  bounds: rectangle, displayId: z.int(), workArea: rectangle,
  maximized: z.boolean(), fullScreen: z.boolean()
});

export async function readWindowState(filename: string) {
  try {
    const state = windowState.parse(JSON.parse(await readFile(filename, 'utf8')));
    const displays = screen.getAllDisplays();
    const display = displays.find(display => display.id === state.displayId) ?? screen.getPrimaryDisplay();
    const area = display.workArea;
    const previous = state.workArea;
    // Keep intentional placements across displays as long as the title bar is reachable.
    const { x: left, y: top, width: savedWidth } = state.bounds;
    const titleBarVisible = displays.some(({ workArea }) =>
      top + 16 >= workArea.y && top + 16 < workArea.y + workArea.height &&
      Math.min(left + savedWidth, workArea.x + workArea.width) - Math.max(left, workArea.x) >= 64);
    if (display.id === state.displayId && area.x === previous.x && area.y === previous.y &&
        area.width === previous.width && area.height === previous.height && titleBarVisible) return state;

    const width = Math.min(state.bounds.width, area.width);
    const height = Math.min(state.bounds.height, area.height);
    const x = area.x + Math.max(0, Math.min(state.bounds.x - previous.x, area.width - width));
    const y = area.y + Math.max(0, Math.min(state.bounds.y - previous.y, area.height - height));
    return { ...state, bounds: { x, y, width, height } };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Could not restore window state', error);
    return undefined;
  }
}

export function rememberWindowState(window: BrowserWindow, filename: string) {
  function snapshot() {
    const bounds = window.getNormalBounds();
    const display = screen.getDisplayMatching(bounds);
    return { bounds, displayId: display.id, workArea: display.workArea,
      maximized: window.isMaximized(), fullScreen: window.isFullScreen() };
  }

  let latest = snapshot();
  let timer: NodeJS.Timeout | undefined;
  function capture() {
    if (!window.isMinimized()) latest = snapshot();
  }
  function save() {
    clearTimeout(timer);
    // The close handler must finish the commit before Electron exits.
    try {
      writeFileSync(filename + '.tmp', JSON.stringify(latest), { mode: 0o600 });
      renameSync(filename + '.tmp', filename);
    } catch (error) {
      console.warn('Could not save window state', error);
    }
  }
  function scheduleSave() {
    capture();
    clearTimeout(timer);
    timer = setTimeout(save, 350);
  }
  window.on('move', scheduleSave);
  window.on('resize', scheduleSave);
  window.on('maximize', scheduleSave);
  window.on('unmaximize', scheduleSave);
  window.on('enter-full-screen', scheduleSave);
  window.on('leave-full-screen', scheduleSave);
  window.on('close', () => { capture(); save(); });
}
