import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  CircleCheck,
  CircleExclamationPoint,
  Download,
  FileSpreadsheet,
  History,
  LoaderCircle,
  RotateCcw,
  TriangleExclamationPoint,
  Upload,
  X,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { fmtDateTime, fmtInt } from '../lib/format';
import type {
  ImportBatch,
  ImportIssue,
  ImportPayload,
  ImportPreview,
  ImportPreviewRow,
  ImportType,
} from '../lib/types';
import { Modal } from '../components/ui';
import { InfoTooltip } from '../components/InfoTooltip';

/* ------------------------------------------------------------------ */
/* Template definitions                                                */
/* ------------------------------------------------------------------ */

export const MATERIAL_COLUMNS = [
  'Item_Code',
  'Name',
  'Category',
  'Base_UOM',
  'Unit_Price_AED',
  'Edible_Yield_Pct',
  'Purchase_Pack_Size',
  'Stock_On_Hand',
  'Min_Stock_Keep',
  'Storage_Location',
  'Nearest_Expiry_Date',
];

export const RECIPE_COLUMNS = [
  'Dish_Code',
  'Dish_Name',
  'Selling_Price_AED',
  'Target_Food_Cost_Pct',
  'Ingredient_Code',
  'Net_Qty_Per_Tray',
  'Input_UOM',
];

const MATERIAL_SAMPLE: unknown[][] = [
  ['RAW-9101', 'Chicken Breast Boneless', 'Meat', 'kg', 32.5, 92, 5, 40, 10, 'Chiller', '2027-01-15'],
  ['RAW-9102', 'Basmati Rice Premium', 'Dry Goods', 'kg', 6.75, 100, 25, 25, 10, 'Dry Store', ''],
  ['RAW-9103', 'Cooking Cream', 'Dairy', 'L', 21, 100, 12, 8, 4, 'Chiller', '2027-02-01'],
];

const RECIPE_SAMPLE: unknown[][] = [
  ['DISH-201', 'Chicken Tikka Tray', 165, 30, 'RAW-1001', 1500, 'g'],
  ['', '', '', '', 'RAW-4002', 400, 'ml'],
  ['', '', '', '', 'RAW-2001', 300, 'g'],
  ['DISH-202', 'Dal Makhani Tray', 120, 28, 'RAW-3002', 800, 'g'],
  ['', '', '', '', 'RAW-4001', 150, 'g'],
];

const TYPE_META: Record<
  ImportType,
  { label: string; short: string; columns: string[]; sample: unknown[][]; sheetName: string; fileBase: string }
> = {
  materials: {
    label: 'Raw Materials & Stock Bulk Update',
    short: 'Raw Materials',
    columns: MATERIAL_COLUMNS,
    sample: MATERIAL_SAMPLE,
    sheetName: 'Raw Materials',
    fileBase: 'KitchenMRP_Raw_Materials_Template',
  },
  recipes: {
    label: 'Recipe / Dish Bulk Import',
    short: 'Recipes & Dishes',
    columns: RECIPE_COLUMNS,
    sample: RECIPE_SAMPLE,
    sheetName: 'Recipes',
    fileBase: 'KitchenMRP_Recipes_Template',
  },
};

const TYPE_ORDER: ImportType[] = ['materials', 'recipes'];

function downloadTemplate(type: ImportType) {
  const meta = TYPE_META[type];
  const ws = XLSX.utils.aoa_to_sheet([meta.columns, ...meta.sample]);
  ws['!cols'] = meta.columns.map((col) => ({ wch: Math.max(14, col.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, meta.sheetName);
  XLSX.writeFile(wb, `${meta.fileBase}.xlsx`);
}

/* ------------------------------------------------------------------ */
/* Workbook helpers                                                    */
/* ------------------------------------------------------------------ */

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function normalizeCell(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
  }
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  return String(value);
}

function isBlankRow(row: unknown[]) {
  return row.every((cell) => cell === '' || cell === null || cell === undefined);
}

function trimTrailingBlankRows(rows: unknown[][]): unknown[][] {
  let last = rows.length - 1;
  while (last >= 0 && isBlankRow(rows[last])) last -= 1;
  return rows.slice(0, last + 1);
}

type SheetData = { name: string; rows: unknown[][] };

async function readWorkbookFile(file: File): Promise<SheetData[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array', cellDates: true });
  const sheets: SheetData[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      defval: '',
      blankrows: true,
    });
    const rows = trimTrailingBlankRows(raw.map((row) => row.map(normalizeCell)));
    if (rows.length > 0) sheets.push({ name, rows });
  }
  return sheets;
}

