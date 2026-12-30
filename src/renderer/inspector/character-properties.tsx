import { useMemo, useState, type ReactNode } from 'react';
import { UserRound } from 'lucide-react';
import type { ModelObject } from '../../shared/modeling';
import type { Vector3 } from '../../shared/project';
import { readLocalAssets } from '../asset-library/asset-library';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { useLanguage } from '../i18n/language';
import { NumberField } from './camera-inspector-fields';
import type { Message } from '../i18n/locale';
import type { CameraWorkspaceEdits } from '../camera/camera-workspace-edits';

export type CharacterEdit = CameraWorkspaceEdits['editModel'];
type Properties = { model: ModelObject; locked: boolean; edit: CharacterEdit };

export function CharacterBinding({ model, locked, edit }: Properties) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const bound = model.characterBinding;
  const cover = useMemo(() => bound?.assetId && readLocalAssets().find(item => item.id === bound.assetId)?.cover, [bound?.assetId]);
  return <div className="character-binding">
    {bound && <div className="character-identity">{cover ? <img src={cover} alt=""/> : <UserRound aria-hidden="true"/>}<div><strong>{bound.name}</strong>
      <small>{t('assets.source')} · {t(bound.assetId ? 'assets.local' : 'api.custom')}</small></div></div>}
    <div className="flex gap-2">
      <Dialog open={open} onOpenChange={value => {
        if (value) setName(bound?.name ?? model.name);
        setOpen(value);
      }}>
        <DialogTrigger render={<Button variant="secondary" size="xs" disabled={locked}/>}>
          {t(bound ? 'character.changeBinding' : 'character.bind')}
        </DialogTrigger>
        <DialogContent><DialogTitle>{t('character.bind')}</DialogTitle>
          <label>{t('character.roleName')}<input className="character-input" maxLength={100} value={name}
            onChange={e => setName(e.target.value)}/></label>
          <Button disabled={locked || !name.trim() || name.trim() === bound?.name} onClick={() =>
            edit({ objectId: model.objectId, characterBinding: { name: name.trim() } }, () => setOpen(false))}>
            {t('character.bind')}</Button>
        </DialogContent>
      </Dialog>
      {bound && <Button variant="ghost" size="xs" disabled={locked}
        onClick={() => edit({ objectId: model.objectId, characterBinding: null })}>{t('timeline.detachTemplate')}</Button>}
    </div>
  </div>;
}

export function CharacterVector({ field, value, disabled, disabledReason, change, keys, preview, hint, focus }: {
  field: 'position' | 'rotation'; value: Vector3; disabled: boolean; change(axis: number, n: number): void; keys?: ReactNode;
  preview?(axis: number, n?: number): void; hint?: string; disabledReason?: Message; focus?(): void;
}) {
  const { t } = useLanguage();
  return <div className="camera-field" title={disabled ? undefined : hint}><div className="camera-field-heading">
    <span>{t(field === 'position' ? 'camera.position' : 'viewport.rotate')}</span>{keys}</div>
    <div className="camera-vector" onFocus={focus}>{value.map((n, axis) => <NumberField key={axis}
      label={t(field === 'position' ? 'camera.positionAxis' : 'camera.axisRotation', { axis: 'XYZ'[axis] })}
      axis={'XYZ'[axis]} unit={field === 'rotation' ? '°' : undefined} precision={2} compact min={-10000} max={10000}
      value={n} disabled={disabled} disabledReason={disabledReason}
      preview={next => preview?.(axis, next)} change={next => change(axis, next)}/>)}</div>
  </div>;
}

export function StaticPoses({ model, locked, edit }: Properties) {
  const { t } = useLanguage();
  const poses = model.staticPoses ?? [];
  if (!poses.length) return <p className="pb-3 text-muted-foreground">{t('character.noPoses')}</p>;
  return <section className="camera-property-group">
    <h4>{t('character.poses')}</h4>
    <div className="character-pose-grid">{poses.map(pose =>
      <Button key={pose.name} variant="secondary" size="xs" disabled={locked}
        aria-pressed={pose.parts.length === model.parts.length && pose.parts.every((p, i) => {
          const part = model.parts[i];
          return p.key === part.key && p.position.every((n, axis) => n === (part.offset?.[axis] ?? 0)) &&
            p.rotation.every((n, axis) => n === (part.rotation?.[axis] ?? 0));
        })}
        onClick={() => edit({ objectId: model.objectId, applyStaticPose: pose.name })}>{pose.name}</Button>)}</div>
  </section>;
}
