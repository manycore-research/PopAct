import { publicServices, settingsKey } from './public-services';
import { useEffect, useRef, useState } from 'react';
import { Button } from './components/ui/button';
import { SidebarInset } from './components/ui/sidebar';
import { readPreference } from './lib/preferences';
import { useLanguage } from './language';
import { MediaApiEditor } from './media-api-editor';
import type { MediaProfile } from '../shared/media-generation';
import { PluginEditor } from './plugin-editor';
import { legacyGenerationSettings } from './plugin-settings';
import { enabledGenerationIds, isConfigurableGenerationProfile } from '../shared/generation-profiles';
import { ApiServiceIcon } from './api-service-icon';

export default function ApiPage() {
  const { t } = useLanguage();
  const [generation, setGeneration] = useState(() => legacyGenerationSettings(readPreference(settingsKey)));
  const [profileState, setProfileState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [media, setMedia] = useState<MediaProfile[] | null>();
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
    window.studio.mediaProfiles().then(profiles => { if (live) setMedia(profiles); })
      .catch(() => { if (live) setMedia(null); });
    return () => { live = false; };
  }, [attempt]);
  const [selected, setSelected] = useState<typeof publicServices[number]>(publicServices[0]);
  const [editorOpen, setEditorOpen] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);

  const enabled = new Set(enabledGenerationIds(generation));
  const enabledCount = generation.profiles.filter(profile => isConfigurableGenerationProfile(profile) && enabled.has(profile.id)).length;

  const services = <>
    <p className="mt-3 mb-5 text-sm text-muted-foreground">{t('api.skillProvidersHint')}</p>
    {(profileState === 'failed' || media === null) && <div role="alert" className="mb-3 flex items-center gap-2">
      {t('api.settingsLoadFailed')}<Button type="button" variant="outline" onClick={() => setAttempt(n => n + 1)}>{t('common.retry')}</Button>
    </div>}
    <ul className="grid grid-cols-1 gap-[13px] min-[980px]:grid-cols-2">
      {publicServices.map(capability => {
        const { id, name, description, icon } = capability;
        const customCount = media?.filter(profile => profile.kind === id && profile.enabled).length ?? 0;
        const count = id === 'generation' ? enabledCount : customCount;
        const status = count ? 'api.enabledCount' : 'api.unconfigured';
        const ready = id === 'generation' ? profileState === 'ready' : !!media;
        return <li key={name} className="flex min-h-[108px] items-center gap-3.5 rounded-2xl border bg-card p-4">
          <ApiServiceIcon icon={icon} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[17px] font-bold">{t(name)}</h2>
              <span className={'rounded-md px-2 py-0.5 text-[11px] font-semibold ' + (status === 'api.unconfigured' ? 'bg-amber-100 text-amber-800'
                : 'bg-emerald-50 text-emerald-800')}>{t(status, { count })}</span>
            </div>
            <p className="mt-1.5 text-[13px] text-muted-foreground">{t(description)}</p>
          </div>
          <Button variant="outline" className="rounded-lg px-5 disabled:opacity-65"
            disabled={!ready}
            aria-label={t('api.editNamed', { name: t(name) })} onClick={event => { editButton.current = event.currentTarget; setSelected(capability); setEditorOpen(true); }}>{t('api.edit')}</Button>
        </li>;
      })}
    </ul>
  </>;

  return <>
    <SidebarInset className="workspace-page block">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{t('navigation.api')}</h1>
      </header>
      {services}
    </SidebarInset>
    {editorOpen && (selected.id === 'image' || selected.id === 'video') && media &&
      <MediaApiEditor kind={selected.id} profiles={media} finalFocus={editButton}
        onClose={() => setEditorOpen(false)} onProfiles={setMedia} />}
    {editorOpen && selected.id === 'generation' && <PluginEditor open={editorOpen} capability={selected} finalFocus={editButton}
      settings={generation} onClose={() => setEditorOpen(false)} onSave={async batch => {
        setGeneration(await window.studio.saveGenerationProfiles(batch));
        return true;
      }} />}
  </>;
}
