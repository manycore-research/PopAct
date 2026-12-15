import { useEffect, useState, useSyncExternalStore } from 'react';
import { cloudRenderActivity } from '../shared/cloud-render-activity';
import type { GalleryItem } from '../shared/frame-render';
import { useSession } from './session';
import { readPreference, savePreference } from './lib/preferences';

type RenderState =
  | { state: 'rendering' }
  | { state: 'failed'; refunded: boolean }
  | { state: 'ready'; completedAt: number; expiresAt: number; previewUrl: string; save(): Promise<void> };

export type OfflineVideo = RenderState & {
  id: string;
  createdAt: number;
  poster?: string;
  remove(): Promise<void>;
};

const projects = new Map<string, readonly OfflineVideo[]>();
const empty: readonly OfflineVideo[] = [];
const noFrames: readonly GalleryItem[] = [];
const sessionSeen = new Map<string, number>();
const changes = new EventTarget();
const subscribe = (notify: () => void) => {
  changes.addEventListener('change', notify);
  return () => changes.removeEventListener('change', notify);
};

export function replaceOfflineVideos(siteKey: string, accountId: string, projectId: string, videos: readonly OfflineVideo[]) {
  projects.set(JSON.stringify([siteKey, accountId, projectId]), [...videos]);
  changes.dispatchEvent(new Event('change'));
}

export function useOfflineGallery(projectId: string) {
  const { account } = useSession();
  const key = JSON.stringify([account?.siteKey, account?.id, projectId]);
  const [frames, setFrames] = useState<{ key: string; items: GalleryItem[] }>();
  const signedIn = !!account;
  useEffect(() => {
    if (!signedIn) return;
    let version = 0;
    const refresh = async () => {
      const current = ++version;
      try {
        const items = await window.studio.listFrames(projectId);
        if (version === current) setFrames({ key, items });
      } catch {
        if (version === current) setFrames(last => last?.key === key ? last : { key, items: [] });
      }
    };
    const off = window.studio.onFramesChanged(() => { void refresh(); });
    void refresh();
    return () => { version++; off(); };
  }, [projectId, key, signedIn]);
  const frameItems = signedIn && frames?.key === key ? frames.items : noFrames;
  const storageKey = 'studio.gallery.seen.' + key;
  const videos = useSyncExternalStore(subscribe, () => projects.get(key) ?? empty);
  const seen = useSyncExternalStore(subscribe, () => sessionSeen.get(key) ?? (Number(readPreference(storageKey)) || 0));
  const activity = cloudRenderActivity([], frameItems, videos, seen);
  return { videos, ...activity, markSeen() {
    if (activity.latestCompletion <= seen) return;
    sessionSeen.set(key, activity.latestCompletion);
    savePreference(storageKey, String(activity.latestCompletion));
    changes.dispatchEvent(new Event('change'));
  }, async remove(video: OfflineVideo) {
    await video.remove();
    projects.set(key, (projects.get(key) ?? empty).filter(item => item.id !== video.id));
    changes.dispatchEvent(new Event('change'));
  } };
}
