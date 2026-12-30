import { useRef, useState, type CSSProperties } from 'react';
import { limitTimelineName } from '../../shared/timeline-names';
import { Input } from '../components/ui/input';

export function TimelineNameInput({ name, label, style, finish }: {
  name: string; label: string; style?: CSSProperties; finish(name?: string): void;
}) {
  const [value, setValue] = useState(name);
  const initialName = useRef(name);
  const composing = useRef(false);
  return <Input type="text" autoFocus aria-label={label} className="timeline-name-input"
    data-clip-name={!!style || undefined} style={style} value={value}
    onFocus={event => event.currentTarget.select()}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={event => {
      composing.current = false;
      setValue(limitTimelineName(event.currentTarget.value));
    }}
    onChange={event => setValue(composing.current ? event.currentTarget.value : limitTimelineName(event.currentTarget.value))}
    onBlur={event => {
      const next = event.currentTarget.value.trim();
      finish(next && next !== initialName.current ? limitTimelineName(next).trim() : undefined);
    }}
    onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') finish();
      else event.currentTarget.blur();
    }}/>;
}
