import { Copy, FilePlus2, FolderOpen, Library } from 'lucide-react';
import { useRef, useState } from 'react';
import { maxEditorCameras, type ShootingCamera } from '../../shared/cinematography';
import { maxAssetMiB } from '../../shared/asset-limits';
import type { Message } from '../i18n/locale';
import { ProjectAssetPicker } from '../asset-library/project-asset-picker';
import type { ProjectImportResult, ProjectImportSource, ProjectMenuAction, StudioProject } from '../../shared/project';
import { Button } from '../components/ui/button';
import { CreateProjectDialog } from './create-project-dialog';
import { useLanguage } from '../i18n/language';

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
    busy, locked, chooseAction, createOpen, setCreateOpen, libraryOpen,
    importLibraryAsset(asset: { id: string; name: string }) {
      if (libraryImport) importSource({ kind: 'libraryModel', localAssetId: asset.id, name: asset.name }, libraryImport.selectImportedModel);
    },
    closeLibrary() { setLibraryImport(undefined); setError(undefined); },
    errorText: error && t(error, { limit: maxAssetMiB, count: maxEditorCameras })
  };
}

export function ProjectMenu({ actions }: {
  actions: ReturnType<typeof useProjectMenuActions>;
}) {
  const { t } = useLanguage();
  const { busy, chooseAction, createOpen, setCreateOpen, libraryOpen, errorText } = actions;
  return <>
    <div className="grid">
      {([
        ['create', 'projects.createNew', FilePlus2],
        ['duplicate', 'projects.duplicate', Copy]
      ] as const).map(([action, label, Icon]) => <Button key={action} variant="ghost" size="sm"
        className="w-full justify-start gap-2.5 rounded-lg" disabled={busy} onClick={() => chooseAction(action)}>
        <Icon aria-hidden="true"/>{t(label)}
      </Button>)}
    </div>
    <div className="grid border-t pt-1">
      {([
        ['localModel', 'projects.localModel', FolderOpen],
        ['libraryModel', 'projects.libraryModel', Library]
      ] as const).map(([action, label, Icon]) => <Button key={action} variant="ghost" size="sm"
        className="w-full justify-start gap-2.5 rounded-lg" disabled={busy || actions.locked} onClick={() => chooseAction(action)}>
        <Icon aria-hidden="true"/>{t(label)}
      </Button>)}
    </div>
    {errorText && !libraryOpen && <span className="max-w-60 px-3 text-xs text-destructive" role="alert">
      {errorText}
    </span>}
    <CreateProjectDialog open={createOpen} onOpenChange={setCreateOpen} />
  </>;
}

export function ModelImportDialog({ locked, actions }: {
  locked: boolean; actions: ReturnType<typeof useProjectMenuActions>;
}) {
  const { busy, libraryOpen, closeLibrary, importLibraryAsset, errorText } = actions;
  return libraryOpen ? <ProjectAssetPicker busy={busy} locked={locked} error={errorText}
    close={closeLibrary} select={importLibraryAsset} /> : null;
}
