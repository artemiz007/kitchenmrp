import { useState } from 'react';
import { FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { exportDoc, type ExportDoc, type ExportFormat } from '../lib/exports';

interface ExportButtonsProps {
  build: () => ExportDoc | Promise<ExportDoc>;
  disabled?: boolean;
  /** Extra description for screen readers, e.g. "Dish costing". */
  label?: string;
}

const FORMATS: { format: ExportFormat; label: string; title: string; icon: typeof FileText }[] = [
  { format: 'xlsx', label: 'Excel', title: 'Download .xlsx workbook', icon: FileSpreadsheet },
  { format: 'csv', label: 'CSV', title: 'Download .csv file', icon: FileText },
  { format: 'pdf', label: 'PDF', title: 'Open print-ready view (save as PDF)', icon: Printer },
];

export default function ExportButtons({ build, disabled = false, label = '' }: ExportButtonsProps) {
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleExport = async (format: ExportFormat) => {
    if (busy) return;
    setBusy(format);
    setError(null);
    try {
      const doc = await build();
      exportDoc(doc, format);
    } catch (err: unknown) {
      setError(err instanceof Error && err.message ? err.message : 'Export failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-white/85 p-1 shadow-[0_1px_2px_rgba(15,40,30,0.05)]">
        <span className="hidden items-center gap-1 px-2 text-[10px] font-bold tracking-[0.14em] text-ink-faint uppercase sm:inline-flex">
          Export{label ? ` ${label}` : ''}
        </span>
        {FORMATS.map(({ format, label: text, title, icon: Icon }) => (
          <button
            key={format}
            type="button"
            title={title}
            aria-label={`${title}${label ? ` — ${label}` : ''}`}
            disabled={disabled || busy !== null}
            onClick={() => handleExport(format)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-ink-soft transition hover:bg-pine-950/5 hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Icon className={`h-3.5 w-3.5 ${busy === format ? 'animate-pulse' : ''}`} />
            {text}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-tomato">
          {error}
        </p>
      )}
    </div>
  );
}
