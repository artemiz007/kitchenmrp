import { fmtAed, fmtDate, fmtInt, fmtQty, fmtQtyUom } from '../lib/format';
import type { BootstrapData, StorageLocation } from '../lib/types';

const ZONE_ORDER: StorageLocation[] = ['Chiller', 'Freezer', 'Dry Store'];

interface FefoRow {
  id: number;
  code: string;
  name: string;
  uom: string;
  zone: StorageLocation;
  expiry: string | null;
  onHand: number;
  reserved: number;
  free: number;
  minKeep: number;
  packSize: number;
  price: number;
  status: string;
}

function statusFor(row: FefoRow): string {
  if (row.free + 1e-9 < row.minKeep) return 'Below Par';
  return 'In Stock';
}

/**
 * Print-only sheet. The `@media print` rules hide the app shell (`.screen-only`)
 * and show this document full-width on A4/Letter, with FEFO storage grouping
 * and signature lines, at any device size.
 */
export default function PrintSheet({
  data,
  actorName,
  roleLabel,
  today,
}: {
  data: BootstrapData;
  actorName: string;
  roleLabel: string;
  today: string;
}) {
  const rows: FefoRow[] = data.materials
    .filter((m) => m.is_active)
    .map((m) => {
      const free = Math.max(0, m.stock_on_hand - m.reserved_stock);
      const row: FefoRow = {
        id: m.id,
        code: m.item_code,
        name: m.name,
        uom: m.base_uom,
        zone: m.storage_location,
        expiry: m.nearest_expiry_date,
        onHand: m.stock_on_hand,
        reserved: m.reserved_stock,
        free,
        minKeep: m.min_stock_keep,
        packSize: m.purchase_pack_size,
        price: m.unit_price_aed,
        status: '',
      };
      row.status = statusFor(row);
      return row;
    });

  const groups = ZONE_ORDER.map((zone) => ({
    zone,
    rows: rows
      .filter((row) => row.zone === zone)
      .sort((a, b) => {
        if (a.expiry === null && b.expiry === null) return a.code.localeCompare(b.code);
        if (a.expiry === null) return 1;
        if (b.expiry === null) return -1;
        if (a.expiry !== b.expiry) return a.expiry.localeCompare(b.expiry);
        return a.code.localeCompare(b.code);
      }),
  }));

  const totalStockValue = rows.reduce((sum, row) => sum + row.onHand * row.price, 0);
  const totalShortages = rows.filter((row) => row.status === 'Below Par').length;

  return (
    <article className="print-sheet" aria-hidden="true">
      <div className="ps-brandbar">
        <div>
          <strong>KitchenMRP</strong> · Intercat Hospitality
        </div>
        <div>Kitchen Ledger · FEFO Stock &amp; Par Sheet</div>
      </div>
      <h1>FEFO Storage &amp; Par Sheet</h1>
      <p>All active raw materials grouped by storage zone and sorted first-expiry-first-out (FEFO).</p>
      <div className="ps-meta">
        <div>
          <span>Plant:</span> Intercat Central Kitchen
        </div>
        <div>
          <span>Prepared by:</span> {actorName} ({roleLabel})
        </div>
        <div>
          <span>Date:</span> {today}
        </div>
        <div>
          <span>Active items:</span> {fmtInt(rows.length)}
        </div>
        <div>
          <span>Below par:</span> {fmtInt(totalShortages)}
        </div>
        <div>
          <span>Stock value on hand:</span> {fmtAed(totalStockValue)}
        </div>
      </div>

      {groups.map((group) => (
        <section key={group.zone}>
          <h2>
            {group.zone} ({group.rows.length})
          </h2>
          <table>
            <thead>
              <tr>
                <th>Item Code</th>
                <th>Item Name</th>
                <th>Storage Zone</th>
                <th>Nearest Expiry (FEFO)</th>
                <th className="num">On Hand</th>
                <th className="num">Reserved</th>
                <th className="num">Free Stock</th>
                <th className="num">Min Par</th>
                <th className="num">Pack Size</th>
                <th className="num">Unit Price (AED)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {group.rows.length === 0 ? (
                <tr>
                  <td colSpan={11}>No active items in this storage zone.</td>
                </tr>
              ) : (
                group.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.code}</td>
                    <td>{row.name}</td>
                    <td>{row.zone}</td>
                    <td>{row.expiry ? fmtDate(row.expiry) : 'No expiry'}</td>
                    <td className="num">{fmtQtyUom(row.onHand, row.uom)}</td>
                    <td className="num">{fmtQtyUom(row.reserved, row.uom)}</td>
                    <td className="num">{fmtQtyUom(row.free, row.uom)}</td>
                    <td className="num">{fmtQtyUom(row.minKeep, row.uom)}</td>
                    <td className="num">
                      {fmtQty(row.packSize, 3)} {row.uom}
                    </td>
                    <td className="num">{fmtQty(row.price, 2)}</td>
                    <td>{row.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      ))}

      <div className="ps-signatures">
        <div className="ps-signature">
          Prepared by — Storekeeper<span>Name / signature / date</span>
        </div>
        <div className="ps-signature">
          Checked by — Chef / Kitchen Manager<span>Name / signature / date</span>
        </div>
        <div className="ps-signature">
          Approved by — Admin / Cost Controller<span>Name / signature / date</span>
        </div>
      </div>
      <div className="ps-footer">
        <span>KitchenMRP · Intercat Hospitality</span>
        <span>Stock value uses live master unit prices. FEFO: earliest expiry is picked first.</span>
      </div>
    </article>
  );
}
