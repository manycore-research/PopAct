import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { EyeIcon, EyeOffIcon, ImageIcon, KeyRoundIcon, LinkIcon, VideoIcon, XIcon } from 'lucide-react';
import { mediaEndpoints, mediaModels, mediaPresets, mediaProviders, type MediaKind, type MediaProfile, type MediaProvider } from '../shared/media-generation';
import { ApiConfigDialog } from './api-config-dialog';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { Button } from './components/ui/button';
import { GenerationModelRow, ModelPicker } from './gateway-model-picker';
import { SkillAccess } from './plugin-editor';
import type { Message } from './i18n/locale';
import { useLanguage } from './language';

function MediaModelPicker({ draft, finalFocus, onClose, onApply }: {
  draft: Draft; finalFocus: RefObject<HTMLButtonElement | null>; onClose: () => void; onApply: (models: string[]) => void;
}) {
  const { provider, kind, key } = draft;
  const [ids, setIds] = useState<string[]>(mediaPresets[provider][kind]);
  const [error, setError] = useState<Message | null>(null);
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [request, setRequest] = useState<{ cursor?: string }>({});
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    window.studio.listMediaModels(kind, provider, key.trim() || undefined, request.cursor)
      .then(({ models, nextCursor }) => {
        if (!live) return;
        setIds(previous => [...new Set([...(request.cursor ? previous : []), ...models])]);
        setNextCursor(nextCursor);
      })
      .catch(failure => {
        if (live) setError(String(failure).includes('API_KEY_REQUIRED') ? 'api.requireKey' : 'api.modelListFailed');
      }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [kind, provider, key, request]);
  return <ModelPicker models={draft.models} catalog={ids.map(id => ({ id }))} loading={loading} error={error}
    refresh={() => setRequest({})} loadMore={nextCursor ? () => setRequest({ cursor: nextCursor }) : undefined} finalFocus={finalFocus} onClose={onClose} onApply={onApply} />;
}

type Draft = MediaProfile & { key: string; dirty: boolean };

