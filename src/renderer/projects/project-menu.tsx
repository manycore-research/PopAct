import { useRef, useState } from 'react';
import { ChevronDownIcon } from 'lucide-react';
import { maxEditorCameras, type ShootingCamera } from '../../shared/cinematography';
import { maxAssetMiB } from '../../shared/asset-limits';
import type { Message } from '../i18n/locale';
import { ProjectAssetPicker } from '../asset-library/project-asset-picker';
import type { ProjectImportResult, ProjectImportSource, ProjectMenuAction, StudioProject } from '../../shared/project';
import { Button } from '../components/ui/button';
import { Spinner } from '../components/ui/spinner';
import { Select } from '../components/ui/select';
import { CreateProjectDialog } from './create-project-dialog';
import { useLanguage } from '../i18n/language';
import { InlineProjectName } from './inline-project-name';

const importErrors = {
  changed: 'projects.importSceneChanged', fileTooLarge: 'assets.sizeLimit', cameraLimit: 'camera.limitReached',
  invalidPath: 'projects.invalidCameraPath', failed: 'projects.sceneImportFailed'
} satisfies Record<Exclude<ProjectImportResult, 'imported' | 'cancelled'>, Message>;

export function useProjectMenuActions({ project, initialCamera, locked }: {
  project: Pick<StudioProject, 'projectId' | 'revision'>; initialCamera?: ShootingCamera; locked: boolean;
}) {
  const { t } = useLanguage();
  const [createOpen, setCreateOpen] = useState(false);
  const [libraryImport, setLibraryImport] = useState<{ selectImportedModel: boolean }>();
  const libraryOpen = !!libraryImport;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Message>();
  const pending = useRef(false);
  const { projectId, revision } = project;

  async function run(action: () => Promise<void>, failure: Message) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try { await action(); }
    catch { setError(failure); }
    finally { pending.current = false; setBusy(false); }
  }

  function importSource(source: ProjectImportSource, selectImportedModel: boolean) {
    if (locked) return;
    void run(async () => {
      const result = await window.studio.importIntoProject({ projectId, expectedRevision: revision,
        requestId: crypto.randomUUID(), source, selectImportedModel });
      if (result === 'imported') setLibraryImport(undefined);
      else if (result !== 'cancelled') setError(importErrors[result]);
    }, 'projects.sceneImportFailed');
  }

  function chooseAction(action: ProjectMenuAction, selectImportedModel = false) {
    if (pending.current) return;
    setError(undefined);
    switch (action) {
      case 'create': setCreateOpen(true); break;
      case 'duplicate':
        void run(async () => { await window.studio.duplicateProject(projectId, t('projects.copySuffix')); }, 'projects.duplicateFailed');
        break;
      case 'libraryModel': if (!locked) setLibraryImport({ selectImportedModel }); break;
      case 'localModel': importSource({ kind: action }, selectImportedModel); break;
      case 'cameraPath': importSource({ kind: action, initialCamera }, false); break;
    }
  }

  return {
    busy, chooseAction, createOpen, setCreateOpen, libraryOpen,
    importLibraryAsset(asset: { id: string; name: string }) {
      if (libraryImport) importSource({ kind: 'libraryModel', localAssetId: asset.id, name: asset.name }, libraryImport.selectImportedModel);
    },
    closeLibrary() { setLibraryImport(undefined); setError(undefined); },
    errorText: error && t(error, { limit: maxAssetMiB, count: maxEditorCameras })
  };
}

export function ProjectMenu({ project, locked, actions }: {
  project: Pick<StudioProject, 'projectId' | 'name'>; locked: boolean; actions: ReturnType<typeof useProjectMenuActions>;
}) {
  const { t } = useLanguage();
  const { busy, chooseAction, createOpen, setCreateOpen, libraryOpen, closeLibrary, importLibraryAsset, errorText } = actions;
  return <>
    <div className="flex min-w-0 items-center">
      <h1 className="min-w-0">
        <InlineProjectName project={project} disabled={locked || busy} placement="header" />
      </h1>
      <Select<ProjectMenuAction> label={t('assets.moreActions')} value={null} disabled={busy} onChange={chooseAction} showTooltip
        items={[
          { value: 'create', label: t('projects.createNew') },
          { value: 'duplicate', label: t('projects.duplicate') },
          { value: 'localModel', label: t('projects.localModel'), disabled: locked, separatorBefore: true },
          { value: 'libraryModel', label: t('projects.libraryModel'), disabled: locked }
        ]}
        trigger={
          <Button size="icon-xs" variant="ghost" className="size-5 rounded-md aria-expanded:bg-transparent aria-expanded:hover:bg-muted">
            {busy ? <Spinner /> : <ChevronDownIcon aria-hidden="true" className="size-3.5" />}
          </Button>
        } />
    </div>
    {errorText && !libraryOpen && <span className="text-xs text-destructive" role="alert">
      {errorText}
    </span>}
    {libraryOpen && <ProjectAssetPicker busy={busy} locked={locked} error={errorText} close={closeLibrary} select={importLibraryAsset} />}
    <CreateProjectDialog open={createOpen} onOpenChange={setCreateOpen} />
  </>;
}
