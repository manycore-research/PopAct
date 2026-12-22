import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { EyeIcon, EyeOffIcon, KeyRoundIcon, LinkIcon } from 'lucide-react';
import { Button } from './components/ui/button';
import { ApiConfigDialog, type ApiSource } from './api-config-dialog';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { Select } from './components/ui/select';
import { Switch } from './components/ui/switch';
import type { Message } from './i18n/locale';
import { useLanguage } from './language';
import { blankProfile, type PluginSettings, type Profile } from './plugin-settings';
import { GenerationModelFields } from './gateway-model-picker';
import type { publicServices } from './public-services';
import { addedModels, enabledGenerationIds, configurableGenerationProviders, isConfigurableGenerationProfile,
  type GenerationAccess, type GenerationProfileBatch, type ConfigurableGenerationProvider } from '../shared/generation-profiles';

interface EditorProps {
  open: boolean;
  capability: (typeof publicServices)[number];
  settings: PluginSettings;
  finalFocus: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onSave: (batch: GenerationProfileBatch) => Promise<boolean>;
}

export function SkillAccess({ enabled, label, onChange }: {
  enabled: boolean;
  label?: string;
  onChange: (enabled: boolean) => void;
}) {
  const { t } = useLanguage();
  return <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
    <span>{t(enabled ? 'api.skillsEnabled' : 'api.skillsDisabled')}</span>
    <Switch checked={enabled} onCheckedChange={onChange} aria-label={label ?? t('api.skillAccess')} />
  </div>;
}

function initialAccess(settings: PluginSettings, id: string): GenerationAccess {
  if (enabledGenerationIds(settings).includes(id)) return settings.defaultId === id ? 'default' : 'enabled';
  return 'disabled';
}

type ConfigTab = 'connection' | 'models';
type NativeProfile = Profile & { provider: ConfigurableGenerationProvider };
interface Draft { profile: NativeProfile; access: GenerationAccess; key?: string; dirty?: boolean }
interface ProfileIssue { tab: ConfigTab; message: Message; field?: 'plugin-name' | 'plugin-endpoint' | 'plugin-key' }
function hasSavedKey(settings: PluginSettings, profile: NativeProfile) {
  const saved = settings.profiles.find(item => item.id === profile.id);
  return !!saved?.hasKey && saved.provider === profile.provider && saved.endpoint === profile.endpoint;
}

function validateProfile(settings: PluginSettings, item: Draft, requireComplete: boolean): ProfileIssue | undefined {
  const { profile, key } = item;
  if (requireComplete && !profile.name.trim()) return { tab: 'connection', message: 'api.requireDisplayName', field: 'plugin-name' };
  if (!isConfigurableGenerationProfile(profile)) {
    return { tab: 'connection', message: 'api.invalidEndpoint', field: 'plugin-endpoint' };
  }
  if (requireComplete && !hasSavedKey(settings, profile) && !key?.trim()) {
    return { tab: 'connection', message: 'api.requireKey', field: 'plugin-key' };
  }
  if (requireComplete && !profile.model.trim()) return { tab: 'models', message: 'api.requireModel' };
}

