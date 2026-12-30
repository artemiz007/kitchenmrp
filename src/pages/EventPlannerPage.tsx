import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  ChefHat,
  CircleCheck,
  CircleDollarSign,
  CircleExclamationPoint,
  ClipboardList,
  FilePenLine,
  History,
  ListChecks,
  LoaderCircle,
  LockKeyhole,
  PackagePlus,
  Plus,
  ReceiptText,
  RotateCcw,
  Save,
  Trash,
  TriangleExclamationPoint,
  Undo2,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { InfoTooltip } from '../components/InfoTooltip';
import { buildEventExportDoc, buildPurchaseRequestDoc, buildRequisitionDoc, exportDoc } from '../lib/exports';
import { daysUntil, fmtAed, fmtDate, fmtDateTime, fmtInt, fmtMoney, fmtPct, fmtQty, fmtQtyUom } from '../lib/format';
import { actorFor, can } from '../lib/roles';
import type {
  BootstrapData,
  Dish,
  EventInput,
  EventStatus,
  InventoryTransaction,
  KitchenEvent,
  RoleKey,
  TransactionType,
} from '../lib/types';
import {
  STATUS_LABELS,
  TRANSACTION_LABELS,
  eventTransactions,
  groupRowsByZone,
  planEventFromSnapshot,
  planEventLive,
  type EventPlan,
  type PickingRow,
  type PlanDishLine,
} from '../lib/eventPlan';
import ExportButtons from '../components/ExportButtons';
import SummaryStrip, { type SummaryItem } from '../components/SummaryStrip';
import { Drawer, StatusBadge, StorageZone } from '../components/ui';

interface EventPlannerPageProps {
  data: BootstrapData;
  onChanged: (message: string) => Promise<void>;
  onNavigate: (view: 'materials') => void;
  role: RoleKey;
}

/* ------------------------------------------------------------------ */
/* Draft form model                                                    */
/* ------------------------------------------------------------------ */

interface DraftLine {
  key: number;
  dish_id: number;
  trays: string;
}

interface DraftForm {
  event_name: string;
  client_name: string;
  event_date: string;
  lines: DraftLine[];
}

interface ValidationResult {
  event_name?: string;
  client_name?: string;
  event_date?: string;
  general?: string;
  lines: Record<number, string>;
}

const EMPTY_VALIDATION: ValidationResult = { lines: {} };

function hasErrors(v: ValidationResult): boolean {
  return Boolean(v.event_name || v.client_name || v.event_date || v.general) || Object.keys(v.lines).length > 0;
}

