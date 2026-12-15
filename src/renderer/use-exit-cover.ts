import type { ViewportSnapshot } from '../shared/project';
import { useLayoutEffect, useRef } from 'react';
import { forgetCover } from './project-cover-cache';

export function useExitCover(projectId: string) {
  const capture = useRef<(() => ViewportSnapshot) | null>(null);
  useLayoutEffect(() => {
    if (window.studio.videoSnapshot) return;
    function save() {
      if (!capture.current) return;
      try {
        const snapshot = capture.current();
        forgetCover(projectId);
        if (!window.studio.saveProjectCover(projectId, snapshot))
          console.warn('Could not persist the viewport cover for', projectId);
      } catch (error) {
        console.warn('Could not capture the viewport cover', error);
      }
    }
    window.addEventListener('beforeunload', save);
    return () => {
      window.removeEventListener('beforeunload', save);
      save();
    };
  }, [projectId]);
  return capture;
}
