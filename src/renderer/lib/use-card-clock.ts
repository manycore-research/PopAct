import { useEffect, useState } from 'react';
import { cardTimeRefreshDelay } from './card-time';

export function useCardClock(timestamps: readonly number[]) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number | undefined;
    function refresh() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(refresh, cardTimeRefreshDelay(timestamps, current));
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [timestamps]);
  return now;
}
