import { useRef } from 'react';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function TimelineTrackName({ name }: { name: string }) {
  const text = useRef<HTMLSpanElement>(null);
  return <ViewportTooltip label={<span className="wrap-anywhere">{name}</span>} canOpen={() => {
    const label = text.current;
    return !!label && label.scrollWidth > label.clientWidth;
  }}>
    <span ref={text} className="block min-w-0 truncate">{name}</span>
  </ViewportTooltip>;
}
