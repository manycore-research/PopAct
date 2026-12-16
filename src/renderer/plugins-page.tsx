import { publicServices, settingsKey } from './public-services';
import { useEffect, useRef, useState } from 'react';
import { Button } from './components/ui/button';
import { SidebarInset } from './components/ui/sidebar';
import { readPreference } from './lib/preferences';
import { useLanguage } from './language';
import { MediaApiEditor } from './media-api-editor';
import type { OfficialSettings } from '../shared/official-media';
import type { MediaProfile } from '../shared/media-generation';
import { PluginEditor } from './plugin-editor';
import { legacyGenerationSettings } from './plugin-settings';
import { enabledGenerationIds, isConfigurableGenerationProfile } from '../shared/generation-profiles';
import { useSession } from './session';
import { ApiServiceIcon } from './api-service-icon';

export default function ApiPage() {
  const { t } = useLanguage();
  const { signedIn, account, changeSession } = useSession();
  const [generation, setGeneration] = useState(() => legacyGenerationSettings(readPreference(settingsKey)));
  const [profileState, setProfileState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [media, setMedia] = useState<MediaProfile[] | null>();
  const [officialMedia, setOfficialMedia] = useState<OfficialSettings | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setProfileState('loading');
    window.studio.generationProfiles()
      .catch(() => window.studio.initializeGenerationProfiles(legacyGenerationSettings(localStorage.getItem(settingsKey))))
      .then(profiles => {
        if (live) { setGeneration(profiles); setProfileState('ready'); }
      }).catch(() => { if (live) setProfileState('failed'); });
    return () => { live = false; };
  }, [attempt]);
  useEffect(() => {
    let live = true;
    setOfficialMedia(undefined);
    window.studio.officialMediaSettings().then(settings => { if (live) setOfficialMedia(settings); })
      .catch(() => { if (live) setOfficialMedia(null); });
    window.studio.mediaProfiles().then(profiles => { if (live) setMedia(profiles); })
      .catch(() => { if (live) setMedia(null); });
    return () => { live = false; };
  }, [attempt, account?.siteKey]);
  const [selected, setSelected] = useState<typeof publicServices[number]>(publicServices[0]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [enablingOfficial, setEnablingOfficial] = useState(false);
  const [enableOfficialFailed, setEnableOfficialFailed] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);

  const enabled = new Set(enabledGenerationIds(generation));
  const officialGenerationEnabled = enabled.has(null);
  const settingsReady = profileState === 'ready';
  const showEnableOfficial = !signedIn || (profileState === 'ready' && !officialGenerationEnabled);
  const enabledCount = generation.profiles.filter(profile => isConfigurableGenerationProfile(profile) && enabled.has(profile.id)).length
    + Number(signedIn && officialGenerationEnabled);

  async function enableOfficialApis() {
    if (enablingOfficial || editorOpen || (signedIn && !settingsReady)) return;
    setEnablingOfficial(true);
    setEnableOfficialFailed(false);
    try {
      if (!signedIn) {
        await changeSession(true);
        return;
      }
      if (!officialGenerationEnabled) {
        setGeneration(await window.studio.selectOfficialGeneration('enabled'));
      }
    } catch {
      setEnableOfficialFailed(true);
    } finally {
      setEnablingOfficial(false);
    }
  }

  const services = <>
    <p className="mt-3 mb-5 text-sm text-muted-foreground">{t('api.skillProvidersHint')}</p>
    {(profileState === 'failed' || media === null || officialMedia === null) && <div role="alert" className="mb-3 flex items-center gap-2">
      {t('api.settingsLoadFailed')}<Button type="button" variant="outline" onClick={() => setAttempt(n => n + 1)}>{t('common.retry')}</Button>
    </div>}
    {enableOfficialFailed && <p role="alert" className="mb-3 text-sm text-destructive">{t('api.saveFailed')}</p>}
    <ul className="grid grid-cols-1 gap-[13px] min-[980px]:grid-cols-2">
      {publicServices.map(capability => {
        const { id, name, description, icon } = capability;
        const official = signedIn && (id === 'image' || id === 'video') && officialMedia?.[id].enabled;
        const customCount = media?.filter(profile => profile.kind === id && profile.enabled).length ?? 0;
        const count = id === 'generation' ? enabledCount : customCount + Number(!!official);
        const status = official && !customCount ? 'api.official' : count ? 'api.enabledCount' : 'api.unconfigured';
        const ready = id === 'generation' ? profileState === 'ready' : !!media && !!officialMedia;
        return <li key={name} className="flex min-h-[108px] items-center gap-3.5 rounded-2xl border bg-card p-4">
          <ApiServiceIcon icon={icon} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[17px] font-bold">{t(name)}</h2>
              {id !== 'render' && <span className={'rounded-md px-2 py-0.5 text-[11px] font-semibold ' + (status === 'api.unconfigured' ? 'bg-amber-100 text-amber-800'
                : status === 'api.official' ? 'bg-blue-50 text-blue-800' : 'bg-emerald-50 text-emerald-800')}>{t(status, { count })}</span>}
            </div>
            <p className="mt-1.5 text-[13px] text-muted-foreground">{t(description)}</p>
          </div>
          {id !== 'render' && <Button variant="outline" className="rounded-lg px-5 disabled:opacity-65"
            disabled={enablingOfficial || !ready}
            aria-label={t('api.editNamed', { name: t(name) })} onClick={event => { editButton.current = event.currentTarget; setSelected(capability); setEditorOpen(true); }}>{t('api.edit')}</Button>}
        </li>;
      })}
    </ul>
  </>;

  return <>
    <SidebarInset className="workspace-page block">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{t('navigation.api')}</h1>
        {showEnableOfficial && <Button type="button" disabled={enablingOfficial || (signedIn && !settingsReady)}
          onClick={enableOfficialApis}>{t('api.enableOfficialApis')}</Button>}
      </header>
      {services}
    </SidebarInset>
    {editorOpen && (selected.id === 'image' || selected.id === 'video') && media && officialMedia &&
      <MediaApiEditor key={account?.siteKey + ':' + account?.id} kind={selected.id} profiles={media} official={officialMedia[selected.id]} finalFocus={editButton}
        onClose={() => setEditorOpen(false)} onProfiles={setMedia}
        onOfficial={async change => setOfficialMedia(await window.studio.saveOfficialMediaSetting(change))} />}
    {editorOpen && selected.id === 'generation' && <PluginEditor open={editorOpen} capability={selected} finalFocus={editButton}
      settings={generation} onClose={() => setEditorOpen(false)} onSave={async batch => {
        setGeneration(await window.studio.saveGenerationProfiles(batch));
        return true;
      }} />}
  </>;
}