export function MediaApiEditor({ kind, profiles, finalFocus, onClose, onProfiles }: {
  kind: MediaKind; profiles: MediaProfile[]; finalFocus: RefObject<HTMLButtonElement | null>;
  onClose: () => void; onProfiles: (profiles: MediaProfile[]) => void;
}) {
  const { t } = useLanguage();
  const formId = useId();
  const [tab, setTab] = useState<'connection' | 'models'>('connection');
  const [picker, setPicker] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const catalogButton = useRef<HTMLButtonElement>(null);
  const [source, setSource] = useState<MediaProvider>(mediaProviders[0]);
  const [drafts, setDrafts] = useState<Draft[]>(() => mediaProviders.map(provider => ({
    kind, provider, enabled: false, hasKey: false, name: provider, vendor: provider, models: [mediaModels[provider][kind]], ...profiles.find(p => p.provider === provider && p.kind === kind),
    key: '', dirty: false
  })));
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState<Message | null>(null);
  const current = drafts.find(d => d.provider === source)!;
  const enabled = new Set<MediaProvider>(drafts.filter(d => d.enabled).map(d => d.provider));
  function change(patch: Partial<Pick<Draft, 'key' | 'enabled' | 'name' | 'vendor' | 'models'>>) {
    setIssue(null);
    setDrafts(items => items.map(d => d.provider === source ? { ...d, ...patch, dirty: true } : d));
  }
  function selectSource(next: MediaProvider) {
    setSource(next);
    setShowKey(false);
    setTab('connection');
    setPicker(false);
    setIssue(null);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const changed = drafts.filter(d => d.dirty);
    for (const draft of changed) {
      if (!draft.enabled) continue;
      const issue = !draft.name.trim() ? 'api.requireDisplayName' : !draft.hasKey && !draft.key.trim() ? 'api.requireKey'
        : !draft.models.length ? 'api.requireModel' : null;
      if (issue) {
        selectSource(draft.provider);
        if (issue === 'api.requireModel') setTab('models');
        setIssue(issue);
        return;
      }
    }
    setSaving(true);
    try {
      if (changed.length) onProfiles(await window.studio.saveMediaProfiles(changed.map(({ kind, provider, enabled, name, vendor, models, key }) =>
        ({ kind, provider, enabled, name, vendor, models, key: key.trim() || undefined }))));
      onClose();
    } catch (failure) {
      setIssue(failure instanceof Error && failure.message.includes('SECURE_STORAGE_UNAVAILABLE') ? 'api.secureStorageRequired' : 'api.saveFailed');
    } finally { setSaving(false); }
  }
  const title: Message = kind === 'image' ? 'api.generateImage' : 'api.generateVideo';
  return <ApiConfigDialog<MediaProvider> open title={title}
    icon={kind === 'image' ? ImageIcon : VideoIcon}
    formId={formId} finalFocus={finalFocus} providers={mediaProviders} enabledSources={enabled} source={source}
    onClose={onClose} onSourceChange={selectSource} saving={saving} error={issue}
    note="api.billingHint">
    <form id={formId} onSubmit={save}>
      <div className="api-profile-header">
        <div>
          <h3 className="api-profile-title">{current.name.trim() || current.provider}</h3>
        </div>
        <SkillAccess enabled={current.enabled} onChange={enabled => change({ enabled })} />
      </div>
      <Tabs.Root value={tab} onValueChange={(next: 'connection' | 'models') => setTab(next)}>
        <Tabs.List className="api-tabs" aria-label={t(title)}>
          <Tabs.Tab value="connection">{t('api.connectionSettings')}</Tabs.Tab>
          <Tabs.Tab value="models">{t('api.modelManagement')}
            {current && <span className="api-model-count">{current.models.length}</span>}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="connection">
          <div className="api-fields">
            <div><Label htmlFor="media-name">{t('api.displayName')}</Label>
              <Input id="media-name" value={current.name} maxLength={200} onChange={e => change({ name: e.target.value })} /></div>
            <div><Label htmlFor="media-vendor">{t('api.providerName')}<span className="api-optional">{t('api.optional')}</span></Label>
              <Input id="media-vendor" value={current.vendor} maxLength={200} onChange={e => change({ vendor: e.target.value })} /></div>
            <div className="col-span-full"><Label htmlFor="media-endpoint">{t('api.endpoint')}</Label>
              <div className="api-input-wrap"><LinkIcon /><Input id="media-endpoint" readOnly value={mediaEndpoints[current.provider]} /></div></div>
            <div className="col-span-full"><Label htmlFor="media-api-key">{t('api.key')}</Label>
              <div className="api-input-wrap"><KeyRoundIcon /><Input id="media-api-key" type={showKey ? 'text' : 'password'}
                value={current.key} autoComplete="off" spellCheck={false} maxLength={8192} placeholder={current.hasKey ? '••••••••••••' : undefined}
                onChange={e => change({ key: e.target.value })} />
                <Button type="button" size="icon-sm" variant="ghost" className="api-reveal" disabled={!current.key}
                  aria-pressed={showKey} aria-label={t(showKey ? 'api.hideKey' : 'api.showKey')} onClick={() => setShowKey(!showKey)}>
                  {showKey ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
              </div>
              <small>{t(current.hasKey ? 'api.savedKeyHint' : 'api.keyCleared')}</small>
            </div>
          </div>
        </Tabs.Panel>
        <Tabs.Panel value="models">
          <section className="grid gap-3">
            <div className="api-model-tools flex flex-wrap items-center gap-2">
              <h4 className="mr-auto text-[15px] font-semibold">{t('api.addedModels')}</h4>
              <Button ref={catalogButton} type="button" variant="outline" onClick={() => setPicker(true)}>{t('api.selectModels')}</Button>
            </div>
            {current.models.length ? <ul className="divide-y rounded-lg border">
              {current.models.map(id => <GenerationModelRow key={id} name={id}>
                <span className="text-xs text-muted-foreground">{t('api.textOnly')}</span>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={t('api.removeModel', { model: id })}
                  onClick={() => change({ models: current.models.filter(model => model !== id) })}><XIcon /></Button>
              </GenerationModelRow>)}
            </ul> : <p className="rounded-lg border p-5 text-center text-sm text-muted-foreground">{t('api.emptyModels')}</p>}
            {picker && <MediaModelPicker draft={current} finalFocus={catalogButton} onClose={() => setPicker(false)}
              onApply={models => { change({ models }); setPicker(false); }} />}
          </section>
        </Tabs.Panel>
      </Tabs.Root>
    </form>
  </ApiConfigDialog>;
}
