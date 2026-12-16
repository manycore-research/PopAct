import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  galleryArrivalEnd, galleryArrivalFlyMs, galleryArrivalHoldMs, galleryArrivalPose, galleryArrivalStart,
  type GalleryArrivalRect,
} from '../shared/gallery-arrival';
import type { GalleryVideo } from '../shared/video-export';
import './gallery-arrival.css';

export interface GalleryArrivalCard {
  id: string;
  src: string;
  aspect: number;
  media: 'image' | 'video';
}

function galleryVideoStill(projectId: string, id: string) {
  return 'studio-video://gallery/' + id + '?project=' + encodeURIComponent(projectId) + '#t=0.001';
}

function videoAspect(src: string) {
  return new Promise<number>(resolve => {
    const video = document.createElement('video');
    const finish = (aspect: number) => {
      video.removeAttribute('src');
      video.load();
      resolve(aspect);
    };
    const timer = window.setTimeout(() => finish(16 / 9), 1500);
    video.preload = 'auto';
    video.muted = true;
    video.onloadeddata = () => {
      window.clearTimeout(timer);
      const aspect = video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 16 / 9;
      finish(aspect);
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      finish(16 / 9);
    };
    video.src = src;
  });
}

function applyRect(node: HTMLElement, rect: GalleryArrivalRect) {
  node.style.left = rect.left + 'px';
  node.style.top = rect.top + 'px';
  node.style.width = rect.width + 'px';
  node.style.height = rect.height + 'px';
  node.style.borderRadius = rect.radius + 'px';
}

export function GalleryArrivalOverlay({ card, target, onDone }: {
  card: GalleryArrivalCard;
  target: HTMLElement;
  onDone(): void;
}) {
  const cardNode = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const finish = useRef(onDone);
  finish.current = onDone;
  useEffect(() => {
    const node = cardNode.current;
    const shade = backdrop.current;
    if (!node || !shade) return;
    const start = galleryArrivalStart({ width: window.innerWidth, height: window.innerHeight }, card.aspect);
    const box = target.getBoundingClientRect();
    const end = galleryArrivalEnd(box);
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const pose = galleryArrivalPose(start, end, now - started);
      applyRect(node, pose.rect);
      shade.style.opacity = String(pose.backdrop);
      if (now - started >= galleryArrivalHoldMs + galleryArrivalFlyMs) {
        finish.current();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    applyRect(node, start);
    shade.style.opacity = '0.45';
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [card, target]);
  return createPortal(<div className="gallery-arrival" aria-hidden="true">
    <div ref={backdrop} className="gallery-arrival-backdrop" />
    <div ref={cardNode} className="gallery-arrival-card">
      {card.media === 'video'
        ? <video muted playsInline preload="auto" src={card.src} />
        : <img alt="" src={card.src} />}
    </div>
  </div>, document.body);
}

export function useGalleryArrivals(projectId: string, open: boolean) {
  const anchor = useRef<HTMLSpanElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const seen = useRef(new Set<string>());
  const queue = useRef<{ card: GalleryArrivalCard; count: number }[]>([]);
  const playing = useRef(false);
  const pendingCount = useRef(0);
  const [unseen, setUnseen] = useState(0);
  const [landTick, setLandTick] = useState(0);
  const [flight, setFlight] = useState<{ card: GalleryArrivalCard; target: HTMLElement } | null>(null);

  const playNext = useEffectEvent(() => {
    if (playing.current || openRef.current) return;
    const next = queue.current.shift();
    if (!next) return;
    const target = anchor.current;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || !target || target.getClientRects().length === 0) {
      let count = next.count;
      let extra = queue.current.shift();
      while (extra) {
        count += extra.count;
        extra = queue.current.shift();
      }
      setUnseen(current => current + count);
      return;
    }
    playing.current = true;
    pendingCount.current = next.count;
    setFlight({ card: next.card, target });
  });

  const present = useEffectEvent((cards: GalleryArrivalCard[]) => {
    const fresh = cards.filter(card => !seen.current.has(card.media + ':' + card.id));
    for (const card of fresh) seen.current.add(card.media + ':' + card.id);
    if (!fresh.length || openRef.current) return;
    const visible = fresh.filter(card => card.src);
    const card = visible[visible.length - 1];
    if (!card) {
      setUnseen(count => count + fresh.length);
      return;
    }
    queue.current.push({ card, count: fresh.length });
    playNext();
  });

  const presentLatest = useRef(present);
  presentLatest.current = present;

  const finishFlight = useEffectEvent(() => {
    playing.current = false;
    const count = pendingCount.current;
    pendingCount.current = 0;
    setFlight(null);
    if (!openRef.current && count > 0) {
      setUnseen(current => current + count);
      setLandTick(tick => tick + 1);
    }
    playNext();
  });

  useEffect(() => {
    if (!open) return;
    queue.current = [];
    playing.current = false;
    pendingCount.current = 0;
    setFlight(null);
    setUnseen(0);
    setLandTick(0);
  }, [open]);

  useEffect(() => {
    const node = anchor.current;
    if (!landTick || !node) return;
    node.classList.add('gallery-arrival-landed');
    const clear = () => node.classList.remove('gallery-arrival-landed');
    node.addEventListener('animationend', clear, { once: true });
    return () => {
      node.removeEventListener('animationend', clear);
      clear();
    };
  }, [landTick]);

  useEffect(() => {
    let version = 0;
    let active = true;
    let primed = false;
    const known = new Set<string>();
    const highlighted = new Set<string>();
    async function refresh() {
      const current = ++version;
      let videos: GalleryVideo[];
      try {
        videos = await window.studio.listGalleryVideos(projectId);
      } catch {
        return;
      }
      if (!active || current !== version) return;
      const fresh = videos.filter(video =>
        !video.verification && !known.has(video.id) && (primed || highlighted.has(video.id)));
      for (const video of videos) known.add(video.id);
      primed = true;
      highlighted.clear();
      if (!fresh.length) return;
      const newest = fresh.reduce((best, video) => video.completedAt >= best.completedAt ? video : best);
      const src = galleryVideoStill(projectId, newest.id);
      const aspect = await videoAspect(src);
      if (!active) return;
      presentLatest.current(fresh.map(video => video.id === newest.id
        ? { id: video.id, media: 'video', src, aspect }
        : { id: video.id, media: 'video', src: '', aspect: 1 }));
    }
    const offExport = window.studio.onVideoExport(job => {
      if (job.projectId !== projectId || job.state !== 'completed') return;
      highlighted.add(job.id);
      void refresh();
    });
    const offCloud = window.studio.onCloudVideosChanged(id => { if (id === projectId) void refresh(); });
    void refresh();
    return () => {
      active = false;
      version += 1;
      offExport();
      offCloud();
    };
  }, [projectId]);

  return { anchor, unseen, flight, present, finishFlight };
}
