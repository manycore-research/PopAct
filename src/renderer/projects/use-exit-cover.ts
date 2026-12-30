import type { ProjectCoverCapture } from '../../shared/project';
import { useLayoutEffect, useRef } from 'react';
import { forgetCover } from './project-cover-cache';

export function useExitCover(projectId: string) {
  const capture = useRef<(() => ProjectCoverCapture | undefined) | null>(null);
  useLayoutEffect(() => {
    if (window.studio.videoSnapshot) return;
    function save() {
      if (!capture.current) return;
      try {
        const snapshot = capture.current();
        if (!snapshot) return;
        if (window.studio.saveProjectCover(projectId, snapshot)) forgetCover(projectId);
        else console.warn('Could not persist the viewport cover for', projectId);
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
