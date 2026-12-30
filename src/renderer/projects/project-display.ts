import type { StudioProject } from '../../shared/project';
import type { Language, Message } from '../i18n/locale';
import { cardTimeLabel } from '../lib/card-time';

export function projectDisplayName(project: Pick<StudioProject, 'projectId' | 'name'>, t: (message: Message) => string) {
  return project.projectId === 'product-demo' && project.name === '桌面音箱' ? t('projects.desktopSpeaker') : project.name;
}

export function projectUpdateLabel(updatedAt: number, now: Date, language: Language, t: Parameters<typeof cardTimeLabel>[3]) {
  return cardTimeLabel(updatedAt, now, language, t, { minutesAgo: 'projects.updatedMinutesAgo', at: 'projects.updatedAt' });
}

export const motionNames = {
  hold: 'camera.static', push: 'camera.pushIn', pull: 'camera.pullOut', 'orbit-left': 'camera.orbitLeft', 'orbit-right': 'camera.orbitRight', keyframes: 'camera.keyframes'
} as const;
