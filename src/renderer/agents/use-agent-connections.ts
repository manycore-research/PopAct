import { useEffect, useState } from 'react';
import type { AgentConnection } from '../../shared/project';

export function useAgentConnections() {
  const [connections, setConnections] = useState<AgentConnection[] | null>([]);

  useEffect(() => {
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const next = await window.studio.listAgentConnections();
        if (active) {
          setConnections(previous => previous?.length === next.length &&
            next.every((item, i) => item.name === previous[i].name && item.state === previous[i].state &&
              item.connectedSessions === previous[i].connectedSessions) ? previous : next);
        }
      } catch {
        if (active) setConnections(null);
      } finally {
        if (active) timer = window.setTimeout(refresh, 1000);
      }
    }
    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  return connections;
}