function normalizeHeader(value: unknown) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function guessHeaderRow(rows: unknown[][], expected: string[]): number {
  const wanted = new Set(expected.map(normalizeHeader));
  let bestRow = 1;
  let bestScore = -1;
  const limit = Math.min(rows.length, 30);
  for (let i = 0; i < limit; i += 1) {
    const score = rows[i].filter((cell) => wanted.has(normalizeHeader(cell))).length;
    if (score > bestScore) {
      bestScore = score;
      bestRow = i + 1;
    }
  }
  return bestScore >= Math.min(3, expected.length) ? bestRow : 1;
}

function cellText(value: unknown) {
  if (value === '' || value === null || value === undefined) return '';
  return String(value);
}

function rowPreviewText(row: unknown[]) {
  const parts = row.map(cellText).filter((text) => text !== '');
  if (parts.length === 0) return '(blank row)';
  const joined = parts.slice(0, 6).join(' | ');
  return parts.length > 6 ? `${joined} | ...` : joined;
}

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                         */
/* ------------------------------------------------------------------ */

const ACTION_CLASS: Record<ImportPreviewRow['action'], string> = {
  Insert: 'bg-leaf-soft text-leaf-dark ring-leaf-line',
  Update: 'bg-saffron-soft text-saffron-dark ring-saffron-line',
  Invalid: 'bg-tomato-soft text-tomato-dark ring-tomato-line',
};

