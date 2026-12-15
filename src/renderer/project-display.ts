import type { StudioProject } from '../shared/project';
import type { Language, Message } from './i18n/locale';
import { cardTimeLabel } from './card-time';

export function projectDisplayName(project: Pick<StudioProject, 'projectId' | 'name'>, t: (message: Message) => string) {
  return project.projectId === 'product-demo' && project.name === '桌面音箱' ? t('projects.desktopSpeaker') : project.name;
}

export function projectUpdateLabel(updatedAt: number, now: Date, language: Language, t: Parameters<typeof cardTimeLabel>[3]) {
  return cardTimeLabel(updatedAt, now, language, t, { minutesAgo: 'projects.updatedMinutesAgo', at: 'projects.updatedAt' });
}

export function projectRenderStatusLabel(
  status: 'gallery.coverUnseen' | 'gallery.coverRendering',
  videoCount: number,
  imageCount: number,
  t: (message: Message, params: Record<string, string | number>) => string,
) {
  const videos = videoCount > 0 ? t('gallery.coverVideoCount', { count: videoCount }) : '';
  const images = imageCount > 0 ? t('gallery.coverImageCount', { count: imageCount }) : '';
  const counts = videos && images ? t('gallery.coverCounts', { videos, images }) : videos || images;
  return counts ? t(status, { counts }) : '';
}

export const motionNames = {
  hold: 'camera.static', push: 'camera.pushIn', pull: 'camera.pullOut', 'orbit-left': 'camera.orbitLeft', 'orbit-right': 'camera.orbitRight', keyframes: 'camera.keyframes'
} as const;
