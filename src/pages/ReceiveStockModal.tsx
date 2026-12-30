import { useMemo, useState, type FormEvent } from 'react';
import { CircleExclamationPoint, LoaderCircle, PackagePlus, Truck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { daysUntil, fmtAed, fmtDate, fmtQty, fmtQtyUom } from '../lib/format';
import type { RawMaterial } from '../lib/types';
import { Drawer, StatusBadge, StorageZone } from '../components/ui';

interface ReceiveStockModalProps {
  /** Preselected material (row shortcut). When null the user picks the material. */
  material: RawMaterial | null;
  materials: RawMaterial[];
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function ReceiveStockModal({ material, materials, onClose, onChanged }: ReceiveStockModalProps) {
  const options = useMemo(
    () =>
      [...materials].sort((a, b) => {
        if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
        return a.item_code.localeCompare(b.item_code);
      }),
    [materials],
  );

  const [materialId, setMaterialId] = useState<number | null>(material ? material.id : null);
  const [qty, setQty] = useState('');
  const [expiry, setExpiry] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selected = useMemo(
    () => (materialId === null ? null : materials.find((m) => m.id === materialId) ?? null),
    [materialId, materials],
  );

  const parsedQty = Number(qty);
  const qtyTooLarge = Number.isFinite(parsedQty) && parsedQty > 1_000_000;
  const qtyValid = qty.trim() !== '' && Number.isFinite(parsedQty) && parsedQty > 0 && !qtyTooLarge;
  const newOnHand = selected && qtyValid ? selected.stock_on_hand + parsedQty : null;
  const packs =
    selected && qtyValid && selected.purchase_pack_size > 0 ? parsedQty / selected.purchase_pack_size : null;
  const expiryPreview = useMemo(() => {
    if (!expiry) return null;
    if (!selected || selected.nearest_expiry_date === null) {
      return { text: 'This becomes the nearest expiry date for the item.', tone: 'update' as const };
    }
    if (expiry < selected.nearest_expiry_date) {
      return {
        text: `Earlier than the current nearest expiry (${fmtDate(selected.nearest_expiry_date)}), so it becomes the new nearest expiry.`,
        tone: 'update' as const,
      };
    }
    return {
      text: `Keeps the current nearest expiry (${fmtDate(selected.nearest_expiry_date)}) because it is earlier. The delivery is stored behind it (FEFO).`,
      tone: 'keep' as const,
    };
  }, [expiry, selected]);

  const expiryDays = expiry ? daysUntil(expiry) : null;
  const expiryExpired = expiryDays !== null && expiryDays < 0;

  /* Live stock impact before save: free stock, par status and delivery value. */
  const impact = useMemo(() => {
    if (!selected || !qtyValid || newOnHand === null) return null;
    const freeBefore = Math.max(0, selected.stock_on_hand - selected.reserved_stock);
    const freeAfter = Math.max(0, newOnHand - selected.reserved_stock);
    const beforeStatus: 'in-stock' | 'below-par' = freeBefore < selected.min_stock_keep ? 'below-par' : 'in-stock';
    const afterStatus: 'in-stock' | 'below-par' = freeAfter < selected.min_stock_keep ? 'below-par' : 'in-stock';
    const value = parsedQty * selected.unit_price_aed;
    return { freeBefore, freeAfter, beforeStatus, afterStatus, value };
  }, [selected, qtyValid, newOnHand, parsedQty]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!selected) {
      setError('Choose the raw material that arrived.');
      return;
    }
    if (qtyTooLarge) {
      setError('Received quantity must be 1,000,000 or less.');
      return;
    }
    if (!qtyValid) {
      setError('Enter the received quantity. It must be greater than zero.');
      return;
    }
    if (expiry) {
      const parsedExpiry = new Date(`${expiry}T00:00:00Z`);
      if (Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.toISOString().slice(0, 10) !== expiry) {
        setError('Enter a valid expiry date.');
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.receiveStock(selected.id, {
        qty: parsedQty,
        expiry_date: expiry || null,
        notes: notes.trim() || null,
      });
      await onChanged(
        `Delivery recorded: +${fmtQtyUom(parsedQty, selected.base_uom)} of ${updated.item_code} ${updated.name}. On hand is now ${fmtQtyUom(updated.stock_on_hand, updated.base_uom)}.`,
      );
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      title="Record Delivery (+ Stock)"
      subtitle="Log an incoming supplier delivery. Stock on hand and the nearest expiry date update at once."
      onClose={onClose}
      widthClass="sm:max-w-[540px]"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="receive-stock-form" className="btn btn-primary" disabled={saving || !selected || !qtyValid}>
            {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />}
            {saving ? 'Recording…' : 'Record delivery'}
          </button>
        </>
      }
    >
      <form id="receive-stock-form" onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          {material ? (
            <div className="rounded-xl border border-line bg-paper/70 px-3.5 py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="code-chip">{material.item_code}</span>
                <span className="text-sm font-semibold text-ink">{material.name}</span>
                {!material.is_active && (
                  <span className="rounded-full bg-ink/10 px-2 py-0.5 text-[10px] font-bold tracking-wide text-ink-soft uppercase ring-1 ring-line">
                    Inactive
                  </span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-soft">
                <StorageZone zone={material.storage_location} />
                <span>
                  On hand: <span className="font-bold text-ink tabular-nums">{fmtQtyUom(material.stock_on_hand, material.base_uom)}</span>
                </span>
                <span>
                  Reserved: <span className="font-bold text-ink tabular-nums">{fmtQtyUom(material.reserved_stock, material.base_uom)}</span>
                </span>
                <span>
                  Pack: <span className="font-semibold text-ink tabular-nums">{fmtQtyUom(material.purchase_pack_size, material.base_uom)}</span>
                </span>
              </div>
            </div>
          ) : (
            <label className="block">
              <span className="field-label">Raw material</span>
              <select
                className={`field-input ${error && !selected ? 'field-input-error' : ''}`}
                value={materialId === null ? '' : String(materialId)}
                onChange={(event) => {
                  setMaterialId(event.target.value === '' ? null : Number(event.target.value));
                  setError(null);
                }}
                autoFocus
              >
                <option value="">Choose an item…</option>
                {options.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.item_code} — {m.name} ({fmtQty(m.stock_on_hand, 3)} / {fmtQty(m.reserved_stock, 3)} {m.base_uom} on hand / reserved)
                    {m.is_active ? '' : ' · inactive'}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="field-label">Received quantity</span>
            <div className="relative">
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                className={`field-input pr-14 ${error && !qtyValid ? 'field-input-error' : ''}`}
                placeholder="0"
                value={qty}
                onChange={(event) => {
                  setQty(event.target.value);
                  setError(null);
                }}
                autoFocus={Boolean(material)}
                aria-label="Received quantity"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-bold text-ink-faint">
                {selected ? selected.base_uom : 'unit'}
              </span>
            </div>
            {selected && (
              <p className="field-hint">
                {packs !== null && packs > 0 ? `About ${fmtQty(packs, 2)} pack${Math.abs(packs - 1) < 1e-9 ? '' : 's'} of ${fmtQtyUom(selected.purchase_pack_size, selected.base_uom)}. ` : ''}
                {newOnHand !== null
                  ? `On hand will rise from ${fmtQty(selected.stock_on_hand, 3)} to ${fmtQty(newOnHand, 3)} ${selected.base_uom}.`
                  : `Stock is kept in ${selected.base_uom}.`}
              </p>
            )}
          </label>

          <label className="block">
            <span className="field-label">Nearest expiry date (optional)</span>
            <input
              type="date"
              className="field-input"
              value={expiry}
              onChange={(event) => {
                setExpiry(event.target.value);
                setError(null);
              }}
              aria-label="Nearest expiry date"
            />
            <p className="field-hint">Leave empty when the delivery has no expiry date.</p>
          </label>
        </div>

        {impact && selected && (
          <section aria-label="Live stock impact before save" className="rounded-md border border-line bg-paper/70 p-3.5">
            <p className="eyebrow">Live impact · before save</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2.5 text-xs sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="text-[11px] text-ink-faint">Free stock before</dt>
                <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono font-semibold text-ink tabular-nums">
                  {fmtQtyUom(impact.freeBefore, selected.base_uom)}
                  <StatusBadge status={impact.beforeStatus} />
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-ink-faint">Free stock after</dt>
                <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono font-semibold text-ink tabular-nums">
                  {fmtQtyUom(impact.freeAfter, selected.base_uom)}
                  <StatusBadge status={impact.afterStatus} />
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-ink-faint">Min par</dt>
                <dd className="mt-0.5 font-mono font-semibold text-ink tabular-nums">
                  {fmtQtyUom(selected.min_stock_keep, selected.base_uom)}
                </dd>
              </div>
              <div className="col-span-2 min-w-0 sm:col-span-3">
                <dt className="text-[11px] text-ink-faint">Delivery value at current unit price ({fmtAed(selected.unit_price_aed)} / {selected.base_uom})</dt>
                <dd className="mt-0.5 font-mono font-semibold text-ink tabular-nums">{fmtAed(impact.value)}</dd>
              </div>
            </dl>
            {impact.beforeStatus === 'below-par' && impact.afterStatus === 'in-stock' && (
              <p className="mt-2 text-[11.5px] font-medium text-leaf-dark">This delivery brings the item back to In Stock.</p>
            )}
            {impact.afterStatus === 'below-par' && (
              <p className="mt-2 text-[11.5px] font-medium text-saffron-dark">Free stock stays Below Par after this delivery. Order more to reach the minimum par.</p>
            )}
          </section>
        )}

        {expiryPreview && (
          <p
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
              expiryPreview.tone === 'keep'
                ? 'bg-paper text-ink-soft ring-1 ring-line'
                : expiryExpired
                  ? 'bg-tomato-soft text-tomato-dark ring-1 ring-tomato-line'
                  : 'bg-saffron-soft text-saffron-dark ring-1 ring-saffron-line'
            }`}
          >
            {expiryPreview.text}
            {expiryExpired && ' This expiry date is in the past.'}
            {!expiryExpired && expiryDays !== null && expiryDays < 7 && (
              <span className="ml-1.5 inline-flex items-center rounded bg-saffron-soft px-1.5 py-px text-[10px] font-bold text-saffron-dark ring-1 ring-saffron-line">
                FEFO Expiring &lt;7d
              </span>
            )}
          </p>
        )}

        <label className="block">
          <span className="field-label">Notes (optional)</span>
          <input
            type="text"
            className="field-input"
            placeholder="Supplier name, invoice number, batch…"
            maxLength={300}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            aria-label="Delivery notes"
          />
          <p className="field-hint">
            <Truck className="mr-1 inline h-3 w-3 align-[-2px]" />
            Saved to the stock ledger as a Receive transaction.
          </p>
        </label>

        {error && (
          <div className="flex items-start gap-2 rounded-md border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark" role="alert">
            <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <p className="sr-only" aria-live="polite">
          {newOnHand !== null && selected ? `New stock on hand ${fmtQty(newOnHand, 3)} ${selected.base_uom}` : ''}
        </p>
      </form>
    </Drawer>
  );
}

export { todayIso };
