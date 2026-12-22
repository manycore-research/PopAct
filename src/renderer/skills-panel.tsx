import { useCallback, useEffect, useRef, useState } from 'react';
import { PlusIcon } from 'lucide-react';
import type { InstalledSkill, SkillDocument, SkillImport } from '../shared/skills';
import { Button } from './components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from './components/ui/dialog';
import { SidebarInset } from './components/ui/sidebar';
import { Empty } from './components/ui/empty';
import { Switch } from './components/ui/switch';
import { TabsRoot, TabsList, TabsTrigger, TabsPanel } from './components/ui/tabs';
import { useLanguage } from './language';
import { SkillDetails } from './skill-details';

type SkillDialog =
  | { type: 'import'; skill: SkillImport }
  | { type: 'details'; skill: SkillDocument }
  | { type: 'remove'; skill: InstalledSkill };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error);
}

export default function SkillsPage() {
  const { t } = useLanguage();
  return <SidebarInset className="workspace-page block">
    <h1 className="font-heading text-2xl font-bold tracking-tight">{t('skills.title')}</h1>
    <TabsRoot defaultValue="bundled" className="mt-5">
      <TabsList aria-label={t('skills.title')}>
        <TabsTrigger value="bundled">{t('skills.builtInSkills')}</TabsTrigger>
        <TabsTrigger value="local">{t('skills.mySkills')}</TabsTrigger>
      </TabsList>
      <TabsPanel value="bundled"><SkillsPanel bundled /></TabsPanel>
      <TabsPanel value="local"><SkillsPanel bundled={false} /></TabsPanel>
    </TabsRoot>
  </SidebarInset>;
}

function SkillsPanel({ bundled }: { bundled: boolean }) {
  const { t } = useLanguage();
  const [skills, setSkills] = useState<InstalledSkill[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<SkillDialog | null>(null);
  const pendingToggles = useRef(new Set<string>());
  const [savingSkills, setSavingSkills] = useState<ReadonlySet<string>>(() => new Set());
  const listRequests = useRef({ started: 0, applied: 0 });

  const reload = useCallback(async () => {
    const requests = listRequests.current;
    const request = ++requests.started;
    const items = await window.studio.listSkills();
    if (request > requests.applied) {
      requests.applied = request;
      setSkills(items);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void reload()
      .catch(err => { if (active) setError(errorMessage(err)); })
      .finally(() => { if (active) setBusy(false); });
    const unsubscribe = window.studio.onSkillsChanged(() => {
      void reload()
        .catch(err => { if (active) setError(errorMessage(err)); });
    });
    return () => {
      active = false;
      const requests = listRequests.current;
      requests.applied = requests.started;
      unsubscribe();
    };
  }, [reload]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  const copy = bundled ? 'bundled' : 'imported';
  async function toggleSkill(name: string, enabled: boolean) {
    const pending = pendingToggles.current;
    if (busy || pending.has(name)) return;
    pending.add(name);
    setSavingSkills(new Set(pending));
    setError('');
    try {
      await window.studio.setSkillEnabled(name, enabled, copy);
      await reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      pending.delete(name);
      setSavingSkills(new Set(pending));
    }
  }

  async function confirm() {
    if (dialog?.type === 'import') await window.studio.installSkill(dialog.skill.token);
    else if (dialog?.type === 'remove') await window.studio.removeSkill(dialog.skill.name);
    await reload();
  }

  const dialogTitle = dialog?.type === 'import' ? (dialog.skill.update ? 'skills.update' : 'skills.import') : 'skills.removeSkill';

  const importedNames = new Set(skills.filter(skill => !skill.bundled).map(skill => skill.name));
  const visible = skills.filter(skill => Boolean(skill.bundled) === bundled);
  return <section aria-label={t(bundled ? 'skills.builtInSkills' : 'skills.mySkills')} aria-busy={busy} className="mt-5">
    {!bundled && <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{t('skills.discoveryHint')}</p>
      <Button disabled={busy} onClick={() => void run(async () => {
        const skill = await window.studio.chooseSkill();
        if (skill) setDialog({ type: 'import', skill });
      })}><PlusIcon />{t('skills.addLocal')}</Button>
    </div>}
    {error && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-3">
      <p className="min-w-0 flex-1 break-words">{t('skills.operationFailed')} {error}</p>
      <Button variant="outline" disabled={busy} onClick={() => void run(reload)}>{t('skills.refresh')}</Button>
    </div>}
    {!busy && !error && !visible.length && <Empty title={t(bundled ? 'skills.emptyBuiltin' : 'skills.emptyLocal')} />}
    <ul className="grid gap-3">{visible.map(skill =>
      <li key={skill.name} className="flex flex-wrap items-center gap-4 rounded-2xl border bg-card p-5">
        <div className="min-w-0 flex-[1_1_270px]">
          <h2 className="break-all font-semibold">{skill.name}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{skill.description}</p>
          {bundled && importedNames.has(skill.name) &&
            <p className="mt-2 text-sm text-muted-foreground">{t('skills.importTakesPriority')}</p>}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-4">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () =>
              setDialog({ type: 'details', skill: await window.studio.readSkill(skill.name, copy) }))}>{t('skills.details')}</Button>
            <span aria-hidden="true" className="vertical-divider" />
            <label className="flex items-center gap-2 text-sm">
              <Switch size="sm" checked={skill.enabled} disabled={busy || savingSkills.has(skill.name)}
                className={'not-data-disabled:cursor-pointer data-checked:not-data-disabled:hover:border-primary/80 ' +
                  'data-checked:not-data-disabled:hover:bg-primary/80 ' +
                  'data-unchecked:not-data-disabled:hover:bg-[color-mix(in_oklch,var(--input),var(--foreground)_12%)]'}
                aria-label={t('skills.enableNamed', { name: skill.name })}
                onCheckedChange={enabled => void toggleSkill(skill.name, enabled)} />
              {t(skill.enabled ? 'skills.enabled' : 'skills.disabled')}
            </label>
          </div>
          {!bundled && <Button size="sm" variant="ghost" disabled={busy}
            onClick={() => setDialog({ type: 'remove', skill })}>{t('skills.remove')}</Button>}
        </div>
      </li>
    )}</ul>
    {dialog && <Dialog open onOpenChange={open => { if (!open) setDialog(null); }}>
      {dialog.type === 'details' ? <SkillDetails skill={dialog.skill} /> : <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-xl">
        <DialogTitle className="pr-8">{t(dialogTitle)}</DialogTitle>
        <div className="grid gap-2">
          <h3 className="break-all font-semibold">{dialog.skill.name}</h3>
          <DialogDescription>{dialog.skill.description}</DialogDescription>
        </div>
        {dialog.type === 'remove' && <p>{t('skills.removeCopyHint')}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setDialog(null)}>{t('common.cancel')}</Button>
          <Button onClick={() => { void run(confirm); setDialog(null); }}>{t(dialogTitle)}</Button>
        </DialogFooter>
      </DialogContent>}
    </Dialog>}
  </section>;
}
