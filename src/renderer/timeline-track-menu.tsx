import { ContextMenu } from '@base-ui/react/context-menu';
import type { ReactElement } from 'react';

export function TimelineTrackMenu({ name, children, items }: {
  name: string; children: ReactElement; items: { label: string; disabled: boolean; run(): void }[];
}) {
  return <ContextMenu.Root>
    <ContextMenu.Trigger render={children}/>
    <ContextMenu.Portal><ContextMenu.Positioner className="z-50">
      <ContextMenu.Popup className="camera-edit-menu" aria-label={name}>
        {items.map((item, index) => <ContextMenu.Item key={index} disabled={item.disabled} onClick={item.run}>{item.label}</ContextMenu.Item>)}
      </ContextMenu.Popup>
    </ContextMenu.Positioner></ContextMenu.Portal>
  </ContextMenu.Root>;
}
