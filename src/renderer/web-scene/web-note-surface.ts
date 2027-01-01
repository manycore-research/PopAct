import type { DisplayedProject } from '../../shared/project';
import type { WebScene } from '../../shared/web-scene';
import type { WebFrame } from '../../shared/web-scene-protocol';
import type { NoteFrame, NoteSurface } from '../preview/note-surface';
import { pictureRect, sameView } from '../preview/shot-note';
import type { PreviewTile } from '../preview/shot-preview';

type RenderedTile = {
  tile: PreviewTile;
  frame: WebFrame;
  pick(x: number, y: number, passive: boolean): Promise<string | undefined>;
};

export function webNoteSurface(scene: WebScene, project: () => DisplayedProject,
  rendered: (cameraId: string) => RenderedTile | undefined): NoteSurface {
  function locate(note: NoteFrame) {
    const current = project();
    const shot = rendered(note.cameraId);
    if (!shot || current.projectId !== note.projectId || current.revision !== note.revision ||
      shot.frame.revision !== note.revision || Math.round(shot.frame.timeMs) !== note.timeMs) return;
    if (note.view && shot.frame.view && !sameView({ kind: 'scene', view: note.view }, { kind: 'scene', view: shot.frame.view })) return;
    const { width, height } = shot.tile.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const picture = pictureRect(width, height, note.aspect);
    return { ...shot, picture, page: pictureRect(width, height, scene.width / scene.height) };
  }
  return {
    freeView: scene.camera === 'studio' && scene.cameraSpace !== '2d',
    async capture(note) {
      const shot = locate(note);
      if (!shot || scene.mode !== 'seekable') return;
      const data = await window.studio.captureWebNote(note.projectId, { sourceHash: scene.sourceHash,
        frame: shot.frame, crop: { left: 0, top: 0, right: 1, bottom: 1 } });
      if (!data) return;
      const image = new Image();
      image.src = data;
      await image.decode();
      const { page, picture } = shot;
      if (Math.abs(page.width - picture.width) < .01 && Math.abs(page.height - picture.height) < .01)
        return { source: image };
      const scale = Math.min(image.width / page.width, 1280 / Math.max(picture.width, picture.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(image, (page.left - picture.left) * scale, (page.top - picture.top) * scale,
        page.width * scale, page.height * scale);
      return { source: canvas };
    },
    async pick(note, point, passive = false) {
      const shot = locate(note);
      if (!shot) return;
      const { left, top, width, height } = shot.picture;
      const id = await shot.pick(left + point.x * width, top + point.y * height, passive);
      if (id && locate(note)?.frame === shot.frame && project().webScene?.objects.some(o => o.objectId === id && o.visible))
        return { kind: 'object', id };
    }
  };
}
