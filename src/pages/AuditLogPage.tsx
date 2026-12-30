import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleExclamationPoint,
  Download,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { downloadCsv, type ExportDoc } from '../lib/exports';
import { fmtDateTime, fmtInt } from '../lib/format';
import { AUDIT_ENTITIES, AUDIT_SOURCES, ROLE_LABELS, ROLE_ORDER } from '../lib/roles';
import type { AuditLogResponse, AuditLogRow, RoleKey } from '../lib/types';
import { InfoTooltip } from '../components/InfoTooltip';

interface AuditLogPageProps {
  active: boolean;
  /** Bump to reload the log (for example after an import or revert). */
  refreshKey?: number;
  notify?: (message: string, tone?: 'success' | 'error') => void;
}

const SOURCE_CLASS: Record<string, string> = {
  UI: 'bg-paper text-ink-soft ring-line',
  'Stock Movement': 'bg-harbor-soft text-harbor ring-harbor-line',
  'Excel Import': 'bg-leaf-soft text-leaf-dark ring-leaf-line',
  'Import Revert': 'bg-saffron-soft text-saffron-dark ring-saffron-line',
};

function SourceBadge({ source }: { source: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap ring-1 ${
        SOURCE_CLASS[source] ?? 'bg-paper text-ink-soft ring-line'
      }`}
    >
      {source}
    </span>
  );
}

function ValueCell({ value, tone }: { value: string | null; tone: 'old' | 'new' }) {
  if (value === null || value === '') return <span className="text-ink-faint">—</span>;
  return (
    <span
      className={`block max-w-[260px] font-mono text-[11.5px] break-words whitespace-pre-wrap ${
        tone === 'old' ? 'text-ink-soft' : 'font-semibold text-ink'
      }`}
    >
      {value}
    </span>
  );
}

const PAGE_LIMIT = 2000;

export function AuditLogPage({ active, refreshKey = 0, notify }: AuditLogPageProps) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [source, setSource] = useState('');
  const [entity, setEntity] = useState('');
  const [role, setRole] = useState('');
  const [batch, setBatch] = useState('');

  const [data, setData] = useState<AuditLogResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const seqRef = useRef(0);

  // Debounce the search text so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const batchFilter = batch.trim();
  const batchError = batchFilter !== '' && !/^\d+$/.test(batchFilter) ? 'Batch must be a whole number.' : null;

  const filters = useMemo(
    () => ({
      q: debouncedSearch || undefined,
      source: source || undefined,
      entity: entity || undefined,
      role: role || undefined,
      batch: batchError ? undefined : batchFilter || undefined,
    }),
    [debouncedSearch, source, entity, role, batchFilter, batchError],
  );

  const hasFilters = Boolean(debouncedSearch || source || entity || role || batchFilter);

  const load = useCallback(async () => {
    if (batchError) return;
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    setLoading(true);
    setError(null);
    try {
      const result = await api.auditLog({ ...filters, limit: PAGE_LIMIT });
      if (seqRef.current !== seq) return;
      setData(result);
    } catch (err) {
      if (seqRef.current !== seq) return;
      setError(errorMessage(err));
    } finally {
      if (seqRef.current === seq) setLoading(false);
    }
  }, [filters, batchError]);

  // Load when the page becomes visible, when filters change, or when the refresh token moves.
  useEffect(() => {
    if (!active) return;
    void load();
  }, [active, load, refreshKey, reloadToken]);

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setSource('');
    setEntity('');
    setRole('');
    setBatch('');
  };

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const truncated = total > rows.length;

  const exportCsv = () => {
    if (rows.length === 0) return;
    const doc: ExportDoc = {
      fileBase: 'KitchenMRP_Audit_Log',
      title: 'Audit Log Report',
      subtitle: 'Every recorded change across UI edits, stock movements, Excel imports and import reverts.',
      meta: [
        ['Generated', fmtDateTime(new Date().toISOString())],
        ['Entries', fmtInt(rows.length)],
        ['Matching entries', fmtInt(total)],
        ['Search', debouncedSearch || 'None'],
        ['Source filter', source || 'All'],
        ['Entity filter', entity || 'All'],
        ['Role filter', role || 'All'],
        ['Batch filter', batchFilter || 'All'],
      ],
      landscape: true,
      sections: [
        {
          heading: 'Audit entries (newest first)',
          columns: [
            { label: 'Timestamp', align: 'left' },
            { label: 'User', align: 'left' },
            { label: 'Role', align: 'left' },
            { label: 'Action_Source', align: 'left' },
            { label: 'Entity', align: 'left' },
            { label: 'Entity_Label', align: 'left' },
            { label: 'Field_Changed', align: 'left' },
            { label: 'Old_Value', align: 'left' },
            { label: 'New_Value', align: 'left' },
            { label: 'Import_Batch_ID', align: 'right' },
          ],
          rows: rows.map((row: AuditLogRow) => [
            fmtDateTime(row.timestamp),
            row.user_name,
            row.role,
            row.action_source,
            row.entity,
            row.entity_label,
            row.field_changed,
            row.old_value ?? '',
            row.new_value ?? '',
            row.import_batch_id === null ? null : row.import_batch_id,
          ]),
          emptyText: 'No audit entries match these filters.',
        },
      ],
    };
    downloadCsv(doc);
    notify?.(`Exported ${fmtInt(rows.length)} audit rows to CSV.`);
  };

  return (
    <div className="space-y-6">
      <div className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-pine-700 text-white">
              <ShieldCheck className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="eyebrow">Phase 3 · Traceability</p>
              <h2 className="mt-0.5 text-xl font-semibold tracking-tight text-ink">Audit Log</h2>
              <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-soft">
                Every UI edit, stock movement, Excel import and import revert is recorded here. Search across
                all columns or filter by source, entity, role and import batch.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReloadToken((n) => n + 1)} disabled={loading}>
              {loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Refresh
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv} disabled={rows.length === 0}>
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="mt-5 grid gap-3 border-t border-line pt-5 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_auto]">
          <label className="block">
            <span className="field-label">Search</span>
            <span className="relative mt-1 block">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-ink-faint" />
              <input
                type="search"
                className="field-input pl-8"
                placeholder="User, field, value, item, batch #..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </span>
          </label>
          <label className="block">
            <span className="field-label">Action_Source</span>
            <select className="field-input mt-1" value={source} onChange={(event) => setSource(event.target.value)}>
              <option value="">All sources</option>
              {AUDIT_SOURCES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="field-label">Entity</span>
            <select className="field-input mt-1" value={entity} onChange={(event) => setEntity(event.target.value)}>
              <option value="">All entities</option>
              {AUDIT_ENTITIES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="field-label">Role</span>
            <select className="field-input mt-1" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="">All roles</option>
              {ROLE_ORDER.map((key: RoleKey) => (
                <option key={key} value={ROLE_LABELS[key]}>
                  {ROLE_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="field-label">Import_Batch_ID</span>
            <input
              type="text"
              inputMode="numeric"
              className={`field-input mt-1 ${batchError ? 'field-input-error' : ''}`}
              placeholder="e.g. 3"
              value={batch}
              onChange={(event) => setBatch(event.target.value.replace(/[^\d]/g, ''))}
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              className="btn btn-ghost btn-sm w-full sm:w-auto"
              onClick={clearFilters}
              disabled={!hasFilters && search === ''}
            >
              <X className="h-3.5 w-3.5" />
              Clear
            </button>
          </div>
        </div>
        {batchError && (
          <p className="field-error mt-1.5 flex items-center gap-1.5">
            <CircleExclamationPoint className="h-3.5 w-3.5" />
            {batchError}
          </p>
        )}
      </div>

      <div className="card overflow-hidden" data-tour="audit-table">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5 sm:px-6">
          <p className="text-[12.5px] text-ink-soft">
            {loading && !data ? (
              'Loading audit log...'
            ) : (
              <>
                Showing <span className="font-semibold text-ink">{fmtInt(rows.length)}</span> of{' '}
                <span className="font-semibold text-ink">{fmtInt(total)}</span>{' '}
                {total === 1 ? 'entry' : 'entries'}
                {hasFilters ? ' (filtered)' : ''}
              </>
            )}
          </p>
          {loading && data && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-faint">
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> Updating...
            </span>
          )}
        </div>

        {error && (
          <div className="border-b border-tomato-line bg-tomato-soft px-5 py-3 text-[12.5px] text-tomato-dark sm:px-6">
            {error}
          </div>
        )}

        {truncated && (
          <div className="border-b border-saffron-line bg-saffron-soft px-5 py-2.5 text-[12px] text-saffron-dark sm:px-6">
            The log has {fmtInt(total)} matching entries. The table shows the newest {fmtInt(rows.length)}. Use
            the search or filters to narrow the list.
          </div>
        )}

        {!data && loading ? (
          <div className="flex items-center gap-2 px-5 py-10 text-[13px] text-ink-soft sm:px-6">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Loading audit log...
          </div>
        ) : !data && error ? (
          <div className="px-5 py-8 text-center text-[13px] text-ink-soft sm:px-6">
            The audit log could not be loaded. Press Refresh to try again.
          </div>
        ) : rows.length === 0 ? (
          <div className="px-5 py-10 text-center text-[13px] text-ink-soft sm:px-6">
            {hasFilters
              ? 'No audit entries match these filters. Clear the filters to see the full log.'
              : 'No audit entries yet. Edit a material, move stock or run an import to create entries.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] border-collapse text-[12px]">
              <thead>
                <tr className="bg-paper text-left text-[10.5px] tracking-wide text-ink-faint uppercase">
                  <th className="th border-b border-line">Timestamp</th>
                  <th className="th border-b border-line">User</th>
                  <th className="th border-b border-line">Role</th>
                  <th className="th border-b border-line">
                    <InfoTooltip text="Where the change came from: UI (button or form), Stock Movement (receive, issue, adjustment), Excel Import, or Import Revert.">
                      Action_Source
                    </InfoTooltip>
                  </th>
                  <th className="th border-b border-line">
                    <InfoTooltip text="The table and record that changed, for example Raw_Materials · RAW-1001 Chicken Breast.">
                      Entity
                    </InfoTooltip>
                  </th>
                  <th className="th border-b border-line">
                    <InfoTooltip text="The single field that changed. Import and revert entries log one row per changed field.">
                      Field_Changed
                    </InfoTooltip>
                  </th>
                  <th className="th border-b border-line">
                    <InfoTooltip text="The value before the change. Empty when the value was null or new.">
                      Old_Value
                    </InfoTooltip>
                  </th>
                  <th className="th border-b border-line">
                    <InfoTooltip text="The value after the change. Empty when the value was cleared.">
                      New_Value
                    </InfoTooltip>
                  </th>
                  <th className="th border-b border-line">
                    <InfoTooltip text="Links the change to the import batch that caused it. Empty for manual edits and stock moves.">
                      Import_Batch_ID
                    </InfoTooltip>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="td border-b border-line whitespace-nowrap text-ink-soft">
                      {fmtDateTime(row.timestamp)}
                    </td>
                    <td className="td border-b border-line font-medium whitespace-nowrap text-ink">
                      {row.user_name}
                    </td>
                    <td className="td border-b border-line whitespace-nowrap text-ink-soft">{row.role}</td>
                    <td className="td border-b border-line">
                      <SourceBadge source={row.action_source} />
                    </td>
                    <td className="td border-b border-line">
                      <span className="block font-mono text-[11.5px] font-semibold whitespace-nowrap text-ink">
                        {row.entity}
                      </span>
                      {row.entity_label && (
                        <span className="mt-0.5 block max-w-[220px] truncate text-[11px] text-ink-faint" title={row.entity_label}>
                          {row.entity_label}
                        </span>
                      )}
                    </td>
                    <td className="td border-b border-line font-medium whitespace-nowrap text-ink">
                      {row.field_changed}
                    </td>
                    <td className="td border-b border-line">
                      <ValueCell value={row.old_value} tone="old" />
                    </td>
                    <td className="td border-b border-line">
                      <ValueCell value={row.new_value} tone="new" />
                    </td>
                    <td className="td border-b border-line whitespace-nowrap">
                      {row.import_batch_id === null ? (
                        <span className="text-ink-faint">—</span>
                      ) : (
                        <button
                          type="button"
                          className="code-chip font-semibold text-pine-700 hover:bg-pine-50"
                          title={`Filter by import batch #${row.import_batch_id}`}
                          onClick={() => setBatch(String(row.import_batch_id))}
                        >
                          #{row.import_batch_id}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
