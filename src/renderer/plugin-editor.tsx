import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { CheckIcon, EyeIcon, EyeOffIcon, KeyRoundIcon, LinkIcon } from 'lucide-react';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { ApiConfigDialog, type ApiSource } from './api-config-dialog';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from './components/ui/popover';
import { Select } from './components/ui/select';
import { Switch } from './components/ui/switch';
import type { Message } from './i18n/locale';
import { useLanguage } from './language';
import { blankProfile, type PluginSettings, type Profile } from './plugin-settings';
import { useSession } from './session';
import { GenerationModelFields, GenerationModelRow } from './gateway-model-picker';
import type { publicServices } from './public-services';
import { addedModels, enabledGenerationIds, configurableGenerationProviders, isConfigurableGenerationProfile,
  type GenerationAccess, type GenerationProfileBatch, type ConfigurableGenerationProvider } from '../shared/generation-profiles';

const officialModelName = 'Lux3D G1';

function OfficialModelDetails({ signedIn }: { signedIn: boolean }) {
  const { t } = useLanguage();
  const [supportsImages, setSupportsImages] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void window.studio?.g1Settings().then(settings => {
      if (active) setSupportsImages(settings.available && settings.imagePrice != null);
    }).catch(() => {});
    return () => { active = false; };
  }, [signedIn]);
  return <section className="grid gap-3">
    <h4 className="text-[15px] font-semibold">{t('api.officialModels')}</h4>
    <ul className="rounded-lg border">
      <GenerationModelRow name={officialModelName}>
        <Badge variant="secondary">{t(supportsImages ? 'api.textAndImage' : 'api.textOnly')}</Badge>
      </GenerationModelRow>
    </ul>
    <div className="text-sm text-muted-foreground">
      <p>{t('api.sceneDraftDescription')}</p>
      <div className="mt-4">
        <h4 className="mb-2 font-semibold text-foreground">{t('api.useCases')}</h4>
        <ul className="grid gap-2 sm:grid-cols-2">
          {([supportsImages ? 'api.generateFromTextOrImage' : 'api.generateFromText', 'api.previewUseCases'] as const).map(item =>
            <li key={item} className="flex items-start gap-2 rounded-lg border p-3">
              <CheckIcon className="mt-1 size-4 shrink-0 text-emerald-700" aria-hidden="true" />{t(item)}
            </li>
          )}
        </ul>
      </div>
    </div>
  </section>;
}

interface EditorProps {
  open: boolean;
  capability: (typeof publicServices)[number];
  settings: PluginSettings;
  finalFocus: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onSave: (batch: GenerationProfileBatch) => Promise<boolean>;
}

export function SkillAccess({ enabled, label, onChange, onSignIn }: {
  enabled: boolean;
  label?: string;
  onChange: (enabled: boolean) => void;
  onSignIn?: () => void;
}) {
  const { t } = useLanguage();
  const [loginOpen, setLoginOpen] = useState(false);
  return <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
    <span>{t(enabled ? 'api.skillsEnabled' : 'api.skillsDisabled')}</span>
    {onSignIn ? <Popover open={loginOpen} onOpenChange={setLoginOpen}>
      <PopoverTrigger render={<Switch checked={false} readOnly nativeButton render={<button type="button" />}
        aria-label={label ?? t('api.skillAccess')} />} />
      <PopoverContent align="end" className="w-max max-w-[calc(100vw-2rem)] gap-3 rounded-xl">
        <PopoverTitle className="text-sm">{t('api.luxRealLoginRequired')}</PopoverTitle>
        <Button type="button" size="sm" className="self-end" onClick={() => {
          setLoginOpen(false);
          onSignIn();
        }}>{t('session.signIn')}</Button>
      </PopoverContent>
    </Popover> : <Switch checked={enabled} onCheckedChange={onChange} aria-label={label ?? t('api.skillAccess')} />}
  </div>;
}

