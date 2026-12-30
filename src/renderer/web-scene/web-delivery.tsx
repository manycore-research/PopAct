import { createContext, useContext, useState, type ReactNode } from 'react';
import type { StudioProject } from '../../shared/project';
import { checkDelivery, type DeliveryFormat } from '../../shared/web-delivery';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';

type Review = (format: DeliveryFormat, accept: () => void, objectId?: string) => void;
const Delivery = createContext<{ review: Review; time: number } | null>(null);

export function useWebDelivery() {
  return useContext(Delivery);
}

export function WebDelivery({ project, time, children }: {
  project: StudioProject; time: number; children: ReactNode;
}) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<{ report: ReturnType<typeof checkDelivery>; accept(): void }>();
  const review: Review = (format, accept, objectId) => {
    setFailed(false);
    const report = checkDelivery(project, format, objectId);
    if (report.blocked || report.needsConfirmation) setPending({ report, accept });
    else accept();
  };
  const report = pending?.report;
  const valid = report && report.revision === project.revision && report.projectId === project.projectId &&
    report.sourceHash === project.webScene?.sourceHash;
  return <Delivery.Provider value={{ review, time }}>
    {children}
    {valid && <Dialog open onOpenChange={open => { if (!open) setPending(undefined); }}>
      <DialogContent>
        <DialogTitle>{t('web.check')} · .{report.format}</DialogTitle>
        <div className="max-h-[50vh] overflow-auto">
          <table className="w-full text-left">
            <thead><tr><th /><th>{t('web.visual')}</th><th>{t('web.editable')}</th></tr></thead>
            <tbody>{report.findings.map((row, index) => <tr key={index} className="border-t">
              <td className="max-w-60 break-words py-2">{row.name && <strong>{row.name} · </strong>}{t(`web.${row.reason}`)}</td>
              <td>{t(`web.${row.visual}`)}</td><td>{t(`web.${row.editable}`)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="text-muted-foreground">{t('web.disclaimer')}</p>
        {failed && <p role="alert">{t('export.projectFailed')}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setPending(undefined)}>{t('common.cancel')}</Button>
          <Button variant="secondary" onClick={() => {
            void window.studio.exportProjectFile({ projectId: project.projectId, revision: project.revision })
              .then(() => setPending(undefined), () => setFailed(true));
          }}>{t('export.projectFile')}</Button>
          {!report.blocked && <Button onClick={() => {
            setPending(undefined);
            pending.accept();
          }}>{t('web.accept')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </Delivery.Provider>;
}
