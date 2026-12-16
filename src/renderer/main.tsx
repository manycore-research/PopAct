import type { PageRequest } from '../shared/navigation';
import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { initializeLanguage, prefetchLanguages } from './i18n/locale';
import { SessionProvider } from './session';
import { legacyGenerationSettings } from './plugin-settings';
import { settingsKey } from './public-services';
import { OfficialMediaConfirmationHost } from './official-media-confirmation-dialog';
import { Spinner } from './components/ui/spinner';
import './theme.css';
import './style.css';

const App = lazy(() => import('./app').then(module => ({ default: module.App })));
document.documentElement.dataset.platform = window.studio.platform;

if (window.studio.videoSnapshot) {
  const bridge = window.studio.videoSnapshot;
  void import('./video-snapshot').then(module => module.mountVideoSnapshot(bridge))
    .catch(error => bridge.ready(String(error)));
} else {
  startEditor();
}

function startEditor() {
  // Runs on every renderer launch, including launches which open a project directly.
  // Main accepts the legacy snapshot once. A storage read failure preserves all existing choices.
  try {
    const legacy = legacyGenerationSettings(localStorage.getItem(settingsKey));
    void window.studio.initializeGenerationProfiles(legacy).catch(() => undefined);
  } catch { /* The API editor can retry after local storage becomes available. */ }

  window.studio.onModelLibraryRequest(async request => {
    const { modelLibrary } = await import('./model-library');
    return modelLibrary(request);
  });

  void initializeLanguage().then(() => {
    const root = createRoot(document.getElementById('root')!);
    function render(request?: PageRequest) {
      root.render(<>
        <SessionProvider directNavigation={!!request}>
          <Suspense fallback={<main aria-busy="true" className="col-span-full grid place-items-center"><Spinner /></main>}>
            <App requestedPage={request} />
          </Suspense>
        </SessionProvider>
        <OfficialMediaConfirmationHost />
      </>);
    }
    render();
    window.studio.onOpenPage(render);
    if (typeof requestIdleCallback === 'function') requestIdleCallback(prefetchLanguages);
    else setTimeout(prefetchLanguages, 2000);
  });
}
