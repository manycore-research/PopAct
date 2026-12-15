import { Input } from './components/ui/input';

export function WorkspaceSearch({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return <Input className="min-w-20 flex-1" type="search" aria-label={label} placeholder={label} value={value}
    onChange={event => onChange(event.target.value)} />;
}