function ActionBadge({ action }: { action: ImportPreviewRow['action'] }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap ring-1 ${ACTION_CLASS[action]}`}>
      {action}
    </span>
  );
}

function IssueLine({ issue }: { issue: ImportIssue }) {
  const isError = issue.severity === 'error';
  return (
    <li className="flex items-start gap-1.5 text-[12px] leading-snug">
      {isError ? (
        <CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-tomato-dark" />
      ) : (
        <TriangleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-saffron-dark" />
      )}
      <span className="min-w-0">
        <span className={`font-semibold ${isError ? 'text-tomato-dark' : 'text-saffron-dark'}`}>
          Row {issue.row} · {issue.field}:
        </span>{' '}
        <span className="text-ink-soft">{issue.message}</span>
      </span>
    </li>
  );
}

function StatChip({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
}) {
  const toneClass =
    tone === 'good'
      ? 'border-leaf-line bg-leaf-soft text-leaf-dark'
      : tone === 'warn'
        ? 'border-saffron-line bg-saffron-soft text-saffron-dark'
        : tone === 'bad'
          ? 'border-tomato-line bg-tomato-soft text-tomato-dark'
          : 'border-line bg-white text-ink';
  return (
    <span className={`inline-flex items-baseline gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] ${toneClass}`}>
      <span className="font-bold tabular-nums">{value}</span>
      <span className="opacity-80">{label}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Preview modal                                                       */
/* ------------------------------------------------------------------ */

const MAX_VISIBLE_ROWS = 250;

function PreviewModal({
  preview,
  committing,
  commitError,
  onClose,
  onCommit,
}: {
  preview: ImportPreview;
  committing: boolean;
  commitError: string | null;
  onClose: () => void;
  onCommit: () => void;
}) {
  const { summary } = preview;
  const visibleRows = preview.rows.slice(0, MAX_VISIBLE_ROWS);
  const hiddenCount = preview.rows.length - visibleRows.length;
  const meta = TYPE_META[preview.import_type];

  return (
    <Modal
      title="Pre-import validation & diff"
      subtitle={`${meta.label} · ${preview.file_name} · header row ${preview.header_row} · Upsert mode`}
      onClose={committing ? () => undefined : onClose}
      widthClass="max-w-5xl"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={committing}>
            Cancel
          </button>
          <InfoTooltip text="Commit validates every row again on the server, writes the changes and saves a row-level before/after snapshot so the batch can be reverted. Nothing is written before you press Commit.">
            <button
              type="button"
              className="btn btn-primary"
              onClick={onCommit}
              disabled={!preview.can_commit || committing}
            >
            {committing ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {committing
              ? 'Committing...'
              : `Commit ${fmtInt(summary.valid_rows)} ${summary.valid_rows === 1 ? 'row' : 'rows'}`}
            </button>
          </InfoTooltip>
        </>
      }
    >
      <div className="space-y-4">
        {preview.missing_columns.length > 0 && (
          <div className="rounded-xl border border-tomato-line bg-tomato-soft px-4 py-3 text-[13px] text-tomato-dark">
            <p className="font-semibold">
              Header row {preview.header_row} is missing required columns. Nothing can be imported.
            </p>
            <p className="mt-1">
              Missing: <span className="font-mono font-semibold">{preview.missing_columns.join(', ')}</span>
            </p>
            <p className="mt-1">
              Expected columns: <span className="font-mono">{preview.expected_columns.join(', ')}</span>
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <StatChip label="file rows" value={fmtInt(summary.total_rows)} />
          <StatChip label="valid" value={fmtInt(summary.valid_rows)} tone="good" />
          <StatChip label="new inserts" value={fmtInt(summary.inserts)} />
          <StatChip label="updates" value={fmtInt(summary.updates)} />
          <StatChip label="errors" value={fmtInt(summary.errors)} tone={summary.errors > 0 ? 'bad' : 'neutral'} />
          <StatChip
            label="price alerts (>20%)"
            value={fmtInt(summary.price_alerts)}
            tone={summary.price_alerts > 0 ? 'warn' : 'neutral'}
          />
        </div>

        <p className="text-[12.5px] text-ink-soft">
          Upsert mode: records that match an existing code are updated, new codes are inserted. Blank cells
          keep the current value on updates. Nothing is written until you press Commit.
        </p>

        {preview.rows.length === 0 ? (
          <div className="rounded-xl border border-line bg-paper px-4 py-6 text-center text-[13px] text-ink-soft">
            No data rows were found below the header row. Choose a different header row or check the file.
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleRows.map((row) => (
              <div
                key={row.key}
                className={`rounded-xl border px-3.5 py-3 ${
                  row.action === 'Invalid' ? 'border-tomato-line bg-tomato-soft/30' : 'border-line bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <ActionBadge action={row.action} />
                  <span className="font-mono text-[12.5px] font-semibold text-ink">
                    {row.code || '(no code)'}
                  </span>
                  <span className="min-w-0 truncate text-[13px] font-medium text-ink">{row.name}</span>
                  <span className="ml-auto text-[11.5px] whitespace-nowrap text-ink-faint">
                    {row.row_numbers.length === 1
                      ? `Row ${row.row_numbers[0]}`
                      : `Rows ${row.row_numbers.join(', ')}`}
                  </span>
                </div>

                {row.changes.length > 0 && (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[420px] border-separate border-spacing-0 text-[12px]">
                      <thead>
                        <tr className="text-left text-[10.5px] tracking-wide text-ink-faint uppercase">
                          <th className="py-1 pr-3 font-semibold">Field</th>
                          <th className="py-1 pr-3 font-semibold">Current</th>
                          <th className="py-1 font-semibold">New value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {row.changes.map((change) => (
                          <tr key={change.field} className="align-top">
                            <td className="border-t border-line/70 py-1 pr-3 font-medium whitespace-nowrap text-ink-soft">
                              {change.label}
                            </td>
                            <td className="border-t border-line/70 py-1 pr-3 font-mono text-ink-faint">
                              {change.old === null || change.old === '' ? '—' : change.old}
                            </td>
                            <td className="border-t border-line/70 py-1">
                              <span className="inline-flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`font-mono font-semibold ${
                                    change.alert ? 'text-tomato-dark' : 'text-ink'
                                  }`}
                                >
                                  {change.new === null || change.new === '' ? '—' : change.new}
                                </span>
                                {change.alert && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-tomato-soft px-2 py-0.5 text-[10.5px] font-bold text-tomato-dark ring-1 ring-tomato-line">
                                    <TriangleExclamationPoint className="h-3 w-3" />
                                    Price variance &gt; 20%
                                  </span>
                                )}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {row.issues.length > 0 && (
                  <ul className="mt-2 space-y-1 border-t border-line/70 pt-2">
                    {row.issues.map((issue, index) => (
                      <IssueLine key={`${issue.code}-${issue.field}-${index}`} issue={issue} />
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {hiddenCount > 0 && (
              <p className="text-center text-[12px] text-ink-soft">
                Showing the first {MAX_VISIBLE_ROWS} of {fmtInt(preview.rows.length)} preview rows. All rows are
                included when you commit.
              </p>
            )}
          </div>
        )}

        {summary.errors > 0 && (
          <div className="rounded-xl border border-tomato-line bg-tomato-soft px-4 py-3 text-[12.5px] text-tomato-dark">
            This file has {fmtInt(summary.errors)} validation {summary.errors === 1 ? 'error' : 'errors'}. Fix
            the rows in your spreadsheet and upload it again. Commit is disabled until the file is error-free.
          </div>
        )}

        {commitError && (
          <div className="rounded-xl border border-tomato-line bg-tomato-soft px-4 py-3 text-[12.5px] text-tomato-dark">
            {commitError}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

interface ImportPageProps {
  onChanged: (message: string) => Promise<void> | void;
}

interface AnalysisState {
  loading: boolean;
  error: string | null;
  preview: ImportPreview | null;
}

export function ImportPage({ onChanged }: ImportPageProps) {
  const [importType, setImportType] = useState<ImportType>('materials');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerRow, setHeaderRow] = useState(1);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const [analysis, setAnalysis] = useState<AnalysisState>({ loading: false, error: null, preview: null });
  const [showPreview, setShowPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);

  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [batchesError, setBatchesError] = useState<string | null>(null);
  const [revertTarget, setRevertTarget] = useState<ImportBatch | null>(null);
  const [reverting, setReverting] = useState(false);
  const [revertError, setRevertError] = useState<string | null>(null);
  const [revertReason, setRevertReason] = useState('');
  const [revertConfirmText, setRevertConfirmText] = useState('');
  const [revertForce, setRevertForce] = useState(false);
  const [revertVariance, setRevertVariance] = useState(false);
  const [revertNeedsForce, setRevertNeedsForce] = useState(false);
  const [revertNeedsVariance, setRevertNeedsVariance] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const analysisSeq = useRef(0);

  const meta = TYPE_META[importType];
  const rows = sheets[sheetIndex]?.rows ?? [];

  const loadBatches = useCallback(async () => {
    try {
      const list = await api.imports();
      setBatches(list);
      setBatchesError(null);
    } catch (error) {
      setBatchesError(errorMessage(error));
    } finally {
      setBatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const payload: ImportPayload | null = useMemo(() => {
    if (rows.length === 0 || !fileName) return null;
    return {
      import_type: importType,
      file_name: fileName,
      header_row: headerRow,
      rows,
      mode: 'Upsert',
    };
  }, [rows, fileName, importType, headerRow]);

  // Re-analyze on the server whenever the file, sheet, header row or type changes.
  useEffect(() => {
    if (!payload) {
      setAnalysis({ loading: false, error: null, preview: null });
      return;
    }
    const seq = analysisSeq.current + 1;
    analysisSeq.current = seq;
    setAnalysis((prev) => ({ loading: true, error: null, preview: prev.preview }));
    api
      .previewImport(payload)
      .then((preview) => {
        if (analysisSeq.current !== seq) return;
        setAnalysis({ loading: false, error: null, preview });
      })
      .catch((error) => {
        if (analysisSeq.current !== seq) return;
        setAnalysis({ loading: false, error: errorMessage(error), preview: null });
      });
  }, [payload]);

  const resetUpload = () => {
    setSheets([]);
    setFileName('');
    setSheetIndex(0);
    setHeaderRow(1);
    setFileError(null);
    setCommitError(null);
    setShowPreview(false);
    setAnalysis({ loading: false, error: null, preview: null });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleTypeChange = (next: ImportType) => {
    if (next === importType) return;
    setImportType(next);
    setShowPreview(false);
    setCommitError(null);
    if (rows.length > 0) {
      setHeaderRow(guessHeaderRow(rows, TYPE_META[next].columns));
    }
  };

  const handleSheetChange = (nextIndex: number) => {
    setSheetIndex(nextIndex);
    const nextRows = sheets[nextIndex]?.rows ?? [];
    setHeaderRow(nextRows.length > 0 ? guessHeaderRow(nextRows, meta.columns) : 1);
    setShowPreview(false);
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setFileError(null);
    setCommitError(null);
    setShowPreview(false);
    setReading(true);
    try {
      const parsed = await readWorkbookFile(file);
      if (parsed.length === 0) {
        setFileError(`The file "${file.name}" has no readable rows.`);
        setSheets([]);
        setFileName('');
        return;
      }
      const first = parsed[0];
      setSheets(parsed);
      setSheetIndex(0);
      setFileName(file.name);
      setHeaderRow(guessHeaderRow(first.rows, meta.columns));
    } catch (error) {
      setSheets([]);
      setFileName('');
      const detail = error instanceof Error ? error.message : String(error);
      setFileError(`Could not read "${file.name}". Use an .xlsx, .xls or .csv file. (${detail})`);
    } finally {
      setReading(false);
    }
  };

  const refreshPreview = async () => {
    if (!payload) return;
    const seq = analysisSeq.current + 1;
    analysisSeq.current = seq;
    setAnalysis({ loading: true, error: null, preview: analysis.preview });
    try {
      const preview = await api.previewImport(payload);
      if (analysisSeq.current !== seq) return;
      setAnalysis({ loading: false, error: null, preview });
      setCommitError(null);
      setShowPreview(true);
    } catch (error) {
      if (analysisSeq.current !== seq) return;
      setAnalysis({ loading: false, error: errorMessage(error), preview: null });
    }
  };

  const handleCommit = async () => {
    if (!payload || !analysis.preview?.can_commit) return;
    setCommitting(true);
    setCommitError(null);
    try {
      const batch = await api.commitImport(payload);
      const applied = batch.summary.applied;
      const inserted = applied?.inserted ?? batch.summary.inserts;
      const updated = applied?.updated ?? batch.summary.updates;
      const message = `Import batch #${batch.id} applied: ${fmtInt(inserted)} inserted, ${fmtInt(updated)} updated.`;
      setShowPreview(false);
      resetUpload();
      await loadBatches();
      await onChanged(message);
    } catch (error) {
      setCommitError(errorMessage(error));
    } finally {
      setCommitting(false);
    }
  };

  const latestApplied = useMemo(() => batches.find((batch) => batch.status === 'Applied') ?? null, [batches]);

  const openRevert = (batch: ImportBatch) => {
    setRevertError(null);
    setRevertReason('');
    setRevertConfirmText('');
    setRevertForce(false);
    setRevertVariance(false);
    setRevertNeedsForce(false);
    setRevertNeedsVariance(false);
    setRevertTarget(batch);
  };

  const handleRevert = async () => {
    if (!revertTarget) return;
    const reason = revertReason.trim();
    if (reason.length < 3) {
      setRevertError('Write a short reason note (at least 3 characters) before reverting.');
      return;
    }
    if (revertConfirmText.trim().toUpperCase() !== 'REVERT') {
      setRevertError('Type REVERT in the confirmation box to confirm this destructive action.');
      return;
    }
    setReverting(true);
    setRevertError(null);
    try {
      const batch = await api.revertImport(revertTarget.id, {
        reason,
        force: revertForce || undefined,
        confirm_variance: revertVariance || undefined,
      });
      const forced = batch.summary.revert?.forced === true;
      setRevertTarget(null);
      await loadBatches();
      await onChanged(
        forced
          ? `Import batch #${batch.id} reverted with an audited compensating stock adjustment. Check the Audit Log.`
          : `Import batch #${batch.id} reverted. The database is back to the state before this import.`,
      );
    } catch (error) {
      const message = errorMessage(error);
      setRevertError(message);
      if (/later stock activity depends/i.test(message)) setRevertNeedsForce(true);
      if (/variance confirmation required/i.test(message)) {
        setRevertNeedsForce(true);
        setRevertNeedsVariance(true);
      }
    } finally {
      setReverting(false);
    }
  };

  const preview = analysis.preview;
  const expectedSet = new Set(meta.columns.map(normalizeHeader));
  const headerCellSet = useMemo(() => {
    const row = rows[headerRow - 1];
    const set = new Set<string>();
    if (Array.isArray(row)) {
      for (const cell of row) set.add(normalizeHeader(cell));
    }
    return set;
  }, [rows, headerRow]);
  const visibleRawRows = rows.slice(0, 40);
  const headerOptions = rows.slice(0, 80).map((_, index) => index + 1);

  return (
    <div className="space-y-6">
      {/* Intro */}
      <div className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Phase 3 · Bulk import</p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">Excel / CSV Bulk Import</h2>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-soft">
              Upload an <span className="font-medium text-ink">.xlsx</span>,{' '}
              <span className="font-medium text-ink">.xls</span> or{' '}
              <span className="font-medium text-ink">.csv</span> file. Preview the raw rows, pick the ERP header
              row, review the validation diff, then commit. Every import is saved as a batch that an Admin can
              revert.
            </p>
          </div>
        </div>

        {/* Step 1: type */}
        <div className="mt-5">
          <p className="field-label">1. Choose the import type</p>
          <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
            {TYPE_ORDER.map((type) => {
              const item = TYPE_META[type];
              const selected = type === importType;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => handleTypeChange(type)}
                  aria-pressed={selected}
                  className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                    selected
                      ? 'border-pine-700 bg-pine-50 ring-1 ring-pine-700'
                      : 'border-line bg-white hover:border-line-strong hover:bg-paper'
                  }`}
                >
                  <span
                    className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                      selected ? 'bg-pine-700 text-white' : 'bg-paper text-ink-soft'
                    }`}
                  >
                    {type === 'materials' ? <Boxes className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold text-ink">{item.label}</span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-ink-soft">
                      {type === 'materials'
                        ? 'Upsert raw materials by Item_Code: price, yield, pack size, stock on hand, minimum keep and expiry.'
                        : 'Upsert dishes by Dish_Code with their ingredient lines: quantity per tray and input UOM.'}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] font-semibold text-ink-faint">Required columns:</span>
            {meta.columns.map((col) => (
              <span
                key={col}
                className={`code-chip ${expectedSet.has(normalizeHeader(col)) ? '' : ''}`}
              >
                {col}
              </span>
            ))}
          </div>
        </div>

        {/* Step 2: template + file */}
        <div className="mt-5 border-t border-line pt-5">
          <p className="field-label">2. Download the template or upload your file</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-secondary max-w-full whitespace-normal" onClick={() => downloadTemplate(importType)}>
              <Download className="h-4 w-4" />
              Download Sample .xlsx Template
            </button>
            <InfoTooltip text="Import Excel: upload an .xlsx, .xls or .csv export, pick the ERP header row, validate the diff, then commit. Only an Admin / Cost Controller can commit an import.">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => fileInputRef.current?.click()}
                disabled={reading}
                data-tour="import-excel"
              >
                {reading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {reading ? 'Reading file...' : 'Upload .xlsx / .xls / .csv'}
              </button>
            </InfoTooltip>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                void handleFile(file);
                // Allow re-selecting the same file after reset.
                event.target.value = '';
              }}
            />
            {fileName && (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[12.5px] text-ink">
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-pine-700" />
                <span className="truncate font-medium">{fileName}</span>
                <button
                  type="button"
                  onClick={resetUpload}
                  className="rounded p-0.5 text-ink-faint hover:bg-line hover:text-ink"
                  aria-label="Remove uploaded file"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
          </div>
          {fileError && (
            <div className="mt-2.5 rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-2.5 text-[12.5px] text-tomato-dark">
              {fileError}
            </div>
          )}
          <p className="mt-2 text-[12px] text-ink-soft">
            The sample template has the exact column names in row 1 and example rows. Replace the example rows
            with your data. Upsert mode is always on: existing codes are updated, new codes are inserted.
          </p>
        </div>
      </div>

      {/* Step 3: header row selector + raw preview */}
      {rows.length > 0 && (
        <div className="card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="field-label">3. Select the header row</p>
              <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-ink-soft">
                ERP exports often have a company title banner or blank rows at the top. Pick the row that
                contains the column headings. Columns that match the expected names get a green marker; click a
                raw row to select it as the header.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              {sheets.length > 1 && (
                <label className="block">
                  <span className="field-label">Worksheet</span>
                  <select
                    className="field-input mt-1 min-w-[160px]"
                    value={sheetIndex}
                    onChange={(event) => handleSheetChange(Number(event.target.value))}
                  >
                    {sheets.map((sheet, index) => (
                      <option key={sheet.name} value={index}>
                        {sheet.name} ({sheet.rows.length} rows)
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block">
                <span className="field-label">Header row number</span>
                <select
                  className="field-input mt-1 min-w-[150px]"
                  value={headerRow}
                  onChange={(event) => {
                    setHeaderRow(Number(event.target.value));
                    setShowPreview(false);
                    setCommitError(null);
                  }}
                >
                  {headerOptions.map((n) => (
                    <option key={n} value={n}>
                      Row {n} — {rowPreviewText(rows[n - 1] ?? []).slice(0, 38)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="bg-paper text-left text-[10.5px] tracking-wide text-ink-faint uppercase">
                  <th className="th w-14 border-b border-line">Row</th>
                  {Array.from({ length: Math.max(...visibleRawRows.map((r) => r.length), 1) }).map((_, i) => (
                    <th key={i} className="th border-b border-line whitespace-nowrap">
                      {String.fromCharCode(65 + (i % 26))}
                      {i >= 26 ? Math.floor(i / 26) : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRawRows.map((row, index) => {
                  const rowNumber = index + 1;
                  const selected = rowNumber === headerRow;
                  const columnCount = Math.max(...visibleRawRows.map((r) => r.length), 1);
                  return (
                    <tr
                      key={rowNumber}
                      onClick={() => {
                        setHeaderRow(rowNumber);
                        setShowPreview(false);
                        setCommitError(null);
                      }}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-saffron-soft/70' : index % 2 === 1 ? 'bg-paper/50' : 'bg-white'
                      } hover:bg-saffron-soft/40`}
                    >
                      <td
                        className={`border-b border-line px-3 py-1.5 font-mono font-semibold whitespace-nowrap ${
                          selected ? 'text-saffron-dark' : 'text-ink-faint'
                        }`}
                      >
                        {rowNumber}
                        {selected && <span className="ml-1 text-[10px] font-bold uppercase">header</span>}
                      </td>
                      {Array.from({ length: columnCount }).map((_, i) => {
                        const text = cellText(row[i]);
                        const isHeading = selected && expectedSet.has(normalizeHeader(row[i]));
                        return (
                          <td
                            key={i}
                            className={`max-w-[220px] truncate border-b border-line px-3 py-1.5 whitespace-nowrap ${
                              selected
                                ? isHeading
                                  ? 'font-semibold text-leaf-dark'
                                  : 'font-semibold text-ink'
                                : 'text-ink-soft'
                            }`}
                            title={text}
                          >
                            {text}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[12px] text-ink-soft">
            {rows.length > visibleRawRows.length
              ? `Showing the first ${visibleRawRows.length} of ${fmtInt(rows.length)} raw rows. Row numbering matches your spreadsheet.`
              : `Showing all ${fmtInt(rows.length)} raw rows. Row numbering matches your spreadsheet.`}
          </p>

          {/* Analysis status + review button */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {analysis.loading && (
                <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-soft">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> Validating rows...
                </span>
              )}
              {!analysis.loading && analysis.error && (
                <span className="inline-flex items-start gap-1.5 text-[12.5px] text-tomato-dark">
                  <CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {analysis.error}
                </span>
              )}
              {!analysis.loading && !analysis.error && preview && (
                <>
                  {preview.missing_columns.length > 0 ? (
                    <StatChip
                      label={`missing columns: ${preview.missing_columns.join(', ')}`}
                      value="!"
                      tone="bad"
                    />
                  ) : (
                    <>
                      <StatChip label="valid rows" value={fmtInt(preview.summary.valid_rows)} tone="good" />
                      <StatChip label="inserts" value={fmtInt(preview.summary.inserts)} />
                      <StatChip label="updates" value={fmtInt(preview.summary.updates)} />
                      <StatChip
                        label="errors"
                        value={fmtInt(preview.summary.errors)}
                        tone={preview.summary.errors > 0 ? 'bad' : 'neutral'}
                      />
                      <StatChip
                        label="price alerts"
                        value={fmtInt(preview.summary.price_alerts)}
                        tone={preview.summary.price_alerts > 0 ? 'warn' : 'neutral'}
                      />
                    </>
                  )}
                </>
              )}
            </div>
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => void refreshPreview()}
              disabled={analysis.loading || !payload}
            >
              {analysis.loading ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )}
              Validate &amp; preview diff
            </button>
          </div>
          {!headerCellSet.size && (
            <p className="mt-2 text-[12px] text-tomato-dark">
              Row {headerRow} is empty. Select the row that contains the column headings.
            </p>
          )}
        </div>
      )}

      {/* Batch history */}
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-paper text-ink-soft">
              <History className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Import batches &amp; rollback</h3>
              <p className="mt-0.5 max-w-xl text-[12.5px] leading-snug text-ink-soft">
                Each committed import stores a snapshot of the previous state. Revert the last applied batch to
                undo an accidental upload. Reverts are recorded in the audit log.
              </p>
            </div>
          </div>
          <InfoTooltip text="Revert Last Import: undoes the latest applied batch using its saved row snapshots. It needs a reason note and a typed REVERT confirmation. An Admin can force a revert with an audited compensating adjustment.">
            <button
              type="button"
              className="btn btn-danger-soft"
              onClick={() => latestApplied && openRevert(latestApplied)}
              disabled={!latestApplied || batchesLoading}
              data-tour="revert-last"
            >
              <RotateCcw className="h-4 w-4" />
              Revert Last Import
            </button>
          </InfoTooltip>
        </div>

        {batchesError && (
          <div className="border-b border-tomato-line bg-tomato-soft px-5 py-2.5 text-[12.5px] text-tomato-dark sm:px-6">
            {batchesError}
          </div>
        )}

        {batchesLoading ? (
          <div className="flex items-center gap-2 px-5 py-8 text-[13px] text-ink-soft sm:px-6">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Loading import batches...
          </div>
        ) : batches.length === 0 ? (
          <div className="px-5 py-8 text-center text-[13px] text-ink-soft sm:px-6">
            No imports yet. Upload a spreadsheet above to create the first batch.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-paper text-left text-[10.5px] tracking-wide text-ink-faint uppercase">
                  <th className="th border-b border-line">Batch</th>
                  <th className="th border-b border-line">When</th>
                  <th className="th border-b border-line">File</th>
                  <th className="th border-b border-line">Type</th>
                  <th className="th border-b border-line">By</th>
                  <th className="th border-b border-line">Result</th>
                  <th className="th border-b border-line">Status</th>
                  <th className="th border-b border-line text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((batch) => {
                  const applied = batch.summary.applied;
                  const revert = batch.summary.revert;
                  const isLatest = latestApplied?.id === batch.id;
                  return (
                    <tr key={batch.id} className="align-top">
                      <td className="td border-b border-line font-mono font-semibold whitespace-nowrap text-ink">
                        #{batch.id}
                      </td>
                      <td className="td border-b border-line whitespace-nowrap text-ink-soft">
                        {fmtDateTime(batch.created_at)}
                      </td>
                      <td className="td max-w-[220px] truncate border-b border-line text-ink" title={batch.file_name}>
                        {batch.file_name}
                        <span className="mt-0.5 block text-[11px] text-ink-faint">
                          header row {batch.header_row}
                        </span>
                      </td>
                      <td className="td border-b border-line whitespace-nowrap text-ink-soft">
                        {TYPE_META[batch.import_type as ImportType]?.short ?? batch.import_type}
                      </td>
                      <td className="td border-b border-line whitespace-nowrap text-ink-soft">
                        {batch.user_name}
                        <span className="mt-0.5 block text-[11px] text-ink-faint">{batch.role}</span>
                      </td>
                      <td className="td border-b border-line text-ink-soft">
                        <span className="whitespace-nowrap">
                          +{fmtInt(applied?.inserted ?? batch.summary.inserts ?? 0)} inserted ·{' '}
                          {fmtInt(applied?.updated ?? batch.summary.updates ?? 0)} updated
                        </span>
                        {revert && (
                          <span className="mt-0.5 block text-[11px] text-ink-faint">
                            Restored {revert.restored_materials + revert.restored_dishes} · removed{' '}
                            {revert.deleted_materials + revert.deleted_dishes}
                          </span>
                        )}
                      </td>
                      <td className="td border-b border-line whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ${
                            batch.status === 'Applied'
                              ? 'bg-leaf-soft text-leaf-dark ring-leaf-line'
                              : 'bg-paper text-ink-soft ring-line'
                          }`}
                        >
                          {batch.status === 'Applied' ? (
                            <CircleCheck className="h-3 w-3" />
                          ) : (
                            <RotateCcw className="h-3 w-3" />
                          )}
                          {batch.status}
                        </span>
                        {batch.reverted_at && (
                          <span className="mt-1 block text-[11px] text-ink-faint">
                            {fmtDateTime(batch.reverted_at)}
                          </span>
                        )}
                      </td>
                      <td className="td border-b border-line text-right whitespace-nowrap">
                        {batch.status === 'Applied' && isLatest ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger-soft"
                            onClick={() => openRevert(batch)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Revert
                          </button>
                        ) : (
                          <span className="text-[11.5px] text-ink-faint">
                            {batch.status === 'Applied' ? 'Apply newer first' : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Preview / validation modal */}
      {showPreview && preview && (
        <PreviewModal
          preview={preview}
          committing={committing}
          commitError={commitError}
          onClose={() => {
            if (!committing) setShowPreview(false);
          }}
          onCommit={() => void handleCommit()}
        />
      )}

      {/* Revert confirmation modal */}
      {revertTarget && (
        <Modal
          title={`Revert import batch #${revertTarget.id}?`}
          subtitle={`${revertTarget.file_name} · ${TYPE_META[revertTarget.import_type as ImportType]?.short ?? revertTarget.import_type}`}
          onClose={() => {
            if (!reverting) setRevertTarget(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setRevertTarget(null)}
                disabled={reverting}
              >
                Keep the import
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleRevert()}
                disabled={reverting}
              >
                {reverting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                {reverting ? 'Reverting...' : 'Revert this import'}
              </button>
            </>
          }
        >
          <div className="space-y-3 text-[13px] leading-relaxed text-ink-soft">
            <p>
              This restores every raw material, dish and recipe line to the state before batch #
              {revertTarget.id} was applied. Materials and dishes inserted by this batch are deleted. Stock
              movements created by this batch are removed.
            </p>
            <p>
              It was applied by <span className="font-medium text-ink">{revertTarget.user_name}</span> (
              {revertTarget.role}) on{' '}
              <span className="font-medium text-ink">{fmtDateTime(revertTarget.created_at)}</span>.
            </p>
            <p>
              If newer stock activity depends on items from this batch, or the revert would push stock below
              zero, the revert is blocked until an Admin forces an audited compensating adjustment.
            </p>
            <div>
              <label className="field-label" htmlFor="revert-reason">
                Reason note <span className="font-medium normal-case">(required, saved in the Audit Log)</span>
              </label>
              <textarea
                id="revert-reason"
                rows={2}
                maxLength={300}
                value={revertReason}
                onChange={(event) => setRevertReason(event.target.value)}
                className="field-input mt-1 resize-y"
                placeholder="e.g. Uploaded the wrong file / wrong month"
                disabled={reverting}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="revert-confirm">
                Type <span className="font-mono font-bold text-tomato-dark">REVERT</span> to confirm
              </label>
              <input
                id="revert-confirm"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={revertConfirmText}
                onChange={(event) => setRevertConfirmText(event.target.value)}
                className="field-input mt-1 font-mono uppercase"
                placeholder="REVERT"
                disabled={reverting}
              />
            </div>
            <div className="space-y-2 rounded-xl border border-line bg-paper px-3.5 py-3">
              <p className="text-[11.5px] font-bold tracking-wide text-ink-faint uppercase">
                Admin override options
              </p>
              <label className="flex items-start gap-2 text-[12.5px] text-ink-soft">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={revertForce}
                  onChange={(event) => setRevertForce(event.target.checked)}
                  disabled={reverting}
                />
                <span>
                  Force revert even if later stock activity depends on this import. This posts an audited
                  compensating stock adjustment.
                  {revertNeedsForce && !revertForce && (
                    <span className="mt-0.5 block font-medium text-tomato-dark">Required to continue.</span>
                  )}
                </span>
              </label>
              <label className="flex items-start gap-2 text-[12.5px] text-ink-soft">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={revertVariance}
                  onChange={(event) => setRevertVariance(event.target.checked)}
                  disabled={reverting}
                />
                <span>
                  Confirm the variance adjustment if reverting would push stock below zero (stock is clamped at
                  0 and the difference is logged).
                  {revertNeedsVariance && !revertVariance && (
                    <span className="mt-0.5 block font-medium text-tomato-dark">Required to continue.</span>
                  )}
                </span>
              </label>
            </div>
            {revertError && (
              <div
                className="rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-2.5 text-[12.5px] text-tomato-dark"
                role="alert"
              >
                {revertError}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
