import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { BoxIcon, RefreshCwIcon, XIcon } from 'lucide-react';
import { addedModels, falEndpointMode, presetGenerationModels,
  type ConfigurableGenerationProvider, type GatewayModel, type GenerationProfile, type ModelInputSupport } from '../shared/generation-profiles';
import { Button } from './components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from './components/ui/dialog';
import { Input } from './components/ui/input';
import { Select } from './components/ui/select';
import type { Message } from './i18n/locale';
import { useLanguage } from './language';

interface ModelFieldsProps {
  profile: GenerationProfile & { provider: ConfigurableGenerationProvider };
  onChange: (models: string[], inputs?: GenerationProfile['modelInputs']) => void;
}

export function ModelPicker({ models, catalog, loading, error, refresh, loadMore, finalFocus, onClose, onApply }: {
  models: string[];
  catalog: GatewayModel[];
  loading: boolean;
  error: Message | null;
  refresh?: () => void;
  loadMore?: () => void;
  finalFocus: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onApply: (models: string[]) => void;
}) {
  const { t } = useLanguage();
  const [selected, setSelected] = useState(() => new Set(models));
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const all = new Map(catalog.map(model => [model.id, model]));
  for (const id of [...models, ...selected]) {
    if (!all.has(id)) all.set(id, { id });
  }
  const term = query.trim().toLowerCase();
  const eligible = [...all.values()];
  const visible = eligible.filter(model => (!onlySelected || selected.has(model.id)) &&
    (model.id.toLowerCase().includes(term) || model.owner?.toLowerCase().includes(term)));
  function check(ids: string[], checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent initialFocus={search} finalFocus={finalFocus} showCloseButton={false}
      className="flex h-[min(560px,86dvh)] flex-col gap-4 rounded-2xl sm:max-w-xl">
      <div className="flex items-center justify-between gap-3">
        <DialogTitle>{t('api.selectModels')}</DialogTitle>
        {refresh && <Button type="button" variant="ghost" size="icon-sm" aria-label={t('api.refreshModels')}
          disabled={loading} onClick={refresh}>
          <RefreshCwIcon className={loading ? 'animate-spin' : ''} />
        </Button>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input ref={search} type="search" className="min-w-40 flex-1 rounded-lg" aria-label={t('api.searchModels')} placeholder={t('api.searchModels')}
          value={query} onChange={event => setQuery(event.target.value)} />
        <Button type="button" variant="ghost" size="sm" disabled={!visible.some(m => !selected.has(m.id))}
          onClick={() => check(visible.map(m => m.id), true)}>{t('common.selectAll')}</Button>
        <Button type="button" variant="ghost" size="sm" disabled={!visible.some(m => selected.has(m.id))}
          onClick={() => check(visible.map(m => m.id), false)}>{t('api.deselectAll')}</Button>
      </div>
      <div className="flex justify-between gap-3 text-xs text-muted-foreground">
        <span aria-live="polite">{t('api.selectedCount', { selected: eligible.filter(m => selected.has(m.id)).length, total: eligible.length })}</span>
        <label className="flex items-center gap-2"><input type="checkbox" checked={onlySelected}
          onChange={event => setOnlySelected(event.target.checked)} />{t('api.selectedOnly')}</label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border" aria-busy={loading}>
        {error && <p role="alert" className="p-3 text-sm text-destructive">{t(error)}</p>}
        {visible.map(model => <label key={model.id} className="flex cursor-pointer items-center gap-3 border-b px-3 py-2.5 last:border-0 hover:bg-muted">
          <input type="checkbox" checked={selected.has(model.id)} onChange={event => check([model.id], event.target.checked)} />
          <span className="min-w-0 flex-1 break-all">{model.id}</span>
          {model.owner && <span className="max-w-1/3 truncate text-xs text-muted-foreground">{model.owner}</span>}
        </label>)}
        {loadMore && <Button type="button" variant="ghost" disabled={loading} onClick={loadMore}>{t('api.moreModels')}</Button>}
        {!visible.length && !error && <p role="status" className="p-3 text-muted-foreground">
          {t(loading ? 'common.loading' : 'api.noMatchingModels')}</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="button" onClick={() => onApply([...selected])}>{t('api.apply')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function GenerationModelRow({ name, children }: { name: string; children: ReactNode }) {
  return <li className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 px-3 py-2.5">
    <span className="flex min-w-0 items-center gap-2 break-all font-mono text-[13px]">
      <BoxIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground max-sm:hidden" />{name}
    </span>
    {children}
  </li>;
}

export function GenerationModelFields({ profile, onChange }: ModelFieldsProps) {
  const { t } = useLanguage();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalog, setCatalog] = useState(() => presetGenerationModels(profile.provider));
  const remoteCatalog = profile.provider !== '火山方舟';
  const [loading, setLoading] = useState(remoteCatalog);
  const [error, setError] = useState<Message | null>(null);
  const [attempt, setAttempt] = useState(0);
  const models = addedModels(profile);
  useEffect(() => {
    if (!catalogOpen || !remoteCatalog) return;
    let live = true;
    setLoading(true);
    setError(null);
    window.studio.listNativeGenerationModels(profile.provider)
      .then(models => { if (live) setCatalog(models); })
      .catch(() => { if (live) setError('api.modelListFailed'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [catalogOpen, attempt, profile.provider, remoteCatalog]);
  const catalogButton = useRef<HTMLButtonElement>(null);
  const byId = new Map(catalog.map(model => [model.id, model]));
  function fixedInput(id: string) {
    const input = byId.get(id)?.input;
    if (input === 'text' || input === 'image') return input;
    if (profile.provider === 'Fal.ai') return falEndpointMode(id);
  }
  function apply(next: string[]) {
    const inputs: Record<string, ModelInputSupport> = Object.create(null);
    for (const id of next) {
      const support = fixedInput(id) ?? profile.modelInputs?.[id];
      if (support) inputs[id] = support;
    }
    onChange(next, Object.keys(inputs).length ? inputs : undefined);
    setCatalogOpen(false);
  }
  return <section className="grid gap-3">
    <div className="api-model-tools flex flex-wrap items-center gap-2">
      <h4 className="mr-auto text-[15px] font-semibold">{t('api.addedModels')}</h4>
      <Button ref={catalogButton} type="button" variant="outline" onClick={() => setCatalogOpen(true)}>
        {t('api.selectModels')}</Button>
    </div>
    {models.length > 0 ?
      <ul className="divide-y rounded-lg border">
        {models.map(model => <GenerationModelRow key={model} name={model}>
          {fixedInput(model) ? <span className="text-xs text-muted-foreground">{t(fixedInput(model) === 'image' ? 'api.imageOnly' : 'api.textOnly')}</span>
            : <Select<ModelInputSupport> variant="field" className="api-select h-7 w-auto pl-2 text-xs"
              label={t('api.modelInputType', { model })} value={profile.modelInputs?.[model] ?? 'both'}
              items={[{ value: 'both', label: t('api.textAndImage') }, { value: 'text', label: t('api.textOnly') }, { value: 'image', label: t('api.imageOnly') }]}
              onChange={support => onChange(models, { ...profile.modelInputs, [model]: support })} />}
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t('api.removeModel', { model })}
            onClick={() => apply(models.filter(id => id !== model))}><XIcon /></Button>
        </GenerationModelRow>)}
      </ul>
      : <p className="rounded-lg border p-5 text-center text-sm text-muted-foreground">{t('api.emptyModels')}</p>}
    {catalogOpen && <ModelPicker models={models} catalog={catalog} loading={loading} error={error}
      refresh={remoteCatalog ? () => setAttempt(value => value + 1) : undefined} finalFocus={catalogButton}
      onClose={() => setCatalogOpen(false)} onApply={apply} />}
  </section>;
}
