import * as XLSX from 'xlsx';
import { costDish, buildSubRecipeCosts, type DishCosting } from './costing';
import { groupRowsByZone, planEventFromSnapshot, planEventLive, STATUS_LABELS, type EventPlan } from './eventPlan';
import { fmtAed, fmtDate, fmtDateTime, fmtInt, fmtPct, fmtQty, fmtSignedPct } from './format';
import type { AuditLogRow, BootstrapData, Dish, KitchenEvent, RawMaterial, RoleKey } from './types';
import { ROLE_LABELS } from './roles';

/* ------------------------------------------------------------------ */
/* Document model shared by .xlsx, .csv and print-ready PDF            */
/* ------------------------------------------------------------------ */

export type ExportCell = string | number | null;

export interface ExportColumn {
  label: string;
  align?: 'left' | 'right';
}

export interface ExportSection {
  heading?: string;
  columns: ExportColumn[];
  rows: ExportCell[][];
  totals?: ExportCell[];
  emptyText?: string;
}

export interface ExportDoc {
  /** File name without extension. */
  fileBase: string;
  title: string;
  subtitle?: string;
  meta?: [string, string][];
  kpis?: [string, string][];
  sections: ExportSection[];
  notes?: string[];
  signatures?: string[];
  landscape?: boolean;
}

function left(label: string): ExportColumn {
  return { label, align: 'left' };
}

function right(label: string): ExportColumn {
  return { label, align: 'right' };
}

function dateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function safeFilePart(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'report';
}

const BRAND = 'KitchenMRP · Intercat Hospitality';

/* ------------------------------------------------------------------ */
/* Excel (.xlsx)                                                       */
/* ------------------------------------------------------------------ */

function displayCell(value: ExportCell): string | number {
  if (value === null) return '';
  return value;
}

function sheetName(title: string): string {
  const cleaned = title.replace(/[\\/?*[\]:]/g, ' ').trim();
  return (cleaned || 'Report').slice(0, 31);
}

export function buildAoa(doc: ExportDoc): ExportCell[][] {
  const aoa: ExportCell[][] = [];
  aoa.push([doc.title]);
  if (doc.subtitle) aoa.push([doc.subtitle]);
  aoa.push([BRAND]);
  aoa.push([]);
  for (const [label, value] of doc.meta ?? []) aoa.push([label, value]);
  if (doc.meta && doc.meta.length > 0) aoa.push([]);
  for (const [label, value] of doc.kpis ?? []) aoa.push([label, value]);
  if (doc.kpis && doc.kpis.length > 0) aoa.push([]);
  for (const section of doc.sections) {
    if (section.heading) aoa.push([section.heading]);
    aoa.push(section.columns.map((c) => c.label));
    if (section.rows.length === 0) {
      aoa.push([section.emptyText ?? 'No rows.']);
    } else {
      for (const row of section.rows) aoa.push(row.map(displayCell));
    }
    if (section.totals) aoa.push(section.totals.map(displayCell));
    aoa.push([]);
  }
  for (const note of doc.notes ?? []) aoa.push([note]);
  if (doc.notes && doc.notes.length > 0) aoa.push([]);
  for (const line of doc.signatures ?? []) aoa.push([line]);
  return aoa;
}

export function downloadXlsx(doc: ExportDoc): void {
  const aoa = buildAoa(doc);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const widths: number[] = [];
  for (const row of aoa) {
    row.forEach((cell, colIndex) => {
      const text = cell === null || cell === undefined ? '' : String(cell);
      widths[colIndex] = Math.max(widths[colIndex] ?? 10, Math.min(52, text.length + 2));
    });
  }
  ws['!cols'] = widths.map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName(doc.title));
  XLSX.writeFile(wb, `${safeFilePart(doc.fileBase)}.xlsx`);
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

