import { useEffect, useState } from 'react';
import type { AgentConnection } from '../../shared/project';

export function useAgentConnections() {
  const [connections, setConnections] = useState<AgentConnection[] | null>([]);

  useEffect(() => {
    let active = true;
    let timer: number;
    let version = 0;
    const unsubscribe = window.studio.onAgentConnectionsChanged(items => {
      version++;
      setConnections(items);
    });
    async function refresh() {
      const before = version;
      try {
        const next = await window.studio.listAgentConnections();
        if (active && version === before) {
          setConnections(previous => previous?.length === next.length &&
            next.every((item, i) => item.name === previous[i].name && item.state === previous[i].state &&
              item.connectedSessions === previous[i].connectedSessions) ? previous : next);
        }
      } catch {
        if (active && version === before) setConnections(null);
      } finally {
        if (active) timer = window.setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => {
      active = false;
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, []);

  return connections;
}