function isoFromToday(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function blankDraft(): DraftForm {
  return { event_name: '', client_name: '', event_date: isoFromToday(7), lines: [] };
}

function parseTrays(value: string): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function countdown(iso: string): string {
  const days = daysUntil(iso);
  if (days === null) return '';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `in ${days} days`;
  if (days === -1) return 'Yesterday';
  return `${Math.abs(days)} days ago`;
}

function validateDraft(form: DraftForm, dishes: Dish[]): ValidationResult {
  const result: ValidationResult = { lines: {} };
  const name = form.event_name.trim();
  if (!name) result.event_name = 'Event name is required.';
  else if (name.length > 120) result.event_name = 'Event name must be 120 characters or fewer.';
  const client = form.client_name.trim();
  if (!client) result.client_name = 'Client name is required.';
  else if (client.length > 120) result.client_name = 'Client name must be 120 characters or fewer.';
  if (!form.event_date) result.event_date = 'Event date is required.';
  else {
    const parsedDate = new Date(`${form.event_date}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(form.event_date) ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== form.event_date
    ) {
      result.event_date = 'Enter a valid event date.';
    }
  }
  if (form.lines.length === 0) result.general = 'Add at least one dish to the event.';
  const dishIds = new Set(dishes.map((d) => d.id));
  const seen = new Set<number>();
  form.lines.forEach((line, index) => {
    const n = index + 1;
    if (!line.dish_id || !dishIds.has(line.dish_id)) {
      result.lines[line.key] = `Dish line ${n}: choose a dish.`;
      return;
    }
    if (seen.has(line.dish_id)) {
      result.lines[line.key] = `Dish line ${n}: this dish is already in the event. Increase its trays instead.`;
      return;
    }
    seen.add(line.dish_id);
    const trays = line.trays.trim();
    if (!/^[1-9]\d*$/.test(trays)) {
      result.lines[line.key] = `Dish line ${n}: enter trays as a whole number above zero.`;
      return;
    }
    if (Number(trays) > 100000) {
      result.lines[line.key] = `Dish line ${n}: trays must be 100,000 or fewer.`;
    }
  });
  return result;
}

type ModalState =
  | { kind: 'confirm' }
  | { kind: 'release' }
  | { kind: 'issue' }
  | { kind: 'complete' }
  | { kind: 'delete' }
  | { kind: 'discard'; target: number | 'new' };

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                         */
/* ------------------------------------------------------------------ */

const EVENT_STATUS_META: Record<EventStatus, { className: string; Icon: typeof CircleCheck }> = {
  Draft: { className: 'bg-[#eef2f6] text-[#475569] ring-[#cbd5e1]', Icon: FilePenLine },
  Confirmed: { className: 'bg-[#e8ecf5] text-[#3b4c7a] ring-[#b9c3da]', Icon: LockKeyhole },
  Issued_to_Kitchen: { className: 'bg-[#eef2f6] text-[#334155] ring-[#94a3b8]', Icon: ChefHat },
  Completed: { className: 'bg-[#e8f1ec] text-[#2f6149] ring-[#b7d1c2]', Icon: CircleCheck },
};

function EventStatusBadge({ status, size = 'md' }: { status: EventStatus; size?: 'sm' | 'md' }) {
  const meta = EVENT_STATUS_META[status] ?? EVENT_STATUS_META.Draft;
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded font-bold whitespace-nowrap ring-1 ${meta.className} ${
        size === 'sm' ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-1 text-[11px]'
      }`}
    >
      <Icon className="h-3 w-3 shrink-0" strokeWidth={2.4} />
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

function Readout({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'accent' | 'danger' | 'good';
}) {
  const valueTone =
    tone === 'accent'
      ? 'text-saffron-dark'
      : tone === 'danger'
        ? 'text-tomato-dark'
        : tone === 'good'
          ? 'text-leaf-dark'
          : 'text-ink';
  return (
    <div className="rounded-xl border border-line bg-paper/60 px-3.5 py-2.5">
      <p className="text-[10.5px] font-bold tracking-[0.09em] text-ink-faint uppercase">{label}</p>
      <p className={`mt-0.5 font-display text-[19px] leading-tight font-semibold tabular-nums ${valueTone}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-snug text-ink-faint">{hint}</p>}
    </div>
  );
}

function ErrorAlert({ message }: { message: string }) {
  return (
    <div
      className="flex items-start gap-2 rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark"
      role="alert"
    >
      <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0">{message}</span>
    </div>
  );
}

function ExpiryChip({ expiry }: { expiry: string | null }) {
  const days = daysUntil(expiry);
  if (days === null) return <span className="text-[11px] whitespace-nowrap text-ink-faint">No expiry date</span>;
  if (days < 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-tomato-soft px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap text-tomato-dark ring-1 ring-tomato-line">
        <CalendarClock className="h-3 w-3 shrink-0" />
        Expired {Math.abs(days)} d ago · {fmtDate(expiry)}
      </span>
    );
  }
  if (days <= 7) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-saffron-soft px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap text-saffron-dark ring-1 ring-saffron-line"
        title="Expires within 7 days. Pick this item first (FEFO)."
      >
        <TriangleExclamationPoint className="h-3 w-3 shrink-0" strokeWidth={2.4} />
        {days === 0 ? 'Expires today' : `Expires in ${days} d`} · {fmtDate(expiry)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11.5px] whitespace-nowrap text-ink-faint">
      <CalendarClock className="h-3 w-3 shrink-0" />
      {fmtDate(expiry)}
    </span>
  );
}

const TX_TONE: Record<TransactionType, string> = {
  Receive: 'bg-leaf-soft text-leaf-dark ring-leaf-line',
  Reserve: 'bg-harbor-soft text-harbor ring-harbor-line',
  Release_Reserve: 'bg-paper text-ink-soft ring-line-strong',
  Kitchen_Issue: 'bg-saffron-soft text-saffron-dark ring-saffron-line',
  Adjustment: 'bg-tomato-soft text-tomato-dark ring-tomato-line',
};

/* ------------------------------------------------------------------ */
/* Consolidated picking & procurement card                             */
/* ------------------------------------------------------------------ */

function PickingRowView({ row }: { row: PickingRow }) {
  const shortage = row.exact_shortage > 1e-9;
  const orderRequired = row.status === 'order-required';
  return (
    <tr className={`border-b border-line last:border-b-0 ${orderRequired ? 'bg-tomato-soft/20' : 'hover:bg-paper/50'}`}>
      <td className="td max-w-[300px] min-w-[210px] whitespace-normal">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="code-chip">{row.item_code}</span>
          <span className="text-[13px] font-semibold text-ink">{row.name}</span>
          {row.missing && (
            <span className="rounded-full bg-tomato-soft px-1.5 py-0.5 text-[10px] font-bold text-tomato-dark ring-1 ring-tomato-line">
              Removed from stock
            </span>
          )}
        </div>
        {row.used_in.length > 0 && (
          <p className="mt-0.5 text-[11px] leading-snug text-ink-faint">Used in: {row.used_in.join(', ')}</p>
        )}
      </td>
      <td className="td">
        <ExpiryChip expiry={row.expiry_date} />
      </td>
      <td className="td-num">
        <span className="font-semibold text-ink">{fmtQty(row.gross_qty)}</span>
        <span className="text-[11px] text-ink-faint"> {row.base_uom}</span>
      </td>
      <td className="td-num text-ink-soft">{fmtQty(row.physical_stock)}</td>
      <td className={`td-num ${row.other_reserved > 0 ? 'text-ink-soft' : 'text-ink-faint'}`}>{fmtQty(row.other_reserved)}</td>
      <td className={`td-num font-semibold ${orderRequired ? 'text-tomato-dark' : 'text-ink'}`}>
        {fmtQty(row.free_available)}
        <span className="text-[11px] font-normal text-ink-faint"> {row.base_uom}</span>
      </td>
      <td className="td-num text-ink-soft">{fmtQty(row.min_stock_keep)}</td>
      <td className={`td-num ${shortage ? 'font-bold text-tomato-dark' : 'text-ink-faint'}`}>
        {shortage ? fmtQty(row.exact_shortage) : '0'}
      </td>
      <td className="td-num">
        {row.order_packs > 0 ? (
          <>
            <span className="font-bold text-ink">
              {fmtInt(row.order_packs)} {row.order_packs === 1 ? 'pack' : 'packs'}
            </span>
            <div className="text-[11px] text-ink-faint">
              = {fmtQtyUom(row.rounded_order_qty, row.base_uom)} · {fmtAed(row.order_cost_aed)}
            </div>
          </>
        ) : (
          <span className="text-ink-faint">0</span>
        )}
      </td>
      <td className="td">
        <StatusBadge status={row.status} size="sm" />
      </td>
    </tr>
  );
}

function PickingTableCard({ plan, mode }: { plan: EventPlan; mode: 'draft' | 'active' }) {
  const groups = groupRowsByZone(plan.rows);
  const orderRows = plan.rows.filter((r) => r.order_packs > 0);
  const orderValue = orderRows.reduce((sum, r) => sum + r.order_cost_aed, 0);
  const needOrder = plan.requiredRows.length;

  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <p className="eyebrow">Consolidated Picking &amp; Procurement</p>
          <h3 className="mt-0.5 flex items-center gap-1.5 text-base font-semibold text-ink">
            <ClipboardList className="h-4 w-4 text-saffron" />
            Ingredient Picking List
            <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink-soft">
              {plan.rows.length} items
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-ink-soft">
            All raw materials across every dish, including sub-recipe ingredients, merged into one deduplicated list. Grouped by storage zone
            in picking order: Chiller → Freezer → Dry Store.
          </p>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-line bg-paper px-4 py-2.5 text-xs text-ink-soft sm:px-5">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-leaf" />
          <span>
            Items: <span className="font-bold text-ink tabular-nums">{fmtInt(plan.rows.length)}</span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-tomato" />
          <span>
            Free stock short: <span className="font-bold text-ink tabular-nums">{fmtInt(needOrder)}</span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-saffron" />
          <span>
            Supplier order: <span className="font-bold text-ink tabular-nums">{fmtInt(orderRows.length)} lines · {fmtAed(orderValue)}</span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="rounded-full bg-saffron-soft px-2 py-0.5 text-[10px] font-bold text-saffron-dark ring-1 ring-saffron-line">Amber</span>
          <span>expires in 7 days or less — pick first (FEFO)</span>
        </span>
        <span className="ml-auto hidden text-[11px] text-ink-faint xl:inline">
          {mode === 'draft'
            ? 'Quantities and costs use live prices. Stock is live.'
            : 'Quantities and costs are locked in the snapshot. Stock, reservations and expiry dates are live.'}
        </span>
      </div>

      {plan.rows.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-ink-soft">
          No ingredients yet. Add dish lines with recipes to build the consolidated picking list.
        </p>
      ) : (
        <div className="scroll-slim overflow-x-auto">
          <table className="w-full min-w-[1260px] border-collapse text-left">
            <caption className="sr-only">
              Consolidated picking and procurement list. Quantities are in each item&apos;s base UOM.
            </caption>
            <thead>
              <tr className="border-b border-line bg-[#eef2f6]">
                <th className="th">
                  <InfoTooltip text="Raw material code and name from the ledger. Rows are grouped by storage zone for picking.">
                    Item Code &amp; Name
                  </InfoTooltip>
                </th>
                <th className="th">
                  <InfoTooltip text="Earliest expiry date across open batches. Red means expired; amber means use first within 7 days (FEFO).">
                    Nearest Expiry Date
                  </InfoTooltip>
                </th>
                <th className="th-num">
                  <InfoTooltip text="Total as-purchased quantity for all dishes and trays in this event, after edible yield. Shown in the item base UOM.">
                    Total Gross Required
                  </InfoTooltip>
                </th>
                <th className="th-num">
                  <InfoTooltip text="Current Stock On Hand for the item, including any quantity reserved.">
                    Physical Stock
                  </InfoTooltip>
                </th>
                <th className="th-num">
                  <InfoTooltip text="Stock already held for other confirmed events. This event cannot use it.">
                    Already Reserved (Other Events)
                  </InfoTooltip>
                </th>
                <th className="th-num">
                  <InfoTooltip text="Stock On Hand minus stock reserved for other events. This is the stock available to this event right now.">
                    Free Available Stock
                  </InfoTooltip>
                </th>
                <th className="th-num">
                  <InfoTooltip text="Par level (safety buffer) that should stay on the shelf after this event is served.">
                    Min Stock to Keep
                  </InfoTooltip>
                </th>
                <th className="th-num">
                  <InfoTooltip text="Total Gross Required + Min Stock to Keep − Free Available Stock. Zero or less means stock covers the event and the par level.">
                    Exact Shortage
                  </InfoTooltip>
                </th>
                <th className="th-num">
                  <InfoTooltip text="Exact shortage divided by purchase pack size, rounded up to whole packs, because suppliers sell sealed packs only.">
                    Rounded Supplier Order Qty (Packs)
                  </InfoTooltip>
                </th>
                <th className="th">
                  <InfoTooltip text="Stock cover for the line: Covered, Near par or Reorder required.">
                    Status
                  </InfoTooltip>
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => {
                const zonePacks = group.rows.reduce((sum, r) => sum + r.order_packs, 0);
                return (
                  <Fragment key={group.zone}>
                    <tr className="border-b border-line bg-paper/70">
                      <td colSpan={10} className="px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <StorageZone zone={group.zone} />
                            <span className="text-[11px] font-bold tracking-[0.07em] text-ink-faint uppercase">
                              {group.rows.length} {group.rows.length === 1 ? 'item' : 'items'}
                            </span>
                          </div>
                          {zonePacks > 0 && (
                            <span className="text-[11px] font-semibold whitespace-nowrap text-saffron-dark">
                              {fmtInt(zonePacks)} {zonePacks === 1 ? 'pack' : 'packs'} to order for this zone
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                    {group.rows.map((row) => (
                      <PickingRowView key={row.raw_material_id} row={row} />
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-line bg-paper/40 px-4 py-2 text-[11px] text-ink-faint sm:px-5">
        All quantities are in each item&apos;s base UOM (kg, L or pcs). Exact shortage = gross required + min stock to keep − free available stock.
        Rounded supplier order = exact shortage rounded up to whole purchase packs.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Snapshot tables                                                     */
/* ------------------------------------------------------------------ */

function EventDishesTable({ dishes }: { dishes: PlanDishLine[] }) {
  let trays = 0;
  let cost = 0;
  let selling = 0;
  for (const dish of dishes) {
    trays += dish.tray_count;
    cost += dish.line_total_aed;
    selling += dish.selling_price_per_tray_aed * dish.tray_count;
  }
  const fcPct = selling > 1e-9 ? (cost / selling) * 100 : null;
  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-base font-semibold text-ink">
            <ReceiptText className="h-4 w-4 text-saffron" />
            Event Dishes
            <span className="rounded-full bg-harbor-soft px-2 py-0.5 text-[10px] font-bold tracking-wide text-harbor uppercase ring-1 ring-harbor-line">
              Locked Cost
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-ink-soft">
            Selling prices and ingredient costs are fixed in the event snapshot taken when the event was confirmed.
          </p>
        </div>
        <span className="text-xs whitespace-nowrap text-ink-soft">
          <span className="font-bold text-ink tabular-nums">{dishes.length}</span> dishes ·{' '}
          <span className="font-bold text-ink tabular-nums">{fmtInt(trays)}</span> trays
        </span>
      </header>
      <div className="scroll-slim overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-left">
          <caption className="sr-only">Dishes in this event with locked costs</caption>
          <thead>
            <tr className="border-b border-line bg-[#eef2f6]">
              <th className="th">Dish</th>
              <th className="th-num">Trays</th>
              <th className="th-num">Selling / Tray</th>
              <th className="th-num">Cost / Tray (Locked)</th>
              <th className="th-num">Line Cost (Locked)</th>
              <th className="th-num">Food Cost %</th>
            </tr>
          </thead>
          <tbody>
            {dishes.map((dish) => {
              const over = dish.food_cost_pct !== null && dish.food_cost_pct > dish.target_food_cost_pct + 1e-9;
              return (
                <tr key={dish.dish_id} className="border-b border-line hover:bg-paper/50">
                  <td className="td max-w-[320px] whitespace-normal">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="code-chip">{dish.code}</span>
                      <span className="font-semibold text-ink">{dish.name}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-ink-faint">{dish.category}</p>
                  </td>
                  <td className="td-num font-semibold text-ink">{fmtInt(dish.tray_count)}</td>
                  <td className="td-num text-ink-soft">{fmtAed(dish.selling_price_per_tray_aed)}</td>
                  <td className="td-num text-ink-soft">{fmtAed(dish.cost_per_tray_aed)}</td>
                  <td className="td-num font-semibold text-ink">{fmtAed(dish.line_total_aed)}</td>
                  <td className="td-num">
                    {dish.food_cost_pct === null ? (
                      <span className="text-ink-faint">—</span>
                    ) : (
                      <>
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ${
                            over
                              ? 'bg-tomato-soft text-tomato-dark ring-tomato-line'
                              : 'bg-leaf-soft text-leaf-dark ring-leaf-line'
                          }`}
                        >
                          {fmtPct(dish.food_cost_pct)}
                        </span>
                        <div className="mt-0.5 text-[10.5px] text-ink-faint">target {fmtPct(dish.target_food_cost_pct, 0)}</div>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
            <tr className="border-t border-line-strong bg-paper/70 font-semibold">
              <td className="td text-ink">Event total</td>
              <td className="td-num text-ink tabular-nums">{fmtInt(trays)}</td>
              <td className="td-num text-ink tabular-nums">{fmtAed(selling)}</td>
              <td className="td-num text-ink-faint">—</td>
              <td className="td-num text-ink tabular-nums">{fmtAed(cost)}</td>
              <td className="td-num text-ink tabular-nums">{fmtPct(fcPct)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function IssuedMaterialsTable({ rows }: { rows: PickingRow[] }) {
  const totalCost = rows.reduce((sum, r) => sum + r.cost_aed, 0);
  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-base font-semibold text-ink">
            <PackagePlus className="h-4 w-4 text-saffron" />
            Ingredients Issued to the Kitchen
          </h3>
          <p className="mt-0.5 text-xs text-ink-soft">
            Locked quantities deducted from Stock On Hand and Reserved Stock when the event was issued.
          </p>
        </div>
        <span className="text-xs whitespace-nowrap text-ink-soft">
          <span className="font-bold text-ink tabular-nums">{rows.length}</span> items ·{' '}
          <span className="font-bold text-ink tabular-nums">{fmtAed(totalCost)}</span> locked cost
        </span>
      </header>
      <div className="scroll-slim overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-left">
          <caption className="sr-only">Ingredients issued to the kitchen from the locked snapshot</caption>
          <thead>
            <tr className="border-b border-line bg-[#eef2f6]">
              <th className="th">Item Code &amp; Name</th>
              <th className="th">Storage Zone</th>
              <th className="th-num">Qty Issued (Locked)</th>
              <th className="th-num">Locked Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.raw_material_id} className="border-b border-line last:border-b-0 hover:bg-paper/50">
                <td className="td max-w-[320px] whitespace-normal">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="code-chip">{row.item_code}</span>
                    <span className="font-semibold text-ink">{row.name}</span>
                  </div>
                  {row.used_in.length > 0 && (
                    <p className="mt-0.5 text-[11px] leading-snug text-ink-faint">Used in: {row.used_in.join(', ')}</p>
                  )}
                </td>
                <td className="td">
                  <StorageZone zone={row.storage_location} />
                </td>
                <td className="td-num font-semibold text-ink">
                  {fmtQtyUom(row.gross_qty, row.base_uom)}
                </td>
                <td className="td-num text-ink-soft">{fmtAed(row.cost_aed)}</td>
              </tr>
            ))}
            <tr className="border-t border-line-strong bg-paper/70 font-semibold">
              <td className="td text-ink" colSpan={3}>
                Total locked ingredient cost
              </td>
              <td className="td-num text-ink tabular-nums">{fmtAed(totalCost)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LedgerTable({ rows }: { rows: InventoryTransaction[] }) {
  return (
    <section className="card overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-base font-semibold text-ink">
            <History className="h-4 w-4 text-saffron" />
            Stock Ledger for this Event
          </h3>
          <p className="mt-0.5 text-xs text-ink-soft">
            Every reservation, release and kitchen issue logged against this event. Newest first.
          </p>
        </div>
        <span className="rounded-full border border-line bg-paper px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-ink-soft">
          {rows.length} {rows.length === 1 ? 'entry' : 'entries'}
        </span>
      </header>
      {rows.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-ink-soft">
          No stock transactions for this event yet. Confirm the event to reserve stock and start the ledger.
        </p>
      ) : (
        <div className="scroll-slim max-h-[440px] overflow-auto">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <caption className="sr-only">Inventory transactions for this event</caption>
            <thead className="sticky top-0">
              <tr className="border-b border-line bg-[#eef2f6]">
                <th className="th">Time</th>
                <th className="th">Type</th>
                <th className="th">Item</th>
                <th className="th-num">Qty Change</th>
                <th className="th">Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((tx) => (
                <tr key={tx.id} className="border-b border-line last:border-b-0 hover:bg-paper/50">
                  <td className="td text-xs whitespace-nowrap text-ink-soft">{fmtDateTime(tx.created_at)}</td>
                  <td className="td">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap ring-1 ${TX_TONE[tx.transaction_type] ?? TX_TONE.Adjustment}`}
                    >
                      {TRANSACTION_LABELS[tx.transaction_type] ?? tx.transaction_type}
                    </span>
                  </td>
                  <td className="td">
                    <span className="code-chip">{tx.item_code}</span>{' '}
                    <span className="text-[12.5px] font-medium text-ink">{tx.material_name}</span>
                  </td>
                  <td className={`td-num font-semibold ${tx.qty_delta < 0 ? 'text-tomato-dark' : 'text-leaf-dark'}`}>
                    {tx.qty_delta < 0 ? '−' : '+'}
                    {fmtQty(Math.abs(tx.qty_delta))}
                    <span className="text-[11px] font-normal text-ink-faint"> {tx.base_uom}</span>
                  </td>
                  <td className="td max-w-[340px] text-xs whitespace-normal text-ink-soft">{tx.notes ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LiveVsLocked({ lockedCost, liveCost }: { lockedCost: number; liveCost: number }) {
  const delta = liveCost - lockedCost;
  const pct = lockedCost > 1e-9 ? (delta / lockedCost) * 100 : null;
  const up = delta > 0.005;
  const down = delta < -0.005;
  const sign = up ? '+' : down ? '−' : '';
  return (
    <div
      className={`flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-xs font-medium ring-1 ${
        up
          ? 'bg-tomato-soft text-tomato-dark ring-tomato-line'
          : down
            ? 'bg-leaf-soft text-leaf-dark ring-leaf-line'
            : 'bg-paper text-ink-soft ring-line'
      }`}
    >
      <CircleDollarSign className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">
        <p className="text-[13px] font-semibold">
          {up
            ? 'Supplier prices rose after the lock'
            : down
              ? 'Supplier prices fell after the lock'
              : 'Supplier prices match the lock'}
        </p>
        <p className="mt-0.5 leading-relaxed">
          At today&apos;s prices the ingredients would cost{' '}
          <span className="font-bold tabular-nums">{fmtAed(liveCost)}</span> ({sign}
          {fmtAed(Math.abs(delta))}
          {pct !== null ? `, ${sign}${fmtPct(Math.abs(pct))}` : ''} against the locked cost). The event keeps its locked cost of{' '}
          <span className="font-bold tabular-nums">{fmtAed(lockedCost)}</span>, so this event&apos;s historical margin does not change.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function EventPlannerPage({ data, onChanged, onNavigate, role }: EventPlannerPageProps) {
  const canDraft = can(role, 'events.draft');
  const canConfirm = can(role, 'events.confirm');
  const canRelease = can(role, 'events.release');
  const canIssue = can(role, 'stock.issue');
  const canComplete = can(role, 'events.complete');
  const canExportPurchase = can(role, 'stock.receive') || can(role, 'imports.manage');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [draft, setDraft] = useState<DraftForm | null>(null);
  const [dirty, setDirty] = useState(false);
  const [validation, setValidation] = useState<ValidationResult>(EMPTY_VALIDATION);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [modal, setModal] = useState<ModalState | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const nextLineKey = useRef(1);
  const loadedKeyRef = useRef<string | null>(null);

  const events = data.events;
  const isCreating = creatingNew || events.length === 0;
  const selectedEvent = isCreating ? null : events.find((e) => e.id === selectedId) ?? null;
  const editingId = isCreating ? null : selectedEvent?.id ?? null;
  const draftKey = isCreating ? 'new' : selectedEvent ? `event:${selectedEvent.id}:${selectedEvent.status}` : 'none';

  const draftFromEvent = (event: KitchenEvent): DraftForm => ({
    event_name: event.event_name,
    client_name: event.client_name,
    event_date: event.event_date,
    lines: event.dishes.map((line) => ({
      key: nextLineKey.current++,
      dish_id: line.dish_id,
      trays: String(line.tray_count),
    })),
  });

  /* Keep the selection pointing at a real event. */
  useEffect(() => {
    if (creatingNew) return;
    if (selectedId === null) {
      if (events.length > 0) setSelectedId(events[0].id);
      return;
    }
    if (!events.some((e) => e.id === selectedId)) {
      setSelectedId(events[0]?.id ?? null);
    }
  }, [creatingNew, selectedId, events]);

  /* Quick selector in the top bar jumps to an event. */
  useEffect(() => {
    const onFocusEvent = (event: Event) => {
      const id = (event as CustomEvent<number>).detail;
      if (typeof id === 'number' && events.some((ev) => ev.id === id)) requestSelect(id);
    };
    window.addEventListener('kitchenmrp:focus-event', onFocusEvent);
    return () => window.removeEventListener('kitchenmrp:focus-event', onFocusEvent);
  });

  /* Load the draft form when the selected event or its status changes. */
  useEffect(() => {
    if (loadedKeyRef.current === draftKey) return;
    loadedKeyRef.current = draftKey;
    setValidation(EMPTY_VALIDATION);
    setFormError(null);
    setDirty(false);
    if (draftKey === 'new') {
      setDraft(blankDraft());
      return;
    }
    if (draftKey === 'none') {
      setDraft(null);
      return;
    }
    const event = events.find((e) => e.id === selectedId) ?? null;
    if (event && event.status === 'Draft') {
      setDraft({
        event_name: event.event_name,
        client_name: event.client_name,
        event_date: event.event_date,
        lines: event.dishes.map((line) => ({
          key: nextLineKey.current++,
          dish_id: line.dish_id,
          trays: String(line.tray_count),
        })),
      });
    } else {
      setDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, events, selectedId]);

  const draftPlan = useMemo(() => {
    if (!draft) return null;
    return planEventLive(
      data,
      draft.lines.map((line) => ({ dish_id: line.dish_id, tray_count: parseTrays(line.trays) })),
    );
  }, [data, draft]);

  const snapshotPlan = useMemo(() => {
    if (!selectedEvent || selectedEvent.status === 'Draft') return null;
    return planEventFromSnapshot(data, selectedEvent);
  }, [data, selectedEvent]);

  /* ---------------- draft handlers ---------------- */

  function updateDraft(patch: Partial<DraftForm>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
    setValidation(EMPTY_VALIDATION);
    setFormError(null);
  }

  function updateLine(key: number, patch: Partial<DraftLine>) {
    setDraft((current) =>
      current ? { ...current, lines: current.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) } : current,
    );
    setDirty(true);
    setValidation(EMPTY_VALIDATION);
    setFormError(null);
  }

  function removeLine(key: number) {
    setDraft((current) => (current ? { ...current, lines: current.lines.filter((line) => line.key !== key) } : current));
    setDirty(true);
    setValidation(EMPTY_VALIDATION);
    setFormError(null);
  }

  const usedDishIds = new Set((draft?.lines ?? []).map((line) => line.dish_id));
  const canAddDish = data.dishes.some((dish) => !usedDishIds.has(dish.id));

  function addLine() {
    if (!draft) return;
    const next = data.dishes.find((dish) => !usedDishIds.has(dish.id));
    if (!next) return;
    setDraft({ ...draft, lines: [...draft.lines, { key: nextLineKey.current++, dish_id: next.id, trays: '20' }] });
    setDirty(true);
    setValidation(EMPTY_VALIDATION);
    setFormError(null);
  }

  function discardDraft() {
    setDirty(false);
    setValidation(EMPTY_VALIDATION);
    setFormError(null);
    if (editingId === null || !selectedEvent) {
      setDraft(blankDraft());
    } else {
      setDraft(draftFromEvent(selectedEvent));
    }
  }

  /* ---------------- selection ---------------- */

  function applySelect(target: number | 'new') {
    setDirty(false);
    setValidation(EMPTY_VALIDATION);
    setFormError(null);
    setModalError(null);
    if (target === 'new') {
      setCreatingNew(true);
      setSelectedId(null);
      setDraft(blankDraft());
      return;
    }
    const event = events.find((e) => e.id === target) ?? null;
    setCreatingNew(false);
    setSelectedId(target);
    setDraft(event && event.status === 'Draft' ? draftFromEvent(event) : null);
  }

  function requestSelect(target: number | 'new') {
    if (target === 'new') {
      if (isCreating && !dirty) return;
    } else if (!isCreating && selectedEvent?.id === target) {
      return;
    }
    if (dirty) {
      setModalError(null);
      setModal({ kind: 'discard', target });
      return;
    }
    applySelect(target);
  }

  /* ---------------- modal plumbing ---------------- */

  function openModal(next: ModalState) {
    setModalError(null);
    setModal(next);
  }

  function closeModal() {
    if (modalBusy) return;
    setModal(null);
    setModalError(null);
  }

  /* ---------------- save / confirm ---------------- */

  async function persistDraft(): Promise<KitchenEvent | null> {
    if (!draft) return null;
    const errors = validateDraft(draft, data.dishes);
    setValidation(errors);
    if (hasErrors(errors)) {
      setFormError('Fix the highlighted fields, then save the draft.');
      return null;
    }
    const payload: EventInput = {
      event_name: draft.event_name.trim(),
      client_name: draft.client_name.trim(),
      event_date: draft.event_date,
      dishes: draft.lines.map((line) => ({ dish_id: line.dish_id, tray_count: Number(line.trays.trim()) })),
    };
    setSaving(true);
    setFormError(null);
    try {
      if (editingId === null) {
        const created = await api.createEvent(payload);
        await onChanged(`Draft "${created.event_name}" saved.`);
        setCreatingNew(false);
        setSelectedId(created.id);
        setDirty(false);
        return created;
      }
      const updated = await api.updateEvent(editingId, payload);
      await onChanged(`Draft "${updated.event_name}" saved.`);
      setDirty(false);
      return updated;
    } catch (error: unknown) {
      const message = errorMessage(error);
      setFormError(message);
      setModalError(message);
      return null;
    } finally {
      setSaving(false);
    }
  }

  function openConfirm() {
    if (!draft) return;
    const errors = validateDraft(draft, data.dishes);
    setValidation(errors);
    if (hasErrors(errors)) {
      setFormError('Fix the highlighted fields, then confirm the event.');
      return;
    }
    setFormError(null);
    openModal({ kind: 'confirm' });
  }

  async function handleConfirmReserve() {
    if (!draft) return;
    setModalBusy(true);
    setModalError(null);
    try {
      let target = selectedEvent;
      if (editingId === null || dirty) {
        const saved = await persistDraft();
        if (!saved) {
          setModal(null);
          return;
        }
        target = saved;
      }
      if (!target) {
        setModal(null);
        setFormError('Save the event before you confirm it.');
        return;
      }
      const confirmed = await api.confirmEvent(target.id);
      setModal(null);
      await onChanged(
        `"${confirmed.event_name}" is confirmed. ${fmtAed(confirmed.locked_total_cost_aed ?? 0)} is locked and the stock is reserved.`,
      );
    } catch (error: unknown) {
      setModalError(errorMessage(error));
    } finally {
      setModalBusy(false);
    }
  }

  async function handleRelease() {
    if (!selectedEvent) return;
    setModalBusy(true);
    setModalError(null);
    try {
      const released = await api.releaseEvent(selectedEvent.id);
      setModal(null);
      await onChanged(`Reservation released for "${released.event_name}". The event is a draft again.`);
    } catch (error: unknown) {
      setModalError(errorMessage(error));
    } finally {
      setModalBusy(false);
    }
  }

  async function handleIssue() {
    if (!selectedEvent) return;
    setModalBusy(true);
    setModalError(null);
    try {
      const issued = await api.issueEvent(selectedEvent.id);
      setModal(null);
      await onChanged(`"${issued.event_name}" is issued to the kitchen. Stock and reserved quantities are deducted.`);
    } catch (error: unknown) {
      setModalError(errorMessage(error));
    } finally {
      setModalBusy(false);
    }
  }

  async function handleComplete() {
    if (!selectedEvent) return;
    setModalBusy(true);
    setModalError(null);
    try {
      const completed = await api.completeEvent(selectedEvent.id);
      setModal(null);
      await onChanged(`"${completed.event_name}" is marked as completed.`);
    } catch (error: unknown) {
      setModalError(errorMessage(error));
    } finally {
      setModalBusy(false);
    }
  }

  async function handleDelete() {
    if (!selectedEvent) return;
    setModalBusy(true);
    setModalError(null);
    try {
      await api.deleteEvent(selectedEvent.id);
      setModal(null);
      setSelectedId(null);
      setCreatingNew(false);
      setDirty(false);
      await onChanged(`Draft "${selectedEvent.event_name}" deleted.`);
    } catch (error: unknown) {
      setModalError(errorMessage(error));
    } finally {
      setModalBusy(false);
    }
  }

  /* ================================================================ */
  /* Render                                                           */
  /* ================================================================ */

  const editorMode = isCreating || selectedEvent?.status === 'Draft';
  // Event-shaped view of the live draft form, used by exports before the draft is saved.
  const draftEvent: KitchenEvent | null = draft
    ? {
        id: editingId ?? 0,
        event_name: draft.event_name.trim() || 'Draft event',
        client_name: draft.client_name.trim(),
        event_date: draft.event_date,
        status: 'Draft',
        locked_total_cost_aed: null,
        locked_snapshot_json: null,
        created_at: selectedEvent?.created_at ?? new Date().toISOString(),
        dishes: draft.lines
          .filter((line) => line.dish_id > 0 && parseTrays(line.trays) > 0)
          .map((line) => ({ dish_id: line.dish_id, tray_count: parseTrays(line.trays) })),
      }
    : null;
  const draftHasContent = Boolean(draftEvent && draftEvent.dishes.length > 0);
  const loadingCard = (
    <div className="card grid min-h-[220px] place-items-center px-6 py-10 text-sm text-ink-soft">
      <span className="inline-flex items-center gap-2">
        <LoaderCircle className="h-4 w-4 animate-spin" />
        Loading event…
      </span>
    </div>
  );


  const activePlan: EventPlan | null = editorMode ? draftPlan : snapshotPlan;
  const planDishes = activePlan?.dishes ?? [];
  const planTrays = planDishes.reduce((sum, d) => sum + d.tray_count, 0);
  const targetPct =
    planTrays > 0 ? planDishes.reduce((sum, d) => sum + d.tray_count * d.target_food_cost_pct, 0) / planTrays : null;
  const foodCostPct = activePlan?.totals.food_cost_pct ?? null;
  const overCeiling = foodCostPct !== null && targetPct !== null && foodCostPct > targetPct;
  const shortagePacks = activePlan ? activePlan.shortageRows.reduce((sum, row) => sum + row.order_packs, 0) : 0;
  const shortageCost = activePlan ? activePlan.shortageRows.reduce((sum, row) => sum + row.order_cost_aed, 0) : 0;
  const summaryItems: SummaryItem[] = activePlan
    ? [
        {
          label: 'Cost / Tray',
          value: `${fmtMoney(activePlan.totals.total_trays > 0 ? activePlan.totals.cost_aed / activePlan.totals.total_trays : 0)} AED`,
          sub: `${fmtInt(activePlan.totals.total_trays)} trays`,
        },
        {
          label: 'Batch Total',
          value: `${fmtMoney(activePlan.totals.cost_aed)} AED`,
          sub: activePlan.mode === 'draft' ? 'Live draft cost' : 'Locked cost',
        },
        {
          label: 'Food Cost % vs Target',
          value: foodCostPct !== null ? fmtPct(foodCostPct) : '—',
          sub: targetPct !== null ? `Target ${fmtPct(targetPct)}` : undefined,
          tone: overCeiling ? 'danger' : 'good',
        },
        {
          label: 'Items to Order',
          value: String(activePlan.shortageRows.length),
          sub: `${fmtInt(shortagePacks)} ${shortagePacks === 1 ? 'pack' : 'packs'}`,
          tone: activePlan.shortageRows.length > 0 ? 'warn' : 'good',
        },
        {
          label: 'Est. PO Cost (AED)',
          value: fmtMoney(shortageCost),
          sub: 'Uncovered shortages',
          tone: shortageCost > 0 ? 'warn' : 'default',
        },
      ]
    : [];

  function exportSheet() {
    if (editorMode) {
      if (!draftEvent || !draftPlan || !draftHasContent) return;
      const doc =
        editingId !== null && selectedEvent && !dirty
          ? buildEventExportDoc(data, selectedEvent, 'requisition')
          : buildRequisitionDoc(draftEvent, draftPlan);
      exportDoc(doc, 'pdf');
      return;
    }
    if (selectedEvent) exportDoc(buildEventExportDoc(data, selectedEvent, 'requisition'), 'pdf');
  }

  const canSheetExport = editorMode
    ? draftHasContent
    : Boolean(selectedEvent && snapshotPlan && !snapshotPlan.snapshotMissing && snapshotPlan.dishes.length > 0);

  return (
    <div className="space-y-4 pb-16 sm:space-y-5 md:pb-0">
      {activePlan && <SummaryStrip items={summaryItems} label="Event cost and shortage summary" />}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
      {/* Events list */}
      <aside data-tour="events-list">
        <section className="card overflow-hidden">
          <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3.5">
            <div className="min-w-0">
              <p className="eyebrow">Catering Orders</p>
              <h2 className="mt-0.5 flex items-center gap-1.5 text-base font-semibold text-ink">
                <CalendarRange className="h-4 w-4 text-saffron" />
                Events
                <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink-soft">
                  {events.length}
                </span>
              </h2>
            </div>
            {canDraft && (
              <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={() => requestSelect('new')}>
                <Plus className="h-3.5 w-3.5" />
                New event
              </button>
            )}
          </div>
          <div className="scroll-slim max-h-[620px] space-y-2 overflow-y-auto p-3">
            {events.length === 0 && (
              <div className="rounded-xl border border-dashed border-line-strong bg-paper/50 px-3.5 py-8 text-center">
                <p className="text-sm font-semibold text-ink">No events yet</p>
                <p className="mt-1 text-xs text-ink-soft">Create an event to plan a multi-dish catering order.</p>
              </div>
            )}
            {events.map((event) => {
              const active = !isCreating && selectedEvent?.id === event.id;
              const trays = event.dishes.reduce((sum, line) => sum + line.tray_count, 0);
              return (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => requestSelect(event.id)}
                  aria-current={active ? 'true' : undefined}
                  aria-label={`Open event ${event.event_name}`}
                  className={`w-full rounded-xl border px-3.5 py-3 text-left transition ${
                    active
                      ? 'border-[#1e293b] bg-[#1e293b] text-white'
                      : 'border-line bg-white hover:border-line-strong hover:bg-paper/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className={`min-w-0 text-[13.5px] leading-snug font-semibold ${active ? 'text-white' : 'text-ink'}`}>
                      {event.event_name}
                    </p>
                    <span className="shrink-0">
                      <EventStatusBadge status={event.status} size="sm" />
                    </span>
                  </div>
                  <p className={`mt-1 truncate text-xs ${active ? 'text-white/65' : 'text-ink-soft'}`}>{event.client_name}</p>
                  <div
                    className={`mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] ${
                      active ? 'text-white/60' : 'text-ink-faint'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="h-3 w-3" />
                      {fmtDate(event.event_date)}
                    </span>
                    <span className={`font-semibold ${active ? 'text-saffron' : 'text-saffron-dark'}`}>
                      {countdown(event.event_date)}
                    </span>
                    <span>
                      {event.dishes.length} {event.dishes.length === 1 ? 'dish' : 'dishes'} · {fmtInt(trays)} trays
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          <p className="border-t border-line bg-paper/40 px-4 py-2.5 text-[11px] leading-relaxed text-ink-faint">
            Workflow: Draft → Confirmed (stock reserved, costs locked) → Issued to Kitchen (stock deducted) → Completed.
          </p>
        </section>
      </aside>

      {/* Main panel */}
      <div className="min-w-0 space-y-5">
        {role !== 'admin' && (
          <div className="flex items-start gap-2 rounded-xl border border-harbor-line bg-harbor-soft px-4 py-2.5 text-[12.5px] text-harbor">
            <span className="font-semibold">{actorFor(role).role}:</span>
            <span>
              {canDraft
                ? 'You can create and edit draft event menus, scale trays and export requisitions. Confirm, release, kitchen issue and completion need an Admin / Cost Controller.'
                : 'You can view events, confirm kitchen issues, complete events and export requisition and purchase sheets. Draft menu edits need a Chef / Kitchen Manager or Admin.'}
            </span>
          </div>
        )}
        {/* ---------- Draft editor ---------- */}
        {editorMode &&
          (draft && draftPlan ? (
            <>
              <section className="card overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
                  <div className="min-w-0">
                    <p className="eyebrow">Event / Menu Planner</p>
                    <h2 className="mt-0.5 text-xl leading-tight font-semibold text-ink">
                      {editingId === null ? 'New event' : draft.event_name.trim() || 'Draft event'}
                    </h2>
                    <p className="mt-0.5 text-xs text-ink-soft">
                      Combine dishes and trays into one catering order. Prices and stock are live until you confirm.
                    </p>
                  </div>
                  <div className="flex flex-col items-start gap-2 sm:items-end">
                    <EventStatusBadge status="Draft" />
                    {draftEvent && draftPlan && (
                      <div className="flex flex-col items-start gap-2 sm:items-end">
                        <ExportButtons
                          label="kitchen store requisition"
                          disabled={!draftHasContent}
                          build={() =>
                            draftHasContent && editingId !== null && selectedEvent && !dirty
                              ? buildEventExportDoc(data, selectedEvent, 'requisition')
                              : buildRequisitionDoc(draftEvent, draftPlan)
                          }
                        />
                        {canExportPurchase && (
                          <ExportButtons
                            label="supplier purchase request"
                            disabled={!draftHasContent}
                            build={() =>
                              draftHasContent && editingId !== null && selectedEvent && !dirty
                                ? buildEventExportDoc(data, selectedEvent, 'purchase')
                                : buildPurchaseRequestDoc(draftEvent, draftPlan)
                            }
                          />
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <fieldset disabled={!canDraft} className="m-0 min-w-0 space-y-5 border-0 p-0 px-5 py-5">
                  {/* Event details */}
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    <label className="block" htmlFor="ev-name">
                      <span className="field-label">Event name</span>
                      <input
                        id="ev-name"
                        type="text"
                        className={`field-input ${validation.event_name ? 'field-input-error' : ''}`}
                        placeholder="e.g. Al Noor Wedding Reception"
                        maxLength={120}
                        autoComplete="off"
                        value={draft.event_name}
                        onChange={(event) => updateDraft({ event_name: event.target.value })}
                      />
                      {validation.event_name && <p className="field-error">{validation.event_name}</p>}
                    </label>
                    <label className="block" htmlFor="ev-client">
                      <span className="field-label">Client name</span>
                      <input
                        id="ev-client"
                        type="text"
                        className={`field-input ${validation.client_name ? 'field-input-error' : ''}`}
                        placeholder="e.g. Al Noor Events & Catering"
                        maxLength={120}
                        autoComplete="off"
                        value={draft.client_name}
                        onChange={(event) => updateDraft({ client_name: event.target.value })}
                      />
                      {validation.client_name && <p className="field-error">{validation.client_name}</p>}
                    </label>
                    <label className="block" htmlFor="ev-date">
                      <span className="field-label">Event date</span>
                      <input
                        id="ev-date"
                        type="date"
                        className={`field-input ${validation.event_date ? 'field-input-error' : ''}`}
                        value={draft.event_date}
                        onChange={(event) => updateDraft({ event_date: event.target.value })}
                      />
                      {validation.event_date ? (
                        <p className="field-error">{validation.event_date}</p>
                      ) : (
                        draft.event_date && <p className="field-hint">Event is {countdown(draft.event_date)}.</p>
                      )}
                    </label>
                  </div>

                  {/* Menu lines */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                        <ListChecks className="h-4 w-4 text-ink-faint" />
                        Menu lines
                        <span className="rounded-md bg-paper px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink-soft">
                          {draft.lines.length}
                        </span>
                      </h3>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={addLine} disabled={!canAddDish}>
                        <Plus className="h-3.5 w-3.5" />
                        Add dish
                      </button>
                    </div>

                    {draft.lines.length === 0 ? (
                      <div className="mt-3 rounded-xl border border-dashed border-line-strong bg-paper/50 px-4 py-8 text-center">
                        <p className="text-sm font-semibold text-ink">No dishes yet</p>
                        <p className="mt-1 text-xs text-ink-soft">
                          Add a dish and set the number of trays. The picking list builds itself from the recipes.
                        </p>
                        <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={addLine} disabled={!canAddDish}>
                          <Plus className="h-3.5 w-3.5" />
                          Add dish
                        </button>
                      </div>
                    ) : (
                      <div className="scroll-slim mt-3 overflow-x-auto rounded-xl border border-line">
                        <table className="w-full min-w-[780px] border-collapse text-left">
                          <caption className="sr-only">Dishes and tray counts for this event</caption>
                          <thead>
                            <tr className="border-b border-line bg-[#eef2f6]">
                              <th className="th">Dish</th>
                              <th className="th-num">Trays</th>
                              <th className="th-num">Cost / Tray</th>
                              <th className="th-num">Line Cost</th>
                              <th className="th-num">Food Cost %</th>
                              <th className="th-num">
                                <span className="sr-only">Remove line</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {draft.lines.map((line, index) => {
                              const planLine = draftPlan.dishes[index] ?? null;
                              const lineError = validation.lines[line.key];
                              const dish = data.dishes.find((d) => d.id === line.dish_id) ?? null;
                              const over =
                                planLine &&
                                planLine.food_cost_pct !== null &&
                                planLine.food_cost_pct > planLine.target_food_cost_pct + 1e-9;
                              return (
                                <tr key={line.key} className="border-b border-line last:border-b-0 align-top">
                                  <td className="td min-w-[240px]">
                                    <select
                                      className={`field-input ${lineError ? 'field-input-error' : ''}`}
                                      value={line.dish_id || ''}
                                      aria-label={`Dish for line ${index + 1}`}
                                      onChange={(event) => updateLine(line.key, { dish_id: Number(event.target.value) || 0 })}
                                    >
                                      <option value="">Choose a dish…</option>
                                      {data.dishes.map((option) => {
                                        const usedElsewhere = draft.lines.some(
                                          (other) => other.key !== line.key && other.dish_id === option.id,
                                        );
                                        return (
                                          <option key={option.id} value={option.id} disabled={usedElsewhere}>
                                            {option.code} — {option.name}
                                            {usedElsewhere ? ' (already in event)' : ''}
                                          </option>
                                        );
                                      })}
                                    </select>
                                    {dish && (
                                      <p className="mt-1 text-[11px] text-ink-faint">
                                        {dish.category} · sells at {fmtAed(dish.selling_price_per_tray_aed)} / tray
                                      </p>
                                    )}
                                  </td>
                                  <td className="td-num">
                                    <input
                                      type="number"
                                      inputMode="numeric"
                                      min="1"
                                      step="1"
                                      className={`field-input w-[92px] text-right ${lineError ? 'field-input-error' : ''}`}
                                      placeholder="0"
                                      aria-label={`Trays for line ${index + 1}`}
                                      value={line.trays}
                                      onChange={(event) => updateLine(line.key, { trays: event.target.value })}
                                    />
                                  </td>
                                  <td className="td-num pt-5 text-ink-soft">
                                    {planLine && !planLine.missing ? fmtAed(planLine.cost_per_tray_aed) : '—'}
                                  </td>
                                  <td className="td-num pt-5 font-semibold text-ink">
                                    {planLine && !planLine.missing ? fmtAed(planLine.line_total_aed) : '—'}
                                  </td>
                                  <td className="td-num pt-5">
                                    {planLine && !planLine.missing ? (
                                      planLine.food_cost_pct === null ? (
                                        <span className="text-ink-faint">—</span>
                                      ) : (
                                        <span
                                          className={`inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ${
                                            over
                                              ? 'bg-tomato-soft text-tomato-dark ring-tomato-line'
                                              : 'bg-leaf-soft text-leaf-dark ring-leaf-line'
                                          }`}
                                        >
                                          {fmtPct(planLine.food_cost_pct)}
                                        </span>
                                      )
                                    ) : (
                                      <span className="text-ink-faint">—</span>
                                    )}
                                  </td>
                                  <td className="td-num pt-3.5">
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-icon text-ink-faint hover:bg-tomato-soft hover:text-tomato-dark"
                                      onClick={() => removeLine(line.key)}
                                      aria-label={`Remove dish line ${index + 1}${dish ? `: ${dish.name}` : ''}`}
                                      title="Remove this dish line"
                                    >
                                      <Trash className="h-4 w-4" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {Object.keys(validation.lines).length > 0 && (
                      <div className="mt-3 rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark" role="alert">
                        {Object.entries(validation.lines).map(([key, message]) => (
                          <p key={key} className="flex items-start gap-2">
                            <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>{message}</span>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Totals */}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <Readout label="Total Trays" value={fmtInt(draftPlan.totals.total_trays)} />
                    <Readout label="Ingredient Cost" value={fmtAed(draftPlan.totals.cost_aed)} hint="At today's live prices" />
                    <Readout label="Expected Revenue" value={fmtAed(draftPlan.totals.selling_aed)} />
                    <Readout
                      label="Gross Margin"
                      value={fmtAed(draftPlan.totals.margin_aed)}
                      tone={draftPlan.totals.margin_aed < 0 ? 'danger' : 'good'}
                    />
                    <Readout label="Food Cost %" value={fmtPct(draftPlan.totals.food_cost_pct)} />
                  </div>

                  {(formError || validation.general || validation.event_name || validation.client_name || validation.event_date) && (
                    <ErrorAlert
                      message={
                        formError ??
                        validation.general ??
                        validation.event_name ??
                        validation.client_name ??
                        validation.event_date ??
                        ''
                      }
                    />
                  )}
                </fieldset>

                {/* Footer actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-paper/50 px-5 py-4">
                  {canDraft ? (
                    <>
                      <div>
                        {editingId !== null ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm text-tomato-dark hover:bg-tomato-soft"
                            onClick={() => openModal({ kind: 'delete' })}
                            disabled={saving || modalBusy}
                          >
                            <Trash className="h-3.5 w-3.5" />
                            Delete draft
                          </button>
                        ) : (
                          <span className="text-xs text-ink-faint">
                            {dirty ? 'Unsaved event' : 'Not saved yet'}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" className="btn btn-ghost" onClick={discardDraft} disabled={!dirty || saving}>
                          <RotateCcw className="h-4 w-4" />
                          Discard
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => void persistDraft()}
                          disabled={saving || !dirty}
                        >
                          {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                          {saving ? 'Saving…' : 'Save draft'}
                        </button>
                        {canConfirm && (
                          <InfoTooltip text="Locks the cost snapshot for this event and reserves every ingredient. The server re-checks free available stock at this moment, so two events cannot double-book the same stock.">
                            <button
                              type="button"
                              className="btn btn-accent"
                              onClick={openConfirm}
                              disabled={saving || draft.lines.length === 0}
                              data-tour="confirm-reserve"
                            >
                              <LockKeyhole className="h-4 w-4" />
                              Confirm &amp; Reserve Stock
                            </button>
                          </InfoTooltip>
                        )}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs font-medium text-ink-soft">
                      Read-only draft. A Chef / Kitchen Manager or Admin can edit these event lines.
                    </p>
                  )}
                </div>
              </section>

              <PickingTableCard plan={draftPlan} mode="draft" />
            </>
          ) : (
            loadingCard
          ))}

        {/* ---------- Confirmed / Issued / Completed ---------- */}
        {!editorMode &&
          (selectedEvent && snapshotPlan ? (
            <>
              <section className="card overflow-hidden">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
                  <div className="min-w-0">
                    <p className="eyebrow">Event / Menu Planner</p>
                    <h2 className="mt-0.5 text-xl leading-tight font-semibold text-ink">{selectedEvent.event_name}</h2>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
                      <span className="font-semibold text-ink-soft">{selectedEvent.client_name}</span>
                      <span className="text-line-strong">·</span>
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {fmtDate(selectedEvent.event_date)} ({countdown(selectedEvent.event_date)})
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-col items-start gap-2 sm:items-end">
                    <EventStatusBadge status={selectedEvent.status} />
                    <ExportButtons
                      label="kitchen store requisition"
                      disabled={snapshotPlan.snapshotMissing || snapshotPlan.dishes.length === 0}
                      build={() => buildEventExportDoc(data, selectedEvent, 'requisition')}
                    />
                    {canExportPurchase && (
                      <ExportButtons
                        label="supplier purchase request"
                        disabled={snapshotPlan.snapshotMissing || snapshotPlan.dishes.length === 0}
                        build={() => buildEventExportDoc(data, selectedEvent, 'purchase')}
                      />
                    )}
                  </div>
                </div>

                <div className="space-y-4 px-5 py-5">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <Readout label="Total Trays" value={fmtInt(snapshotPlan.totals.total_trays)} />
                    <Readout
                      label="Ingredient Cost (Locked)"
                      value={fmtAed(snapshotPlan.totals.cost_aed)}
                      hint={snapshotPlan.lockedAt ? `Locked ${fmtDateTime(snapshotPlan.lockedAt)}` : undefined}
                    />
                    <Readout label="Expected Revenue" value={fmtAed(snapshotPlan.totals.selling_aed)} />
                    <Readout
                      label="Gross Margin"
                      value={fmtAed(snapshotPlan.totals.margin_aed)}
                      tone={snapshotPlan.totals.margin_aed < 0 ? 'danger' : 'good'}
                    />
                    <Readout label="Food Cost %" value={fmtPct(snapshotPlan.totals.food_cost_pct)} />
                  </div>

                  {snapshotPlan.snapshotMissing ? (
                    <ErrorAlert message="This event has no valid locked snapshot. The costs and quantities cannot be shown. Release the reservation and confirm the event again." />
                  ) : (
                    <p className="flex items-start gap-2 rounded-xl bg-harbor-soft px-3.5 py-2.5 text-xs font-medium text-harbor ring-1 ring-harbor-line">
                      <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        Costs, prices and quantities for this event are locked in its cost snapshot
                        {snapshotPlan.lockedAt ? ` taken on ${fmtDateTime(snapshotPlan.lockedAt)}` : ''}. Later supplier price changes do not
                        alter this event&apos;s historical cost or margin.
                      </span>
                    </p>
                  )}

                  {selectedEvent.status === 'Confirmed' && snapshotPlan.liveTotals && (
                    <LiveVsLocked lockedCost={snapshotPlan.totals.cost_aed} liveCost={snapshotPlan.liveTotals.cost_aed} />
                  )}

                  <p className="text-[11px] text-ink-faint">
                    Order created {fmtDateTime(selectedEvent.created_at)}.
                    {selectedEvent.status === 'Issued_to_Kitchen' &&
                      ' Stock was deducted from Stock On Hand and Reserved Stock when the event was issued.'}
                    {selectedEvent.status === 'Completed' && ' This event is complete and read-only.'}
                  </p>
                </div>

                {((selectedEvent.status === 'Confirmed' && (canRelease || canIssue)) ||
                  (selectedEvent.status === 'Issued_to_Kitchen' && canComplete)) && (
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-paper/50 px-5 py-4">
                    {selectedEvent.status === 'Confirmed' && (
                      <>
                        {canRelease && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => openModal({ kind: 'release' })}
                            disabled={modalBusy}
                          >
                            <Undo2 className="h-4 w-4" />
                            Release reservation
                          </button>
                        )}
                        {canIssue && (
                          <InfoTooltip text="Deducts the reserved ingredients from Stock On Hand, releases the reservation and logs the issue. Blocked if stock on hand or free stock is too low.">
                            <button
                              type="button"
                              className="btn btn-accent"
                              onClick={() => openModal({ kind: 'issue' })}
                              disabled={modalBusy}
                              data-tour="confirm-issue"
                            >
                              <ChefHat className="h-4 w-4" />
                              Confirm Kitchen Issue
                            </button>
                          </InfoTooltip>
                        )}
                      </>
                    )}
                    {selectedEvent.status === 'Issued_to_Kitchen' && canComplete && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => openModal({ kind: 'complete' })}
                        disabled={modalBusy}
                      >
                        <BadgeCheck className="h-4 w-4" />
                        Mark as Completed
                      </button>
                    )}
                  </div>
                )}
              </section>

              <EventDishesTable dishes={snapshotPlan.dishes} />

              {!snapshotPlan.snapshotMissing && snapshotPlan.mode === 'active' && (
                <PickingTableCard plan={snapshotPlan} mode="active" />
              )}
              {!snapshotPlan.snapshotMissing && snapshotPlan.mode === 'issued' && (
                <IssuedMaterialsTable rows={snapshotPlan.rows} />
              )}

              <LedgerTable rows={eventTransactions(data.transactions, selectedEvent.id)} />
            </>
          ) : (
            loadingCard
          ))}
      </div>

      {/* Mobile sticky action bar (sits above the bottom tab bar) */}
      {activePlan && (
        <div
          className="fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom))] z-30 flex flex-wrap items-center gap-2 border-t border-line bg-white px-3 py-2 shadow-[0_-2px_8px_rgba(15,23,42,0.10)] md:hidden"
          role="region"
          aria-label="Event actions"
        >
          <button
            type="button"
            className="btn btn-secondary min-h-[44px] flex-1"
            onClick={exportSheet}
            disabled={!canSheetExport}
          >
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            Export Sheet
          </button>
          {editorMode && canConfirm && (
            <button
              type="button"
              className="btn btn-accent min-h-[44px] flex-1"
              onClick={openConfirm}
              disabled={saving || !draft || draft.lines.length === 0}
            >
              <LockKeyhole className="h-4 w-4" aria-hidden="true" />
              Confirm &amp; Reserve
            </button>
          )}
          {!editorMode && selectedEvent?.status === 'Confirmed' && canIssue && (
            <button
              type="button"
              className="btn btn-accent min-h-[44px] flex-1"
              onClick={() => openModal({ kind: 'issue' })}
              disabled={modalBusy}
            >
              <ChefHat className="h-4 w-4" aria-hidden="true" />
              Confirm Issue
            </button>
          )}
          {!editorMode && selectedEvent?.status === 'Confirmed' && !canIssue && canRelease && (
            <button
              type="button"
              className="btn btn-secondary min-h-[44px] flex-1"
              onClick={() => openModal({ kind: 'release' })}
              disabled={modalBusy}
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Release
            </button>
          )}
          {!editorMode && selectedEvent?.status === 'Issued_to_Kitchen' && canComplete && (
            <button
              type="button"
              className="btn btn-accent min-h-[44px] flex-1"
              onClick={() => openModal({ kind: 'complete' })}
              disabled={modalBusy}
            >
              <BadgeCheck className="h-4 w-4" aria-hidden="true" />
              Complete
            </button>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* Modals                                                       */}
      {/* ============================================================ */}

      {modal?.kind === 'confirm' && draft && draftPlan && (
        <Drawer
          title="Confirm & Reserve Stock?"
          subtitle={`${draft.event_name.trim()} · ${draft.client_name.trim()} · ${fmtDate(draft.event_date)}`}
          onClose={closeModal}
          widthClass="sm:max-w-[620px]"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={modalBusy || saving}>
                Cancel
              </button>
              <InfoTooltip text="Re-checks free available stock, locks the cost snapshot, adds the gross need to Reserved Stock and logs Reserve transactions. Blocked if free stock is too low.">
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => void handleConfirmReserve()}
                  disabled={modalBusy || saving}
                  data-tour="confirm-reserve"
                >
                  {modalBusy || saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <LockKeyhole className="h-4 w-4" />}
                  {modalBusy || saving ? 'Confirming…' : 'Confirm & Reserve Stock'}
                </button>
              </InfoTooltip>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <Readout label="Total Trays" value={fmtInt(draftPlan.totals.total_trays)} />
            <Readout label="Ingredient Cost" value={fmtAed(draftPlan.totals.cost_aed)} hint="Locked on confirm" />
            <Readout label="Expected Revenue" value={fmtAed(draftPlan.totals.selling_aed)} />
            <Readout label="Gross Margin" value={fmtAed(draftPlan.totals.margin_aed)} />
            <Readout label="Food Cost %" value={fmtPct(draftPlan.totals.food_cost_pct)} />
            <Readout label="Ingredients" value={fmtInt(draftPlan.rows.length)} hint={`${draft.lines.length} ${draft.lines.length === 1 ? 'dish' : 'dishes'}`} />
          </div>

          <p className="mt-4 text-sm leading-relaxed text-ink-soft">
            Confirming adds the gross requirement of every ingredient to{' '}
            <span className="font-semibold text-ink">Reserved Stock</span>, logs <span className="font-semibold text-ink">Reserve</span>{' '}
            transactions in the stock ledger and saves a{' '}
            <span className="font-semibold text-ink">locked cost snapshot ({fmtAed(draftPlan.totals.cost_aed)})</span>. Later supplier
            price changes will not change this event&apos;s cost or margin.
          </p>

          {draftPlan.shortageRows.length > 0 ? (
            <div className="mt-4 rounded-xl border border-saffron-line bg-saffron-soft px-3.5 py-3 text-xs font-medium text-saffron-dark">
              <p className="flex items-start gap-2 text-[13px] font-semibold">
                <TriangleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Stock warning: {draftPlan.shortageRows.length}{' '}
                  {draftPlan.shortageRows.length === 1 ? 'ingredient is' : 'ingredients are'} short today. A supplier order of about{' '}
                  {fmtAed(draftPlan.shortageRows.reduce((sum, r) => sum + r.order_cost_aed, 0))} is needed.
                </span>
              </p>
              <ul className="mt-2 space-y-1">
                {draftPlan.shortageRows.slice(0, 5).map((row) => (
                  <li key={row.raw_material_id} className="flex flex-wrap items-center gap-x-1.5">
                    <span className="code-chip">{row.item_code}</span>
                    <span className="font-semibold">{row.name}</span>
                    <span>
                      — short {fmtQtyUom(row.exact_shortage, row.base_uom)} · order {fmtInt(row.order_packs)}{' '}
                      {row.order_packs === 1 ? 'pack' : 'packs'} × {fmtQtyUom(row.purchase_pack_size, row.base_uom)}
                    </span>
                  </li>
                ))}
              </ul>
              {draftPlan.shortageRows.length > 5 && (
                <p className="mt-1.5 text-[11px]">Plus {draftPlan.shortageRows.length - 5} more short items in the picking list.</p>
              )}
              <p className="mt-2 leading-relaxed">
                You can still confirm. The event reserves the full gross requirement. Free stock then shows a shortage, and the kitchen issue
                stays blocked until the deliveries arrive.
              </p>
            </div>
          ) : (
            <p className="mt-4 flex items-start gap-2 rounded-xl border border-leaf-line bg-leaf-soft px-3.5 py-3 text-xs font-medium text-leaf-dark">
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Free stock covers every ingredient for this event.</span>
            </p>
          )}

          {modalError && (
            <div className="mt-4">
              <ErrorAlert message={modalError} />
            </div>
          )}
        </Drawer>
      )}

      {modal?.kind === 'release' && selectedEvent && (
        <Drawer
          title="Release reservation?"
          subtitle={`${selectedEvent.event_name} · ${fmtDate(selectedEvent.event_date)}`}
          onClose={closeModal}
          widthClass="sm:max-w-[540px]"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={modalBusy}>
                Keep reservation
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void handleRelease()} disabled={modalBusy}>
                {modalBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                {modalBusy ? 'Releasing…' : 'Release reservation'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-ink-soft">
            Releasing this reservation subtracts the event&apos;s locked quantities from{' '}
            <span className="font-semibold text-ink">Reserved Stock</span>, logs{' '}
            <span className="font-semibold text-ink">Release_Reserve</span> transactions in the stock ledger and returns the event to{' '}
            <span className="font-semibold text-ink">Draft</span>.
          </p>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-soft">
            The locked cost snapshot is deleted. The next confirm locks today&apos;s prices.
          </p>
          {modalError && (
            <div className="mt-4">
              <ErrorAlert message={modalError} />
            </div>
          )}
        </Drawer>
      )}

      {modal?.kind === 'issue' && selectedEvent && snapshotPlan && (() => {
        const blockers = snapshotPlan.requiredRows;
        const blocked = blockers.length > 0 || snapshotPlan.snapshotMissing;
        return (
          <Drawer
            title={blocked ? 'Kitchen issue blocked' : 'Confirm kitchen issue?'}
            subtitle={`${selectedEvent.event_name} · ${fmtDate(selectedEvent.event_date)}`}
            onClose={closeModal}
            widthClass={blocked ? 'sm:max-w-[620px]' : 'sm:max-w-[540px]'}
            footer={
              <>
                <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={modalBusy}>
                  Cancel
                </button>
                {blocked ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setModal(null);
                      onNavigate('materials');
                    }}
                  >
                    <PackagePlus className="h-4 w-4" />
                    Open Stock &amp; Materials
                  </button>
                ) : (
                  <InfoTooltip text="Deducts the reserved quantities from Stock On Hand and releases the reservation. Blocked if the issue exceeds stock on hand or free stock is too low.">
                    <button
                      type="button"
                      className="btn btn-accent"
                      onClick={() => void handleIssue()}
                      disabled={modalBusy}
                      data-tour="confirm-issue"
                    >
                      {modalBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ChefHat className="h-4 w-4" />}
                      {modalBusy ? 'Issuing…' : 'Confirm Kitchen Issue'}
                    </button>
                  </InfoTooltip>
                )}
              </>
            }
          >
            <p className="text-sm leading-relaxed text-ink-soft">
              This deducts the locked gross quantities from both{' '}
              <span className="font-semibold text-ink">Stock On Hand</span> and{' '}
              <span className="font-semibold text-ink">Reserved Stock</span> for {snapshotPlan.rows.length} ingredients, logs{' '}
              <span className="font-semibold text-ink">Kitchen_Issue</span> transactions and marks the event{' '}
              <span className="font-semibold text-ink">Issued to Kitchen</span>.
            </p>

            {snapshotPlan.snapshotMissing ? (
              <div className="mt-4">
                <ErrorAlert message="This event has no valid locked snapshot. Release the reservation and confirm the event again." />
              </div>
            ) : blocked ? (
              <>
                <div
                  className="mt-4 flex items-start gap-2 rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark"
                  role="alert"
                >
                  <TriangleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Free stock is below the reserved requirement for {blockers.length}{' '}
                    {blockers.length === 1 ? 'item' : 'items'}. Receive the missing deliveries first, then issue the event.
                  </span>
                </div>
                <ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line">
                  {blockers.map((row) => (
                    <li key={row.raw_material_id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 py-2.5 text-xs">
                      <span className="min-w-0">
                        <span className="code-chip">{row.item_code}</span>{' '}
                        <span className="font-semibold text-ink">{row.name}</span>
                      </span>
                      <span className="tabular-nums whitespace-nowrap text-ink-soft">
                        need <b className="text-ink">{fmtQtyUom(row.gross_qty, row.base_uom)}</b> · free{' '}
                        <b className="text-tomato-dark">{fmtQtyUom(row.free_available, row.base_uom)}</b> · short{' '}
                        <b className="text-tomato-dark">{fmtQtyUom(Math.max(0, row.gross_qty - row.free_available), row.base_uom)}</b>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs leading-relaxed text-ink-soft">
                  Use <span className="font-semibold text-ink">Record Delivery (+ Stock)</span> on the Stock &amp; Materials page to book the
                  missing stock. The reservation of this event stays in place.
                </p>
              </>
            ) : (
              <p className="mt-4 rounded-xl bg-paper px-3.5 py-3 text-xs text-ink-soft ring-1 ring-line">
                Free stock covers every locked requirement, including the stock reserved for this event. After issue, the event shows its issued
                ingredients and full ledger history.
              </p>
            )}

            {modalError && (
              <div className="mt-4">
                <ErrorAlert message={modalError} />
              </div>
            )}
          </Drawer>
        );
      })()}

      {modal?.kind === 'complete' && selectedEvent && (
        <Drawer
          title="Mark event as completed?"
          subtitle={`${selectedEvent.event_name} · ${fmtDate(selectedEvent.event_date)}`}
          onClose={closeModal}
          widthClass="sm:max-w-[440px]"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={modalBusy}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void handleComplete()} disabled={modalBusy}>
                {modalBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BadgeCheck className="h-4 w-4" />}
                {modalBusy ? 'Completing…' : 'Mark as Completed'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-ink-soft">
            This closes <span className="font-semibold text-ink">{selectedEvent.event_name}</span>. Its locked cost snapshot, issued
            ingredients and stock ledger entries stay in the record.
          </p>
          {modalError && (
            <div className="mt-4">
              <ErrorAlert message={modalError} />
            </div>
          )}
        </Drawer>
      )}

      {modal?.kind === 'delete' && selectedEvent && (
        <Drawer
          title="Delete draft?"
          subtitle={`${selectedEvent.event_name} · ${fmtDate(selectedEvent.event_date)}`}
          onClose={closeModal}
          widthClass="sm:max-w-[440px]"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={modalBusy}>
                Keep draft
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void handleDelete()} disabled={modalBusy}>
                {modalBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash className="h-4 w-4" />}
                {modalBusy ? 'Deleting…' : 'Delete draft'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-ink-soft">
            This removes the draft <span className="font-semibold text-ink">{selectedEvent.event_name}</span> and its menu lines for good. Stock,
            reservations and the ledger are not touched — a draft holds no reservation.
          </p>
          {modalError && (
            <div className="mt-4">
              <ErrorAlert message={modalError} />
            </div>
          )}
        </Drawer>
      )}

      {modal?.kind === 'discard' && (
        <Drawer
          title="Discard unsaved changes?"
          onClose={closeModal}
          widthClass="sm:max-w-[440px]"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={closeModal}>
                Keep editing
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  const target = modal.target;
                  setModal(null);
                  applySelect(target);
                }}
              >
                Discard &amp; switch
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-ink-soft">
            You have unsaved changes to this draft. If you switch now, those edits are lost.
          </p>
        </Drawer>
      )}
      </div>
    </div>
  );
}
