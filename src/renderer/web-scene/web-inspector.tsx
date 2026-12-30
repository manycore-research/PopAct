import type { StudioBridge } from '../../shared/project';
import type { WebObject } from '../../shared/web-scene';
import { LightColorPicker } from '../inspector/light-color-picker';
import { InspectorDisabledHint } from '../inspector/inspector-disabled-hint';
import { NumberField } from '../inspector/camera-inspector-fields';
import { Input } from '../components/ui/input';
import { Switch } from '../components/ui/switch';
import { useLanguage } from '../i18n/language';

type Change = NonNullable<Parameters<StudioBridge['moveObject']>[0]['webChanges']>[number];

export function WebProperties({ object, locked, change }: {
  object: WebObject; locked: boolean; change(patch: Change): void;
}) {
  const { t } = useLanguage();
  const { objectId } = object;
  return <section className="camera-property-group">
    <InspectorDisabledHint disabled={locked}>
      <label className="camera-field-heading">{t('web.visible')}
        <Switch checked={object.visible} disabled={locked} onCheckedChange={visible => change({ objectId, visible })}/>
      </label>
    </InspectorDisabledHint>
    {object.properties.map(({ id, type, name, value, min, max }) => {
      const save = (next: typeof value) => {
        if (value !== next) change({ objectId, properties: [{ id, value: next }] });
      };
      if (type === 'color' && typeof value === 'string') {
        return <div key={id} className="camera-field-heading">{name}
          <LightColorPicker label={name} color={value} disabled={locked} onChange={save}/>
        </div>;
      }
      return <InspectorDisabledHint key={id} disabled={locked}>
        <label className="camera-field-heading">{name}
          {typeof value === 'boolean' ? <Switch checked={value} disabled={locked} onCheckedChange={save}/> :
            typeof value === 'number' ? <NumberField label={name} value={value} min={min} max={max}
              disabled={locked} precision={type === 'integer' ? 0 : 4} change={save}/> :
            <Input key={value} disabled={locked} maxLength={4096} defaultValue={value}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') e.currentTarget.value = value;
                if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
              }}
              onBlur={e => save(e.currentTarget.value)}/>}
        </label>
      </InspectorDisabledHint>;
    })}
  </section>;
}
