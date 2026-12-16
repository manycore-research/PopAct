import { BoxIcon, ImageIcon, LayersIcon, VideoIcon } from 'lucide-react';
import type { ServiceId } from './plugin-settings';

export const publicServices = [
  { id: 'generation', skillName: 'studio-generate-model', name: 'api.generate3d', description: 'api.generateFromTextOrImage', icon: BoxIcon },
  { id: 'image', skillName: 'studio-generate-image', name: 'api.generateImage', description: 'api.generateImageDescription', icon: ImageIcon },
  { id: 'video', skillName: 'studio-generate-video', name: 'api.generateVideo', description: 'api.generateVideoDescription', icon: VideoIcon },
  { id: 'render', skillName: 'studio-render-scene', name: 'api.render3d', description: 'api.renderDescription', icon: LayersIcon },
] as const satisfies ReadonlyArray<{ id: ServiceId; skillName: string; name: string; description: string; icon: typeof BoxIcon }>;

export const settingsKey = 'studio.plugins.3d-generation';
