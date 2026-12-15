import type { KeyboardEvent } from 'react';

export function handleGalleryVideoSpace(event: KeyboardEvent<HTMLDivElement>, togglePlayback: () => void) {
  if (event.code !== 'Space' || event.nativeEvent.isComposing) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;

  // Consume the release as well so a focused button cannot activate.
  event.preventDefault();
  event.stopPropagation();
  if (event.type === 'keydown' && !event.repeat) togglePlayback();
}

interface PlaybackState {
  time: number;
  duration: number;
  playing: boolean;
}

export function linkGalleryVideos(local: HTMLVideoElement, render: HTMLVideoElement,
  changed: (state: PlaybackState) => void, failed: () => void) {
  const events = new AbortController();
  const videos = [local, render];
  let playing = false;
  let generation = 0;

  function duration() {
    const end = Math.min(local.duration, render.duration);
    return Number.isFinite(end) ? end : 0;
  }

  function report() {
    changed({ time: Math.min(local.currentTime, duration()), duration: duration(), playing });
  }

  function pauseBoth() {
    generation++;
    for (const video of videos) video.pause();
  }

  function stop() {
    playing = false;
    pauseBoth();
    report();
  }

  function resume() {
    if (!playing || videos.some(video => video.seeking || video.readyState < 3)) return;
    const attempt = generation;
    for (const video of videos) {
      if (!video.paused) continue;
      void video.play().catch(() => {
        if (attempt !== generation) return;
        stop();
        failed();
      });
    }
  }

  function seek(time: number) {
    pauseBoth();
    const target = Math.max(0, Math.min(duration(), time));
    for (const video of videos) {
      if (video.currentTime !== target) video.currentTime = target;
    }
    report();
    resume();
  }

  function finish() {
    stop();
    seek(duration());
  }

  function sync() {
    if (playing && local.currentTime >= duration()) {
      finish();
      return;
    }
    // Correct decoder drift without seeking the second video on every frame.
    if (playing && !local.seeking && !render.seeking && Math.abs(local.currentTime - render.currentTime) > 1 / 30) {
      render.currentTime = local.currentTime;
    }
    report();
  }

  const options = { signal: events.signal };
  for (const video of videos) {
    video.addEventListener('durationchange', report, options);
    video.addEventListener('canplay', resume, options);
    video.addEventListener('seeked', resume, options);
    video.addEventListener('waiting', () => { if (playing && video.readyState < 3) pauseBoth(); }, options);
    video.addEventListener('ended', finish, options);
    video.addEventListener('error', () => { stop(); failed(); }, options);
  }
  local.addEventListener('timeupdate', sync, options);
  report();
  if (local.error || render.error) failed();
  return {
    seek,
    toggle() {
      if (playing) {
        stop();
        seek(local.currentTime);
        return;
      }
      if (!duration()) return;
      playing = true;
      seek(local.currentTime >= duration() ? 0 : local.currentTime);
    },
    dispose() {
      events.abort();
      pauseBoth();
    }
  };
}