function csvCell(value: ExportCell): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'number' ? String(value) : value;
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildCsv(doc: ExportDoc): string {
  const lines: string[] = [];
  const pushRow = (cells: ExportCell[]) => lines.push(cells.map(csvCell).join(','));
  pushRow([doc.title]);
  if (doc.subtitle) pushRow([doc.subtitle]);
  pushRow([BRAND]);
  pushRow([]);
  for (const [label, value] of doc.meta ?? []) pushRow([label, value]);
  if (doc.meta && doc.meta.length > 0) pushRow([]);
  for (const [label, value] of doc.kpis ?? []) pushRow([label, value]);
  if (doc.kpis && doc.kpis.length > 0) pushRow([]);
  for (const section of doc.sections) {
    if (section.heading) pushRow([section.heading]);
    pushRow(section.columns.map((c) => c.label));
    if (section.rows.length === 0) pushRow([section.emptyText ?? 'No rows.']);
    else for (const row of section.rows) pushRow(row);
    if (section.totals) pushRow(section.totals);
    pushRow([]);
  }
  for (const note of doc.notes ?? []) pushRow([note]);
  if (doc.notes && doc.notes.length > 0) pushRow([]);
  for (const line of doc.signatures ?? []) pushRow([line]);
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function downloadCsv(doc: ExportDoc): void {
  const blob = new Blob([buildCsv(doc)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeFilePart(doc.fileBase)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ */
/* Print-ready PDF view (browser print / Save as PDF)                  */
/* ------------------------------------------------------------------ */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPrintHtml(doc: ExportDoc): string {
  const metaHtml = (doc.meta ?? [])
    .map(([label, value]) => `<div class="meta-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`)
    .join('');
  const kpiHtml = (doc.kpis ?? [])
    .map(([label, value]) => `<div class="kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`)
    .join('');

  const sectionHtml = doc.sections
    .map((section) => {
      const head = section.columns
        .map((c) => `<th class="${c.align === 'right' ? 'num' : ''}">${escapeHtml(c.label)}</th>`)
        .join('');
      const body =
        section.rows.length === 0
          ? `<tr><td colspan="${section.columns.length}" class="empty">${escapeHtml(section.emptyText ?? 'No rows.')}</td></tr>`
          : section.rows
              .map(
                (row) =>
                  `<tr>${row
                    .map((cell, index) => {
                      const col = section.columns[index];
                      return `<td class="${col?.align === 'right' ? 'num' : ''}">${escapeHtml(cell === null ? '—' : String(cell))}</td>`;
                    })
                    .join('')}</tr>`,
              )
              .join('');
      const totals = section.totals
        ? `<tr class="total">${section.totals
            .map((cell, index) => {
              const col = section.columns[index];
              return `<td class="${col?.align === 'right' ? 'num' : ''}">${escapeHtml(cell === null ? '' : String(cell))}</td>`;
            })
            .join('')}</tr>`
        : '';
      return `<section class="block">${section.heading ? `<h2>${escapeHtml(section.heading)}</h2>` : ''}<table><thead><tr>${head}</tr></thead><tbody>${body}${totals}</tbody></table></section>`;
    })
    .join('');

  const notesHtml = (doc.notes ?? []).map((note) => `<p class="note">${escapeHtml(note)}</p>`).join('');
  const signaturesHtml = (doc.signatures ?? []).length
    ? `<div class="signatures">${doc.signatures!.map((line) => `<div class="signature">${escapeHtml(line)}</div>`).join('')}</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(doc.title)}</title>
<style>
  @page { size: A4 ${doc.landscape ? 'landscape' : 'portrait'}; margin: 12mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #14211c; }
  body { font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; font-size: 9.5pt; line-height: 1.4; }
  .sheet { padding: 0; }
  .brandbar { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #14211c; padding-bottom: 6px; margin-bottom: 14px; }
  .brandbar .brand { font-size: 14pt; font-weight: 700; letter-spacing: -0.2px; }
  .brandbar .brand span { color: #b26b00; }
  .brandbar .tag { font-size: 7.5pt; letter-spacing: 1.4px; text-transform: uppercase; color: #5b6862; }
  h1 { font-size: 16pt; margin: 0 0 2px; letter-spacing: -0.3px; }
  .subtitle { color: #4a5751; font-size: 9.5pt; margin: 0 0 10px; }
  .meta { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 18px; padding: 8px 0 10px; border-top: 1px solid #d7dcd9; border-bottom: 1px solid #d7dcd9; margin-bottom: 10px; }
  .meta-item { display: flex; gap: 6px; align-items: baseline; font-size: 8.8pt; }
  .meta-item span { color: #5b6862; white-space: nowrap; }
  .meta-item strong { font-weight: 600; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 6px; margin-bottom: 14px; }
  .kpi { border: 1px solid #d7dcd9; border-radius: 5px; padding: 6px 8px; background: #f7f8f5; }
  .kpi span { display: block; font-size: 7.4pt; text-transform: uppercase; letter-spacing: 0.7px; color: #5b6862; }
  .kpi strong { display: block; font-size: 11.5pt; font-weight: 700; margin-top: 1px; }
  .block { margin-bottom: 14px; break-inside: auto; }
  h2 { font-size: 10.5pt; margin: 0 0 5px; padding-bottom: 3px; border-bottom: 1px solid #14211c; letter-spacing: 0.2px; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { text-align: left; font-size: 7.6pt; text-transform: uppercase; letter-spacing: 0.5px; color: #33403a; background: #eef0ec; border-bottom: 1px solid #aab3ae; padding: 4px 6px; }
  td { padding: 4px 6px; border-bottom: 1px solid #e1e5e2; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr.total td { font-weight: 700; border-top: 1.5px solid #14211c; border-bottom: none; background: #f7f8f5; }
  td.empty { color: #5b6862; font-style: italic; padding: 8px 6px; }
  .note { color: #4a5751; font-size: 8.3pt; margin: 3px 0; }
  .signatures { margin-top: 22px; display: grid; gap: 16px; }
  .signature { border-top: 1px solid #14211c; padding-top: 5px; font-size: 8.8pt; width: 100%; white-space: pre-wrap; break-inside: avoid; }
  footer { margin-top: 16px; padding-top: 6px; border-top: 1px solid #d7dcd9; display: flex; justify-content: space-between; font-size: 7.6pt; color: #5b6862; }
  @media print { body { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
</style>
</head>
<body>
<div class="sheet">
  <div class="brandbar"><div class="brand">Kitchen<span>MRP</span></div><div class="tag">Intercat Hospitality · Kitchen Ledger</div></div>
  <h1>${escapeHtml(doc.title)}</h1>
  ${doc.subtitle ? `<p class="subtitle">${escapeHtml(doc.subtitle)}</p>` : ''}
  ${metaHtml ? `<div class="meta">${metaHtml}</div>` : ''}
  ${kpiHtml ? `<div class="kpis">${kpiHtml}</div>` : ''}
  ${sectionHtml}
  ${notesHtml}
  ${signaturesHtml}
  <footer><span>${escapeHtml(BRAND)}</span><span>Generated ${escapeHtml(dateStamp())} · KitchenMRP</span></footer>
</div>
</body>
</html>`;
}

export function printDoc(doc: ExportDoc): void {
  const html = buildPrintHtml(doc);
  const existing = document.getElementById('kitchenmrp-print-frame');
  if (existing) existing.remove();
  const frame = document.createElement('iframe');
  frame.id = 'kitchenmrp-print-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
    window.setTimeout(() => frame.remove(), 60_000);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

export type ExportFormat = 'xlsx' | 'csv' | 'pdf';

export function exportDoc(doc: ExportDoc, format: ExportFormat): void {
  if (format === 'xlsx') downloadXlsx(doc);
  else if (format === 'csv') downloadCsv(doc);
  else printDoc(doc);
}

/* ------------------------------------------------------------------ */
/* 1. Dish Tray Costing Sheet                                          */
/* ------------------------------------------------------------------ */

const STOCK_STATUS_LABEL: Record<string, string> = {
  'in-stock': 'In stock',
  'below-par': 'Below par',
  'order-required': 'Order required',
};

export function buildDishCostingDoc(dish: Dish, costing: DishCosting): ExportDoc {
  const uomByMaterial = new Map<number, string>();
  for (const row of costing.rows) {
    if (row.kind === 'material') uomByMaterial.set(row.raw_material_id, row.baseUom);
  }
  const subName = new Map<number, string>();
  for (const row of costing.rows) {
    if (row.kind === 'subrecipe') subName.set(row.subRecipeId, `${row.itemCode} ${row.name}`);
  }

  const ingredientRows: ExportCell[][] = costing.rows.map((row) => {
    if (row.kind === 'material') {
      const type = row.parentSubRecipeId === null ? 'Direct' : `Sub: ${subName.get(row.parentSubRecipeId) ?? `#${row.parentSubRecipeId}`}`;
      return [
        type,
        row.itemCode,
        row.name,
        row.netQtyPerTray,
        row.inputUom,
        `${fmtQty(row.yieldPct, 1)}%`,
        Number(row.grossRequiredQty.toFixed(4)),
        row.unitPriceAed,
        Number(row.lineCostAed.toFixed(2)),
      ];
    }
    return [
      'Sub-recipe',
      row.itemCode,
      `${row.name} (finished ${row.outputUom})`,
      row.netQtyPerTray,
      row.inputUom,
      '—',
      Number(row.requiredQty.toFixed(4)),
      Number(row.unitCostAed.toFixed(2)),
      Number(row.lineCostAed.toFixed(2)),
    ];
  });

  const stockRows: ExportCell[][] = costing.stockChecks.map((check) => {
    const row = costing.rows.find((r) => r.kind === 'material' && r.raw_material_id === check.raw_material_id);
    const name = row ? row.name : `#${check.raw_material_id}`;
    const code = row ? row.itemCode : '';
    return [
      code,
      name,
      Number(check.grossRequiredQty.toFixed(4)),
      uomByMaterial.get(check.raw_material_id) ?? '',
      Number(check.freeAvailableStock.toFixed(3)),
      Number(check.minStockKeep.toFixed(3)),
      Number(check.exactNetShortage.toFixed(4)),
      check.recommendedOrderPacks,
      Number(check.orderCostAed.toFixed(2)),
      STOCK_STATUS_LABEL[check.status] ?? check.status,
    ];
  });

  const variancePts = costing.variancePts;
  const varianceText =
    variancePts === null ? '—' : `${fmtSignedPct(variancePts)} pts ${costing.overTarget ? '(over target)' : '(within target)'}`;

  return {
    fileBase: `kitchenmrp-dish-costing-${dish.code}-${dateStamp()}`,
    title: 'Dish Tray Costing Sheet',
    subtitle: `${dish.code} · ${dish.name}`,
    landscape: true,
    meta: [
      ['Dish code', dish.code],
      ['Dish name', dish.name],
      ['Category', dish.category],
      ['Trays', fmtInt(costing.trays)],
      ['Selling price / tray', fmtAed(dish.selling_price_per_tray_aed)],
      ['Target food cost', fmtPct(dish.target_food_cost_pct)],
    ],
    kpis: [
      ['Cost per tray', fmtAed(costing.costPerTrayAed)],
      ['Total batch cost', fmtAed(costing.totalBatchCostAed)],
      ['Food cost %', fmtPct(costing.foodCostPct)],
      ['Variance vs target', varianceText],
      [
        'Gross profit / tray',
        costing.grossProfitPerTrayAed === null ? '—' : fmtAed(costing.grossProfitPerTrayAed),
      ],
      ['Reorder value', fmtAed(costing.reorderValueAed)],
    ],
    sections: [
      {
        heading: 'Ingredient Cost Breakdown',
        columns: [
          left('Type'),
          left('Code'),
          left('Ingredient'),
          right('Net / tray'),
          left('Input UOM'),
          right('Yield %'),
          right('Gross qty (batch)'),
          right('Unit price (AED)'),
          right('Line cost (AED)'),
        ],
        rows: ingredientRows,
        totals: [null, null, 'Total batch cost', null, null, null, null, null, Number(costing.totalBatchCostAed.toFixed(2))],
        emptyText: 'This dish has no recipe lines.',
      },
      {
        heading: 'Stock & Reorder Check',
        columns: [
          left('Code'),
          left('Material'),
          right('Gross required'),
          left('UOM'),
          right('Free stock'),
          right('Min keep'),
          right('Exact shortage'),
          right('Order packs'),
          right('Order cost (AED)'),
          left('Status'),
        ],
        rows: stockRows,
        emptyText: 'No raw materials in this dish.',
      },
    ],
    notes: [
      'Formula: Gross Required Qty = Net Qty Per Tray × Trays × UOM factor ÷ (Edible Yield % ÷ 100). Line Cost = Gross Required Qty × Unit Price.',
      'Sub-recipe rows show the finished quantity needed (in output UOM) and the cost per 1 output UOM. Their raw ingredients are listed as "Sub: <name>".',
      'Exact shortage = gross requirement + minimum stock to keep − free stock (stock on hand − reserved stock). Order packs round up to the purchase pack size.',
    ],
    signatures: [
      `Prepared by (Cost Controller): ______________________________    Date: ${fmtDate(dateStamp())}`,
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 2. Kitchen Store Requisition Sheet                                  */
/* ------------------------------------------------------------------ */

export function buildRequisitionDoc(event: KitchenEvent, plan: EventPlan): ExportDoc {
  const groups = groupRowsByZone(plan.rows);
  const sections: ExportSection[] = groups.map((group) => ({
    heading: group.zone,
    columns: [
      left('Item Code'),
      left('Item'),
      right('Qty Required'),
      left('UOM'),
      left('Nearest Expiry (FEFO)'),
      left('Used In'),
      right('Picked Qty'),
      left('Check'),
    ],
    rows: group.rows.map((row) => [
      row.item_code,
      row.name,
      Number(row.gross_qty.toFixed(4)),
      row.base_uom,
      row.expiry_date ? fmtDate(row.expiry_date) : '—',
      row.used_in.join('; '),
      null,
      null,
    ]),
  }));
  if (sections.length === 0) {
    sections.push({
      heading: 'Pick List',
      columns: [left('Item Code'), left('Item'), right('Qty Required'), left('UOM'), left('Nearest Expiry (FEFO)'), left('Used In'), right('Picked Qty'), left('Check')],
      rows: [],
      emptyText: 'No stock lines for this event.',
    });
  }

  const modeNote =
    plan.mode === 'draft'
      ? 'Draft event: quantities come from live recipes and are not yet reserved.'
      : plan.mode === 'active'
        ? 'Confirmed event: quantities are locked in the confirmed snapshot.'
        : 'Issued event: quantities are locked from the confirmed snapshot.';

  return {
    fileBase: `kitchenmrp-requisition-${safeFilePart(event.event_name)}-${event.event_date}`,
    title: 'Kitchen Store Requisition Sheet',
    subtitle: `${event.event_name} · ${event.client_name}`,
    landscape: true,
    meta: [
      ['Event', event.event_name],
      ['Client', event.client_name],
      ['Event date', fmtDate(event.event_date)],
      ['Status', STATUS_LABELS[event.status]],
      ['Total trays', fmtInt(plan.totals.total_trays)],
      ['Locked at', plan.lockedAt ? fmtDateTime(plan.lockedAt) : 'Not locked'],
    ],
    kpis: [
      ['Total trays', fmtInt(plan.totals.total_trays)],
      ['Dishes', fmtInt(plan.dishes.length)],
      ['Pick lines', fmtInt(plan.rows.length)],
      [plan.mode === 'draft' ? 'Ingredient cost (draft)' : 'Ingredient cost (locked)', fmtAed(plan.totals.cost_aed)],
    ],
    sections,
    notes: [
      'Pick in zone order: Chiller → Freezer → Dry Store. Within each zone, pick the earliest Nearest Expiry Date first (FEFO: First Expired, First Out).',
      modeNote,
    ],
    signatures: [
      'Issued by — Storekeeper: ____________________________    Signature: ____________________    Date: ______________',
      'Received by — Chef / Kitchen Manager: ____________________________    Signature: ____________________    Date: ______________',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 3. Supplier Purchase Request Sheet                                  */
/* ------------------------------------------------------------------ */

export function buildPurchaseRequestDoc(event: KitchenEvent, plan: EventPlan): ExportDoc {
  const shortageRows = plan.rows.filter((row) => row.exact_shortage > 1e-9);
  const totalPacks = shortageRows.reduce((sum, row) => sum + row.order_packs, 0);
  const totalCost = shortageRows.reduce((sum, row) => sum + row.order_cost_aed, 0);

  return {
    fileBase: `kitchenmrp-purchase-request-${safeFilePart(event.event_name)}-${event.event_date}`,
    title: 'Supplier Purchase Request Sheet',
    subtitle: `${event.event_name} · ${event.client_name}`,
    landscape: true,
    meta: [
      ['Event', event.event_name],
      ['Client', event.client_name],
      ['Event date', fmtDate(event.event_date)],
      ['Status', STATUS_LABELS[event.status]],
      ['Items to order', fmtInt(shortageRows.length)],
      ['Total order packs', fmtInt(totalPacks)],
    ],
    kpis: [
      ['Items to order', fmtInt(shortageRows.length)],
      ['Total order packs', fmtInt(totalPacks)],
      ['Total estimate', fmtAed(totalCost)],
    ],
    sections: [
      {
        heading: 'Shortage Lines (Exact Net Shortage > 0)',
        columns: [
          left('Item Code'),
          left('Item'),
          left('Category'),
          left('Storage Zone'),
          right('Exact Shortage'),
          left('UOM'),
          right('Pack Size'),
          right('Recommended Order Packs'),
          right('Order Qty'),
          right('Unit Price (AED)'),
          right('Estimated Cost (AED)'),
          left('Used In'),
        ],
        rows: shortageRows.map((row) => [
          row.item_code,
          row.name,
          row.category,
          row.storage_location,
          Number(row.exact_shortage.toFixed(4)),
          row.base_uom,
          row.purchase_pack_size,
          row.order_packs,
          Number(row.rounded_order_qty.toFixed(3)),
          row.unit_price_aed,
          Number(row.order_cost_aed.toFixed(2)),
          row.used_in.join('; '),
        ]),
        totals: [
          null,
          'Total',
          null,
          null,
          null,
          null,
          null,
          totalPacks,
          null,
          null,
          Number(totalCost.toFixed(2)),
          null,
        ],
        emptyText: 'No shortages. Free stock covers every requirement and minimum stock level for this event.',
      },
    ],
    notes: [
      'Only lines with an exact net shortage above zero are listed. Exact Shortage = Gross Required Qty + Minimum Stock To Keep − Free Stock (Stock On Hand − Reserved Stock).',
      'Recommended Order Packs = Exact Shortage ÷ Purchase Pack Size, rounded up to the next whole pack. Estimated Cost = Order Qty × Unit Price.',
    ],
    signatures: [
      'Requested by — Chef / Kitchen Manager: ____________________________    Date: ______________',
      'Approved by — Admin / Cost Controller: ____________________________    Date: ______________',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 3b. Supplier Purchase Request for selected Dish Costing lines       */
/* ------------------------------------------------------------------ */

export function buildDishPurchaseRequestDoc(
  data: BootstrapData,
  dish: Dish,
  trays: number,
  selectedRowKeys: string[],
  actor?: { name: string; role: RoleKey },
): ExportDoc {
  const materialsById = new Map<number, RawMaterial>(data.materials.map((m) => [m.id, m]));
  const subRecipesById = new Map(data.subRecipes.map((s) => [s.id, s]));
  const subCosts = buildSubRecipeCosts(data.subRecipes, materialsById);
  const costing = costDish(dish, trays, materialsById, subRecipesById, subCosts);
  const wanted = new Set(selectedRowKeys);

  const seen = new Set<number>();
  const lines = costing.rows.filter((row): row is Extract<typeof row, { kind: 'material' }> => {
    if (row.kind !== 'material') return false;
    if (!wanted.has(row.key)) return false;
    if (seen.has(row.raw_material_id)) return false;
    seen.add(row.raw_material_id);
    return row.stock.status === 'order-required' && row.stock.recommendedOrderPacks > 0;
  });

  const totalPacks = lines.reduce((sum, row) => sum + row.stock.recommendedOrderPacks, 0);
  const totalCost = lines.reduce((sum, row) => sum + row.stock.orderCostAed, 0);

  return {
    fileBase: `kitchenmrp-purchase-request-${safeFilePart(dish.code)}-${safeFilePart(dish.name)}`,
    title: 'Supplier Purchase Request Sheet',
    subtitle: `${dish.name} (${dish.code}) · ${fmtQty(trays)} ${trays === 1 ? 'tray' : 'trays'}`,
    landscape: true,
    meta: [
      ['Dish', `${dish.name} (${dish.code})`],
      ['Trays', fmtQty(trays)],
      ['Batch total', fmtAed(costing.totalBatchCostAed)],
      ['Items to order', fmtInt(lines.length)],
      ['Total order packs', fmtInt(totalPacks)],
      ['Estimated PO cost', fmtAed(totalCost)],
      ...(actor ? ([['Requested by', `${actor.name} (${ROLE_LABELS[actor.role]})`]] as [string, string][]) : []),
    ],
    kpis: [
      ['Items to order', fmtInt(lines.length)],
      ['Total order packs', fmtInt(totalPacks)],
      ['Estimated PO cost', fmtAed(totalCost)],
    ],
    sections: [
      {
        heading: 'Selected Order Required Lines',
        columns: [
          left('Item Code'),
          left('Item'),
          left('Category'),
          left('Storage Zone'),
          right('Exact Shortage'),
          left('UOM'),
          right('Pack Size'),
          right('Recommended Order Packs'),
          right('Order Qty'),
          right('Unit Price (AED)'),
          right('Estimated Cost (AED)'),
          left('Used In'),
        ],
        rows: lines.map((row) => [
          row.itemCode,
          row.name,
          row.category,
          row.storageLocation,
          Number(row.stock.exactNetShortage.toFixed(4)),
          row.baseUom,
          row.packSize,
          row.stock.recommendedOrderPacks,
          Number(row.stock.roundedOrderQty.toFixed(3)),
          row.unitPriceAed,
          Number(row.stock.orderCostAed.toFixed(2)),
          `${dish.code} — ${dish.name}`,
        ]),
        totals: [
          null,
          'Total',
          null,
          null,
          null,
          null,
          null,
          totalPacks,
          null,
          null,
          Number(totalCost.toFixed(2)),
          null,
        ],
        emptyText: 'No lines selected. Tick Order Required rows in the costing grid first.',
      },
    ],
    notes: [
      'Only selected lines with an Order Required status are listed. Exact Shortage = Gross Required Qty + Minimum Stock To Keep − Free Stock (Stock On Hand − Reserved Stock).',
      'Recommended Order Packs = Exact Shortage ÷ Purchase Pack Size, rounded up to the next whole pack. Estimated Cost = Order Qty × Unit Price.',
    ],
    signatures: [
      'Requested by — Chef / Kitchen Manager: ____________________________    Date: ______________',
      'Approved by — Admin / Cost Controller: ____________________________    Date: ______________',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 4. Master Inventory & Audit Log Report                              */
/* ------------------------------------------------------------------ */

function materialFree(material: RawMaterial): number {
  return Math.max(0, material.stock_on_hand - material.reserved_stock);
}

export function buildMasterReportDoc(
  data: BootstrapData,
  auditRows: AuditLogRow[],
  generatedBy?: { name: string; role: RoleKey },
): ExportDoc {
  const materials = [...data.materials].sort((a, b) => a.item_code.localeCompare(b.item_code));
  const inventoryValue = materials.reduce((sum, m) => sum + m.stock_on_hand * m.unit_price_aed, 0);

  const inventoryRows: ExportCell[][] = materials.map((m) => [
    m.item_code,
    m.name,
    m.category,
    m.base_uom,
    m.unit_price_aed,
    `${fmtQty(m.edible_yield_pct, 1)}%`,
    m.purchase_pack_size,
    m.stock_on_hand,
    m.reserved_stock,
    materialFree(m),
    m.min_stock_keep,
    m.storage_location,
    m.nearest_expiry_date ? fmtDate(m.nearest_expiry_date) : '—',
    Number((m.stock_on_hand * m.unit_price_aed).toFixed(2)),
  ]);

  const materialsById = new Map(data.materials.map((m) => [m.id, m]));
  const subById = new Map(data.subRecipes.map((s) => [s.id, s]));
  const subCosts = buildSubRecipeCosts(data.subRecipes, materialsById);
  const dishRows: ExportCell[][] = [...data.dishes]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((dish) => {
      const costing = costDish(dish, 1, materialsById, subById, subCosts);
      return [
        dish.code,
        dish.name,
        dish.category,
        dish.selling_price_per_tray_aed,
        `${fmtQty(dish.target_food_cost_pct, 1)}%`,
        dish.items.length,
        Number(costing.costPerTrayAed.toFixed(2)),
        fmtPct(costing.foodCostPct),
        Number((dish.selling_price_per_tray_aed - costing.costPerTrayAed).toFixed(2)),
      ];
    });

  const auditExport: ExportCell[][] = auditRows.map((row) => [
    fmtDateTime(row.timestamp),
    row.user_name,
    row.role,
    row.action_source,
    row.entity_label ? `${row.entity} · ${row.entity_label}` : row.entity,
    row.field_changed,
    row.old_value ?? '—',
    row.new_value ?? '—',
    row.import_batch_id === null ? '—' : row.import_batch_id,
  ]);

  const meta: [string, string][] = [
    ['Generated', fmtDateTime(new Date().toISOString())],
    ['Raw materials', fmtInt(materials.length)],
    ['Dishes', fmtInt(data.dishes.length)],
    ['Sub-recipes', fmtInt(data.subRecipes.length)],
    ['Events', fmtInt(data.events.length)],
    ['Audit rows', fmtInt(auditRows.length)],
  ];
  if (generatedBy) meta.push(['Generated by', `${generatedBy.name} (${ROLE_LABELS[generatedBy.role]})`]);

  return {
    fileBase: `kitchenmrp-master-inventory-audit-${dateStamp()}`,
    title: 'Master Inventory & Audit Log Report',
    subtitle: 'Stock ledger, costing master and full change trail',
    landscape: true,
    meta,
    kpis: [
      ['Inventory value at cost', fmtAed(inventoryValue)],
      ['Raw materials', fmtInt(materials.length)],
      ['Dishes', fmtInt(data.dishes.length)],
      ['Audit rows', fmtInt(auditRows.length)],
    ],
    sections: [
      {
        heading: 'Master Inventory (Raw Materials)',
        columns: [
          left('Item Code'),
          left('Name'),
          left('Category'),
          left('Base UOM'),
          right('Unit Price (AED)'),
          right('Edible Yield %'),
          right('Pack Size'),
          right('Stock On Hand'),
          right('Reserved'),
          right('Free Stock'),
          right('Min Stock Keep'),
          left('Storage'),
          left('Nearest Expiry'),
          right('Stock Value (AED)'),
        ],
        rows: inventoryRows,
        totals: [null, 'Inventory value at cost', null, null, null, null, null, null, null, null, null, null, null, Number(inventoryValue.toFixed(2))],
        emptyText: 'No raw materials in the ledger.',
      },
      {
        heading: 'Recipe & Dish Costing Master (per tray)',
        columns: [
          left('Dish Code'),
          left('Dish Name'),
          left('Category'),
          right('Selling Price (AED)'),
          right('Target Food Cost %'),
          right('Recipe Lines'),
          right('Cost / Tray (AED)'),
          right('Food Cost %'),
          right('Gross Profit / Tray (AED)'),
        ],
        rows: dishRows,
        emptyText: 'No dishes in the ledger.',
      },
      {
        heading: 'Audit Log',
        columns: [
          left('Timestamp'),
          left('User'),
          left('Role'),
          left('Action_Source'),
          left('Entity'),
          left('Field_Changed'),
          left('Old_Value'),
          left('New_Value'),
          right('Import_Batch_ID'),
        ],
        rows: auditExport,
        emptyText: 'No audit rows match the current filters.',
      },
    ],
    notes: [
      'Inventory value at cost = Stock On Hand × Unit Price for every raw material.',
      'Audit log rows come from UI edits, stock movements, Excel imports and import reverts. Timestamps are shown in local time.',
    ],
  };
}

export function eventPlanForExport(data: BootstrapData, event: KitchenEvent): EventPlan {
  if (event.status === 'Draft') {
    return planEventLive(
      data,
      event.dishes.map((line) => ({ dish_id: line.dish_id, tray_count: line.tray_count })),
      'draft',
    );
  }
  if (event.locked_snapshot_json) return planEventFromSnapshot(data, event);
  return planEventLive(
    data,
    event.dishes.map((line) => ({ dish_id: line.dish_id, tray_count: line.tray_count })),
    'active',
  );
}

export function buildDishCostingDocById(data: BootstrapData, dish: Dish, trays: number): ExportDoc {
  const materialsById = new Map(data.materials.map((m) => [m.id, m]));
  const subById = new Map(data.subRecipes.map((s) => [s.id, s]));
  const costing = costDish(dish, trays, materialsById, subById);
  return buildDishCostingDoc(dish, costing);
}

export function buildEventExportDoc(data: BootstrapData, event: KitchenEvent, kind: 'requisition' | 'purchase'): ExportDoc {
  const plan = eventPlanForExport(data, event);
  return kind === 'requisition' ? buildRequisitionDoc(event, plan) : buildPurchaseRequestDoc(event, plan);
}