export function PluginEditor({ open, capability, settings, finalFocus, onClose, onSave }: EditorProps) {
  const { t } = useLanguage();
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const saved = settings.profiles.filter(isConfigurableGenerationProfile);
    if (saved.length) return saved.map(profile => ({ profile, access: initialAccess(settings, profile.id) }));
    const provider = configurableGenerationProviders[0];
    return [{ profile: { ...blankProfile(provider), provider, id: crypto.randomUUID(), name: provider }, access: 'disabled' }];
  });
  const [activeId, setActiveId] = useState(() => drafts[0].profile.id);
  const lastProfile = useRef(new Map<ConfigurableGenerationProvider, string>());
  const [tab, setTab] = useState<ConfigTab>('connection');
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<Message | null>(null);
  const [profileIssue, setProfileIssue] = useState<ProfileIssue>();
  const [saving, setSaving] = useState(false);
  const selected = drafts.find(item => item.profile.id === activeId)!;
  const draft = selected.profile;
  const apiKey = selected?.key ?? '';
  const source = draft.provider;
  const available = drafts.filter(item => item.profile.provider === source);
  const enabledSources = new Set<ApiSource>(drafts.filter(item => item.access !== 'disabled').map(item => item.profile.provider));
  const modelCount = addedModels(draft).length;
  const hasBoundKey = hasSavedKey(settings, draft);
  const nameInvalid = profileIssue?.field === 'plugin-name';
  const endpointInvalid = profileIssue?.field === 'plugin-endpoint';
  const keyInvalid = profileIssue?.field === 'plugin-key';

  function clearFeedback() {
    setError(null);
    setProfileIssue(undefined);
  }
  function selectProfile(profile: NativeProfile) {
    lastProfile.current.set(profile.provider, profile.id);
    setShowKey(false); clearFeedback(); setTab('connection'); setActiveId(profile.id);
  }
  function selectSource(next: ApiSource) {
    if (next === source) return;
    lastProfile.current.set(draft.provider, draft.id);
    const lastId = lastProfile.current.get(next);
    const profile = drafts.find(item => item.profile.id === lastId)?.profile ?? drafts.find(item => item.profile.provider === next)?.profile;
    if (profile) {
      selectProfile(profile);
      return;
    }
    const initial = { ...blankProfile(next), provider: next, id: crypto.randomUUID(), name: next };
    setDrafts(items => [...items, { profile: initial, access: 'disabled' }]);
    selectProfile(initial);
  }
  function editProfile(patch: Partial<NativeProfile>) {
    clearFeedback();
    setDrafts(items => items.map(item => item.profile.id === activeId ? {
      ...item,
      profile: { ...item.profile, ...patch },
      dirty: true
    } : item));
  }
  function editKey(key: string) {
    clearFeedback();
    setDrafts(items => items.map(item => item.profile.id === activeId ? { ...item, key, access: 'disabled', dirty: true } : item));
  }
  function changeAccess(enabled: boolean) {
    clearFeedback();
    if (enabled) {
      const issue = validateProfile(settings, selected, true);
      if (issue) {
        showIssue(issue);
        return;
      }
    }
    const previouslyDefault = initialAccess(settings, activeId) === 'default';
    const access = enabled ? (previouslyDefault ? 'default' : 'enabled') : 'disabled';
    setDrafts(items => items.map(item => item.profile.id === activeId ? { ...item, access, dirty: true } : item));
  }
  function showIssue(issue: ProfileIssue) {
    setTab(issue.tab);
    setProfileIssue(issue);
    if (issue.field) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLInputElement>('#' + issue.field)?.focus());
    }
  }
  function issueMessage(field?: ProfileIssue['field']) {
    if (!profileIssue || profileIssue.field !== field) return null;
    return <p id={field && `${field}-error`} role="alert" className="mt-1.5 text-xs text-destructive">
      {t(profileIssue.message)}
    </p>;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const changed = drafts.filter(item => item.dirty);
    for (const item of changed) {
      const issue = validateProfile(settings, item, item.access !== 'disabled');
      if (issue) {
        if (item.profile.id !== activeId) selectProfile(item.profile);
        showIssue(issue);
        return;
      }
    }
    setSaving(true); clearFeedback();
    try {
      const saved = await onSave({
        profiles: changed.map(({ profile, key, access }) => ({ profile, key: key?.trim() || undefined, access })),
      });
      if (saved) onClose();
      else setError('api.saveFailed');
    } catch (failure) {
      setError(failure instanceof Error && failure.message.includes('SECURE_STORAGE_UNAVAILABLE')
        ? 'api.secureStorageRequired' : 'api.saveFailed');
    } finally { setSaving(false); }
  }

  return <ApiConfigDialog<ConfigurableGenerationProvider> open={open} finalFocus={finalFocus} title={capability.name}
    icon={capability.icon} providers={configurableGenerationProviders}
    source={source} enabledSources={enabledSources} onSourceChange={selectSource} onClose={onClose}
    saving={saving} formId={formId} error={error}
    note="api.billingHint">
    <form key={activeId} ref={form} id={formId} onSubmit={submit} noValidate>
      <div className="api-profile-header">
        {available.length > 1 ?
          <Select label={t('api.selectConfig')} className="api-profile-switch" value={draft.id}
            onChange={id => {
              const profile = available.find(item => item.profile.id === id)?.profile;
              if (profile && id !== activeId) selectProfile(profile);
            }}
            items={available.map(({ profile }) => ({ value: profile.id, label: profile.name.trim() || profile.provider }))} />
          : <h3 className="api-profile-title">{draft.name.trim() || draft.provider}</h3>}
        <SkillAccess enabled={selected.access !== 'disabled'} onChange={changeAccess} />
      </div>
      <Tabs.Root value={tab} onValueChange={(next: ConfigTab) => { setTab(next); setError(null); }}>
        <Tabs.List className="api-tabs" aria-label={t(capability.name)}>
          <Tabs.Tab value="connection">{t('api.connectionSettings')}</Tabs.Tab>
          <Tabs.Tab value="models">
            {t('api.modelManagement')}
            <span className="api-model-count">{modelCount}</span>
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="connection" keepMounted>
            <div className="api-fields">
              <div><Label htmlFor="plugin-name">{t('api.displayName')}</Label>
                <Input id="plugin-name" value={draft.name} required maxLength={200}
                  aria-invalid={nameInvalid || undefined} aria-describedby={nameInvalid ? 'plugin-name-error' : undefined}
                  onChange={e => editProfile({ name: e.target.value })} />
                {issueMessage('plugin-name')}
              </div>
              <div><Label htmlFor="plugin-vendor">{t('api.providerName')}<span className="api-optional">{t('api.optional')}</span></Label>
                <Input id="plugin-vendor" value={draft.vendor} maxLength={200} onChange={e => editProfile({ vendor: e.target.value })} /></div>
              <div className="col-span-full"><Label htmlFor="plugin-endpoint">{t('api.endpoint')}</Label>
                <div className="api-input-wrap"><LinkIcon /><Input id="plugin-endpoint" type="url" readOnly={draft.provider === 'Fal.ai' || draft.provider === '火山方舟'}
                  value={draft.endpoint} maxLength={2048} autoComplete="off" spellCheck={false}
                  aria-invalid={endpointInvalid || undefined} aria-describedby={endpointInvalid ? 'plugin-endpoint-error' : undefined}
                  onChange={e => editProfile({ endpoint: e.target.value })} /></div>
                {issueMessage('plugin-endpoint')}
              </div>
              <div className="col-span-full"><Label htmlFor="plugin-key">{t('api.key')}</Label>
                <div className="api-input-wrap"><KeyRoundIcon /><Input id="plugin-key" type={showKey ? 'text' : 'password'} required={!hasBoundKey}
                  autoComplete="off" spellCheck={false} placeholder={hasBoundKey ? '••••••••••••' : undefined}
                  aria-invalid={keyInvalid || undefined} aria-describedby={keyInvalid ? 'plugin-key-error plugin-key-hint' : 'plugin-key-hint'}
                  value={apiKey} maxLength={8192} onChange={e => editKey(e.target.value)} />
                  <Button type="button" size="icon-sm" variant="ghost" className="api-reveal" disabled={!apiKey} aria-pressed={showKey}
                    aria-label={t(showKey ? 'api.hideKey' : 'api.showKey')} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOffIcon /> : <EyeIcon />}</Button>
                </div>
                {issueMessage('plugin-key')}
                <small id="plugin-key-hint">{t(hasBoundKey ? 'api.savedKeyHint' : 'api.keyCleared')}</small>
              </div>
            </div>
        </Tabs.Panel>
        <Tabs.Panel value="models" keepMounted>
            <GenerationModelFields key={draft.id + ':' + draft.endpoint} profile={draft}
              onChange={(models, modelInputs) => editProfile({ models, model: models[0] ?? '', modelInputs })} />
            {issueMessage()}
        </Tabs.Panel>
      </Tabs.Root>
    </form>
  </ApiConfigDialog>;
}