function initialAccess(settings: PluginSettings, id: string | null): GenerationAccess {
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
  const { signedIn, account, changeSession } = useSession();
  const formId = useId();
  const videoExampleTitleId = formId + '-video-example';
  const form = useRef<HTMLFormElement>(null);
  const generation = capability.id === 'generation';
  const officialSourceLabel = generation ? 'api.aholoOfficial' : 'api.luxRealOfficial';
  const CapabilityIcon = capability.icon;
  const [drafts, setDrafts] = useState<Draft[]>(() => generation
    ? settings.profiles.filter(isConfigurableGenerationProfile).map(profile => ({ profile, access: initialAccess(settings, profile.id) }))
    : []);
  const [activeId, setActiveId] = useState<string | null>(null);
  const lastProfile = useRef(new Map<ConfigurableGenerationProvider, string>());
  const [tab, setTab] = useState<ConfigTab>('connection');
  const [officialAccess, setOfficialAccess] = useState(() => initialAccess(settings, null));
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<Message | null>(null);
  const [profileIssue, setProfileIssue] = useState<ProfileIssue>();
  const [saving, setSaving] = useState(false);
  const selected = drafts.find(item => item.profile.id === activeId);
  const draft = selected?.profile;
  const apiKey = selected?.key ?? '';
  const source = draft?.provider ?? 'official';
  const available = drafts.filter(item => item.profile.provider === source);
  const effectiveOfficialAccess = signedIn ? officialAccess : 'disabled';
  const officialEnabled = effectiveOfficialAccess !== 'disabled';
  const enabledSources = new Set<ApiSource>(drafts.filter(item => item.access !== 'disabled').map(item => item.profile.provider));
  if (officialEnabled) enabledSources.add('official');
  const modelCount = draft ? addedModels(draft).length : generation ? 1 : undefined;
  const hasBoundKey = !!draft && hasSavedKey(settings, draft);
  const nameInvalid = profileIssue?.field === 'plugin-name';
  const endpointInvalid = profileIssue?.field === 'plugin-endpoint';
  const keyInvalid = profileIssue?.field === 'plugin-key';

  function clearFeedback() {
    setError(null);
    setProfileIssue(undefined);
  }
  function selectProfile(profile?: NativeProfile) {
    if (profile) lastProfile.current.set(profile.provider, profile.id);
    setShowKey(false); clearFeedback(); setTab('connection'); setActiveId(profile?.id ?? null);
  }
  function selectSource(next: ApiSource) {
    if (next === source) return;
    if (draft) lastProfile.current.set(draft.provider, draft.id);
    if (next === 'official') { selectProfile(); return; }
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
    if (enabled && selected) {
      const issue = validateProfile(settings, selected, true);
      if (issue) {
        showIssue(issue);
        return;
      }
    }
    const previouslyDefault = initialAccess(settings, activeId) === 'default';
    const access = enabled ? (previouslyDefault ? 'default' : 'enabled') : 'disabled';
    if (!draft) setOfficialAccess(access);
    else setDrafts(items => items.map(item => item.profile.id === activeId ? { ...item, access, dirty: true } : item));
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
        officialAccess: effectiveOfficialAccess !== initialAccess(settings, null) ? effectiveOfficialAccess : undefined
      });
      if (saved) onClose();
      else setError('api.saveFailed');
    } catch (failure) {
      setError(failure instanceof Error && failure.message.includes('SECURE_STORAGE_UNAVAILABLE')
        ? 'api.secureStorageRequired' : 'api.saveFailed');
    } finally { setSaving(false); }
  }

  return <ApiConfigDialog<ConfigurableGenerationProvider> open={open} finalFocus={finalFocus} title={capability.name}
    icon={capability.icon} providers={generation ? configurableGenerationProviders : []}
    officialSourceLabel={officialSourceLabel}
    source={source} enabledSources={enabledSources} onSourceChange={selectSource} onClose={onClose}
    saving={saving} formId={formId} error={error}
    note={draft && generation ? 'api.billingHint' : undefined}>
    <form key={activeId} ref={form} id={formId} onSubmit={submit} noValidate>
      <div className="api-profile-header">
        {draft && available.length > 1 ?
          <Select label={t('api.selectConfig')} className="api-profile-switch" value={draft.id}
            onChange={id => {
              const profile = available.find(item => item.profile.id === id)?.profile;
              if (profile && id !== activeId) selectProfile(profile);
            }}
            items={available.map(({ profile }) => ({ value: profile.id, label: profile.name.trim() || profile.provider }))} />
          : <h3 className="api-official-title">{draft ? draft.name.trim() || draft.provider
            : generation ? officialModelName : t(capability.name)}</h3>}
        <SkillAccess enabled={selected ? selected.access !== 'disabled' : officialEnabled} onChange={changeAccess}
          onSignIn={!draft && !signedIn ? () => void changeSession(true) : undefined} />
      </div>
      <Tabs.Root value={tab} onValueChange={(next: ConfigTab) => { setTab(next); setError(null); }}>
        <Tabs.List className="api-tabs" aria-label={t(capability.name)}>
          <Tabs.Tab value="connection">{t('api.connectionSettings')}</Tabs.Tab>
          <Tabs.Tab value="models">
            {t(generation ? 'api.modelManagement' : 'api.serviceCapabilities')}
            {modelCount !== undefined && <span className="api-model-count">{modelCount}</span>}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="connection" keepMounted>
          {draft ?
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
            : <>
              <dl className="api-fields">
                <div>
                  <dt>{t('api.provider')}</dt>
                  <dd className="api-connection-value">{t(officialSourceLabel)}</dd>
                </div>
                <div>
                  <dt>{t('api.connectionAccount')}</dt>
                  <dd className="api-connection-value">{account?.name || t(signedIn ? 'api.connected' : 'session.signedOut')}</dd>
                </div>
              </dl>
              <p className="mt-4 rounded-lg bg-muted p-3 text-xs text-muted-foreground">{t('api.availabilityHint')}</p>
            </>}
        </Tabs.Panel>
        <Tabs.Panel value="models" keepMounted>
          {draft ? <>
            <GenerationModelFields key={draft.id + ':' + draft.endpoint} profile={draft}
              onChange={(models, modelInputs) => editProfile({ models, model: models[0] ?? '', modelInputs })} />
            {issueMessage()}
          </> : generation ? <OfficialModelDetails key={account ? account.siteKey + ':' + account.id : 'signed-out'} signedIn={signedIn} /> : <>
            <p className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm text-muted-foreground">
              <CapabilityIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {t(capability.description)}
            </p>
            {capability.id === 'video' && <section className="mt-5 grid gap-3" aria-labelledby={videoExampleTitleId}>
              <h4 id={videoExampleTitleId} className="font-semibold">{t('api.videoExample')}</h4>
              <div aria-hidden="true" className="aspect-[2/3] w-full max-w-56 rounded-xl bg-muted" />
            </section>}
          </>}
        </Tabs.Panel>
      </Tabs.Root>
    </form>
  </ApiConfigDialog>;
}
