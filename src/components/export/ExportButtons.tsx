/** Excel and PDF downloads. Both are drawn from the one report model built from the filtered records. */
import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { Button } from '../ui';
import { useI18n } from '../../i18n';
import { isBackendMode } from '../../config/env';
import { useAppStore } from '../../store';
import type { ReportContext } from '../../lib/export/reportData';
import type { ReportModel } from '../../lib/export/model';

/** Label helpers and the data-provenance flag every report needs. */
export function useReportContext(): ReportContext {
  const { t, categoryLabel, incidentStatusLabel, resultLabel, vehicleTypeLabel, dispositionLabel } = useI18n();
  const users = useAppStore((s) => s.users);
  // Until the server says otherwise, a report is labelled as confidential live data, never as synthetic.
  const [synthetic, setSynthetic] = useState(() => !isBackendMode());
  useEffect(() => {
    if (!isBackendMode()) return;
    void fetch('/api/health')
      .then((r) => r.json())
      .then((h: { environment?: string }) => setSynthetic(h.environment === 'sample'))
      .catch(() => undefined);
  }, []);
  return {
    t,
    categoryLabel,
    statusLabel: incidentStatusLabel,
    resultLabel: (v) => resultLabel(v),
    vehicleTypeLabel,
    dispositionLabel,
    officerName: (id) => users.find((u) => u.id === id)?.name ?? id,
    synthetic,
  };
}

function save(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function ExportButtons({ build, disabled }: { build: () => Promise<ReportModel>; disabled?: boolean }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [error, setError] = useState('');

  const run = async (kind: 'xlsx' | 'pdf') => {
    setBusy(kind);
    setError('');
    try {
      const model = await build();
      if (kind === 'xlsx') {
        const { modelToXlsx } = await import('../../lib/export/model');
        save(modelToXlsx(model), `${model.fileBase}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else {
        const { modelToPdf } = await import('../../lib/export/pdf');
        save(await modelToPdf(model), `${model.fileBase}.pdf`, 'application/pdf');
      }
    } catch (err) {
      setError(t('ex.failed', { reason: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Button variant="secondary" size="sm" leftIcon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => void run('xlsx')} disabled={disabled || busy !== null} data-testid="export-xlsx">
        {busy === 'xlsx' ? t('ex.busy') : t('ex.excel')}
      </Button>
      <Button variant="secondary" size="sm" leftIcon={<FileText className="h-4 w-4" />} onClick={() => void run('pdf')} disabled={disabled || busy !== null} data-testid="export-pdf">
        {busy === 'pdf' ? t('ex.busy') : t('ex.pdf')}
      </Button>
      {error && (
        <p role="alert" className="w-full text-xs font-medium text-red-700">
          {error}
        </p>
      )}
    </>
  );
}
