import type { GalleryItem } from './frame-render';
import type { CloudVideoTask } from './video-export';

// These are the stages the gallery treats as an in-progress cloud render.
// Stalled and failed states stay out of the cover count.
const renderingVideoStates = new Set<CloudVideoTask['state']>(['submitting', 'preparing', 'rendering', 'saving']);
const renderingImageStates = new Set<GalleryItem['state']>([
  'preparing', 'uploading', 'importing', 'submitting', 'rendering', 'saving',
]);

export interface CloudRenderActivity {
  renderingVideos: number;
  renderingImages: number;
  unseenVideos: number;
  unseenImages: number;
  /** Newest completion time of a ready cloud render, in epoch milliseconds. */
  latestCompletion: number;
}

type OfflineCloudVideo = {
  id: string;
  state: 'rendering' | 'failed' | 'ready';
  completedAt?: number;
};

function readyTime(completedAt: number | undefined) {
  return completedAt && completedAt > 0 ? completedAt : 0;
}

export function cloudRenderActivity(
  jobs: readonly Pick<CloudVideoTask, 'requestId' | 'state' | 'completedAt'>[],
  frames: readonly Pick<GalleryItem, 'source' | 'state' | 'completedAt'>[],
  offlineVideos: readonly OfflineCloudVideo[],
  seen: number,
): CloudRenderActivity {
  const jobIds = new Set(jobs.map(job => job.requestId));
  let renderingVideos = 0;
  let unseenVideos = 0;
  let latestCompletion = 0;
  for (const job of jobs) {
    if (renderingVideoStates.has(job.state)) renderingVideos += 1;
    const completedAt = job.state === 'ready' ? readyTime(job.completedAt) : 0;
    if (!completedAt) continue;
    latestCompletion = Math.max(latestCompletion, completedAt);
    if (completedAt > seen) unseenVideos += 1;
  }
  for (const video of offlineVideos) {
    if (jobIds.has(video.id)) continue;
    if (video.state === 'rendering') renderingVideos += 1;
    const completedAt = video.state === 'ready' ? readyTime(video.completedAt) : 0;
    if (!completedAt) continue;
    latestCompletion = Math.max(latestCompletion, completedAt);
    if (completedAt > seen) unseenVideos += 1;
  }
  let renderingImages = 0;
  let unseenImages = 0;
  for (const frame of frames) {
    if (frame.source !== 'cloud') continue;
    if (renderingImageStates.has(frame.state)) renderingImages += 1;
    const completedAt = frame.state === 'ready' ? readyTime(frame.completedAt) : 0;
    if (!completedAt) continue;
    latestCompletion = Math.max(latestCompletion, completedAt);
    if (completedAt > seen) unseenImages += 1;
  }
  return { renderingVideos, renderingImages, unseenVideos, unseenImages, latestCompletion };
}
