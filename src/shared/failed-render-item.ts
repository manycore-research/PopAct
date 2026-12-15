import type { GalleryItem } from './frame-render';
import type { CloudVideoTask } from './video-export';

export type FailedRenderItem = GalleryItem | CloudVideoTask | {
  id: string;
  createdAt: number;
  state: 'failed';
  refunded: boolean;
};
