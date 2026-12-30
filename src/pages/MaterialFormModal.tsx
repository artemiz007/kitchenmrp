import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { CircleExclamationPoint, LoaderCircle, Lock, Save } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import {
  BASE_UOMS,
  CATEGORIES,
  STORAGE_LOCATIONS,
  type BaseUom,
  type BootstrapData,
  type Category,
  type MaterialInput,
  type RawMaterial,
  type StorageLocation,
} from '../lib/types';
import { Drawer } from '../components/ui';
import { InfoTooltip } from '../components/InfoTooltip';
import { buildSubRecipeCosts, costDish } from '../lib/costing';
import { fmtMoney, fmtPct } from '../lib/format';

interface MaterialFormModalProps {
  data: BootstrapData;
  material: RawMaterial | null;
  suggestedCode: string;
  baseUomLocked: boolean;
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
}

interface FormState {
  item_code: string;
  name: string;
  category: Category;
  base_uom: BaseUom;
  unit_price_aed: string;
  edible_yield_pct: string;
  purchase_pack_size: string;
  stock_on_hand: string;
  reserved_stock: string;
  min_stock_keep: string;
  storage_location: StorageLocation;
  nearest_expiry_date: string;
  is_active: boolean;
}

function initialState(material: RawMaterial | null, suggestedCode: string): FormState {
  if (!material) {
    return {
      item_code: suggestedCode,
      name: '',
      category: 'Produce',
      base_uom: 'kg',
      unit_price_aed: '',
      edible_yield_pct: '100',
      purchase_pack_size: '',
      stock_on_hand: '0',
      reserved_stock: '0',
      min_stock_keep: '0',
      storage_location: 'Chiller',
      nearest_expiry_date: '',
      is_active: true,
    };
  }
  return {
    item_code: material.item_code,
    name: material.name,
    category: material.category,
    base_uom: material.base_uom,
    unit_price_aed: String(material.unit_price_aed),
    edible_yield_pct: String(material.edible_yield_pct),
    purchase_pack_size: String(material.purchase_pack_size),
    stock_on_hand: String(material.stock_on_hand),
    reserved_stock: String(material.reserved_stock),
    min_stock_keep: String(material.min_stock_keep),
    storage_location: material.storage_location,
    nearest_expiry_date: material.nearest_expiry_date ?? '',
    is_active: material.is_active,
  };
}

interface NumberRule {
  min?: number;
  max?: number;
  exclusiveMin?: boolean;
}

function parseNumberField(
  raw: string,
  label: string,
  rule: NumberRule,
  errors: Record<string, string>,
  key: string,
): number {
  const text = raw.trim().replace(',', '.');
  const value = text === '' ? Number.NaN : Number(text);
  if (!Number.isFinite(value)) {
    errors[key] = `${label} must be a number.`;
    return Number.NaN;
  }
  if (Math.abs(value) > 1e9) {
    errors[key] = `${label} is too large.`;
    return Number.NaN;
  }
  if (rule.min !== undefined && (rule.exclusiveMin ? value <= rule.min : value < rule.min)) {
    errors[key] = `${label} must be ${rule.exclusiveMin ? 'greater than' : 'at least'} ${rule.min}.`;
    return Number.NaN;
  }
  if (rule.max !== undefined && value > rule.max) {
    errors[key] = `${label} must be ${rule.max} or less.`;
    return Number.NaN;
  }
  return value;
}

function buildPayload(state: FormState): { payload: MaterialInput | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const itemCode = state.item_code.trim().toUpperCase();
  const name = state.name.trim();

  if (!itemCode) errors.item_code = 'Item code is required, for example RAW-5003.';
  else if (itemCode.length > 40) errors.item_code = 'Item code must be 40 characters or fewer.';
  if (!name) errors.name = 'Name is required.';
  else if (name.length > 120) errors.name = 'Name must be 120 characters or fewer.';

  const unitPrice = parseNumberField(state.unit_price_aed, 'Unit price (AED)', { min: 0 }, errors, 'unit_price_aed');
  const yieldPct = parseNumberField(
    state.edible_yield_pct,
    'Edible yield %',
    { min: 1, max: 100, exclusiveMin: true },
    errors,
    'edible_yield_pct',
  );
  const packSize = parseNumberField(
    state.purchase_pack_size,
    'Purchase pack size',
    { min: 0, exclusiveMin: true },
    errors,
    'purchase_pack_size',
  );
  const stockOnHand = parseNumberField(state.stock_on_hand, 'Stock on hand', { min: 0 }, errors, 'stock_on_hand');
  const reservedStock = parseNumberField(state.reserved_stock, 'Reserved stock', { min: 0 }, errors, 'reserved_stock');
  const minStockKeep = parseNumberField(state.min_stock_keep, 'Min stock to keep', { min: 0 }, errors, 'min_stock_keep');

  const expiry = state.nearest_expiry_date.trim();
  if (expiry) {
    const parsedExpiry = new Date(`${expiry}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(expiry) ||
      Number.isNaN(parsedExpiry.getTime()) ||
      parsedExpiry.toISOString().slice(0, 10) !== expiry
    ) {
      errors.nearest_expiry_date = 'Enter the expiry date as YYYY-MM-DD or pick it from the calendar.';
    }
  }

  if (Object.keys(errors).length > 0) return { payload: null, errors };

  return {
    payload: {
      item_code: itemCode,
      name,
      category: state.category,
      base_uom: state.base_uom,
      unit_price_aed: unitPrice,
      edible_yield_pct: yieldPct,
      purchase_pack_size: packSize,
      stock_on_hand: stockOnHand,
      reserved_stock: reservedStock,
      min_stock_keep: minStockKeep,
      storage_location: state.storage_location,
      nearest_expiry_date: expiry || null,
      is_active: state.is_active,
    },
    errors,
  };
}

interface FieldProps {
  label: ReactNode;
  htmlFor: string;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}

function Field({ label, htmlFor, error, hint, className = '', children }: FieldProps) {
  return (
    <div className={className}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint">{hint}</p>
      ) : null}
    </div>
  );
}

export default function MaterialFormModal({
  data,
  material,
  suggestedCode,
  baseUomLocked,
  onClose,
  onChanged,
}: MaterialFormModalProps) {
  const [state, setState] = useState<FormState>(() => initialState(material, suggestedCode));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const editing = material !== null;

  /* Live downstream impact: recompute every dish with the entered price and yield. */
  const impact = useMemo(() => {
    if (!material) return null;
    const price = Number(state.unit_price_aed);
    if (state.unit_price_aed.trim() === '' || !Number.isFinite(price) || price < 0) return null;
    const yieldRaw = Number(state.edible_yield_pct);
    const nextYield =
      state.edible_yield_pct.trim() !== '' && Number.isFinite(yieldRaw) && yieldRaw > 1 && yieldRaw <= 100
        ? yieldRaw
        : material.edible_yield_pct;
    const currentMap = new Map(data.materials.map((m) => [m.id, m]));
    const overrideMap = new Map(
      data.materials.map((m) => [m.id, m.id === material.id ? { ...m, unit_price_aed: price, edible_yield_pct: nextYield } : m]),
    );
    const subRecipesById = new Map(data.subRecipes.map((sub) => [sub.id, sub]));
    const beforeSubs = buildSubRecipeCosts(data.subRecipes, currentMap);
    const afterSubs = buildSubRecipeCosts(data.subRecipes, overrideMap);
    const rows = data.dishes
      .map((dish) => {
        const before = costDish(dish, 10, currentMap, subRecipesById, beforeSubs);
        const after = costDish(dish, 10, overrideMap, subRecipesById, afterSubs);
        const beforeCost = before.totalBatchCostAed / 10;
        const afterCost = after.totalBatchCostAed / 10;
        const delta = afterCost - beforeCost;
        const foodCostPct = after.foodCostPct;
        return {
          id: dish.id,
          code: dish.code,
          name: dish.name,
          beforeCost,
          afterCost,
          delta,
          foodCostPct,
          targetPct: dish.target_food_cost_pct,
          overCeiling: foodCostPct !== null && foodCostPct > dish.target_food_cost_pct,
        };
      })
      .filter((row) => Math.abs(row.delta) > 0.0005)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const changed = Math.abs(price - material.unit_price_aed) > 1e-9 || Math.abs(nextYield - material.edible_yield_pct) > 1e-9;
    return { rows, price, nextYield, changed };
  }, [data, material, state.unit_price_aed, state.edible_yield_pct]);
  const inputClass = (key: string) => `field-input ${errors[key] ? 'field-input-error' : ''}`;

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setState((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
  };

  const handleCategoryChange = (value: Category) => {
    setState((prev) => {
      const next: FormState = { ...prev, category: value };
      if (value === 'Packaging' && !baseUomLocked) {
        next.base_uom = 'pcs';
        next.edible_yield_pct = '100';
        next.storage_location = 'Dry Store';
      }
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const { payload, errors: nextErrors } = buildPayload(state);
    setErrors(nextErrors);
    if (!payload) {
      setSubmitError('Check the highlighted fields and try again.');
      return;
    }
    setSubmitError(null);
    setSaving(true);
    try {
      if (material) {
        const saved = await api.updateMaterial(material.id, payload);
        await onChanged(`${saved.name} updated. Every recipe that uses it is recalculated.`);
      } else {
        const saved = await api.createMaterial(payload);
        await onChanged(`${saved.name} added to the stock ledger with code ${saved.item_code}.`);
      }
      onClose();
    } catch (error: unknown) {
      setSubmitError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const uomSuffix = state.base_uom;

  return (
    <Drawer
      title={editing ? `Edit ${material?.name ?? 'material'}` : 'Add raw material'}
      subtitle={
        editing
          ? 'Changes to price, yield or pack size recalculate every sub-recipe and dish that uses this item.'
          : 'New items get an ERP code and live in the same ledger as the seeded stock.'
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="material-form" className="btn btn-primary" disabled={saving}>
            {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add material'}
          </button>
        </>
      }
    >
      <form id="material-form" noValidate onSubmit={handleSubmit} className="space-y-6">
        {submitError && (
          <div className="flex items-start gap-2 rounded-md border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark" role="alert">
            <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {impact && (
          <section className="rounded-md border border-line bg-paper/70 p-3.5" aria-label="Live downstream recipe and margin impact">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="eyebrow">Live downstream impact · before save</p>
              <span className="text-[11px] text-ink-soft tabular-nums">
                Price {fmtMoney(impact.price)} / {uomSuffix} · Yield {fmtPct(impact.nextYield)}
              </span>
            </div>
            {impact.rows.length === 0 ? (
              <p className="mt-1.5 text-[12px] text-ink-soft">
                {impact.changed
                  ? 'No dish uses this material at the entered price and yield, so recipe costs and margins do not change.'
                  : 'Enter a different price or yield to preview the cost impact on every dish that uses this material.'}
              </p>
            ) : (
              <>
                <p className="mt-1 text-[11.5px] text-ink-soft">
                  Cost per tray changes for {impact.rows.length} {impact.rows.length === 1 ? 'dish' : 'dishes'}:
                </p>
                <ul className="mt-2 divide-y divide-line overflow-hidden rounded border border-line bg-white">
                  {impact.rows.map((row) => (
                    <li key={row.id} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] font-semibold text-ink">{row.name}</p>
                        <p className="font-mono text-[10.5px] text-ink-faint">{row.code}</p>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11.5px] tabular-nums">
                        <p className="text-ink-soft">
                          {fmtMoney(row.beforeCost)} → <span className="font-semibold text-ink">{fmtMoney(row.afterCost)}</span>{' '}
                          <span className={row.delta > 0 ? 'font-semibold text-tomato-dark' : row.delta < 0 ? 'font-semibold text-leaf-dark' : 'text-ink-faint'}>
                            ({row.delta > 0 ? '+' : ''}
                            {fmtMoney(row.delta)})
                          </span>
                        </p>
                        <p className="mt-0.5 text-[11px]">
                          Food cost{' '}
                          <span className={row.overCeiling ? 'font-semibold text-tomato-dark' : 'text-ink-soft'}>
                            {row.foodCostPct === null ? '—' : fmtPct(row.foodCostPct)}
                          </span>
                          {` vs target ${fmtPct(row.targetPct)}`}
                          {row.overCeiling && (
                            <span className="ml-1 rounded bg-tomato-soft px-1.5 py-px text-[10px] font-bold text-tomato-dark">Over Food Cost Ceiling</span>
                          )}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        <fieldset className="space-y-4">
          <legend className="eyebrow mb-1">Item identity</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Item code" htmlFor="m-code" error={errors.item_code} hint={editing ? undefined : 'ERP code, for example RAW-5003.'}>
              <input
                id="m-code"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={state.item_code}
                onChange={(event) => update('item_code', event.target.value.toUpperCase())}
                className={`${inputClass('item_code')} font-mono`}
                placeholder="RAW-5003"
                aria-invalid={Boolean(errors.item_code)}
              />
            </Field>
            <Field label="Name" htmlFor="m-name" error={errors.name} className="sm:col-span-2">
              <input
                id="m-name"
                type="text"
                autoComplete="off"
                value={state.name}
                onChange={(event) => update('name', event.target.value)}
                className={inputClass('name')}
                placeholder="e.g. Chicken Breast Boneless"
                aria-invalid={Boolean(errors.name)}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Category" htmlFor="m-category">
              <select
                id="m-category"
                value={state.category}
                onChange={(event) => handleCategoryChange(event.target.value as Category)}
                className="field-input"
              >
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={
                <span className="inline-flex items-center gap-1">
                  Base UOM
                  {baseUomLocked && (
                    <InfoTooltip text="Base UOM is locked because existing recipe lines already use this unit. Create a new material to change the stock unit.">
                      <span
                        className="inline-flex cursor-help items-center text-ink-faint"
                        tabIndex={0}
                        aria-label="Base UOM is locked because existing recipe lines already use this unit"
                      >
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </InfoTooltip>
                  )}
                </span>
              }
              htmlFor="m-base-uom"
              hint={baseUomLocked ? 'Read-only: recipe lines use this unit. Create a new item to change stock unit.' : 'Stock and prices are kept in kg, L or pcs.'}
            >
              <select
                id="m-base-uom"
                value={state.base_uom}
                disabled={baseUomLocked}
                onChange={(event) => {
                  const nextBase = event.target.value as BaseUom;
                  setState((prev) => {
                    const next: FormState = { ...prev, base_uom: nextBase };
                    if (nextBase === 'pcs') next.edible_yield_pct = '100';
                    return next;
                  });
                }}
                className="field-input"
              >
                {BASE_UOMS.map((uom) => (
                  <option key={uom} value={uom}>
                    {uom}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Storage zone" htmlFor="m-storage">
              <select
                id="m-storage"
                value={state.storage_location}
                onChange={(event) => update('storage_location', event.target.value as StorageLocation)}
                className="field-input"
              >
                {STORAGE_LOCATIONS.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-4 border-t border-dashed border-line pt-5">
          <legend className="eyebrow mb-1">Costing &amp; yield</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Unit price (AED)" htmlFor="m-price" error={errors.unit_price_aed} hint={`Price for 1 ${uomSuffix}.`}>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-bold text-ink-faint">AED</span>
                <input
                  id="m-price"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={state.unit_price_aed}
                  onChange={(event) => update('unit_price_aed', event.target.value)}
                  className={`${inputClass('unit_price_aed')} pl-11 tabular-nums`}
                  placeholder="0.00"
                  aria-invalid={Boolean(errors.unit_price_aed)}
                />
              </div>
            </Field>
            <Field
              label="Edible yield %"
              htmlFor="m-yield"
              error={errors.edible_yield_pct}
              hint="Usable share after trim. 72% means 1 kg net needs 1.39 kg bought."
            >
              <div className="relative">
                <input
                  id="m-yield"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={state.edible_yield_pct}
                  onChange={(event) => update('edible_yield_pct', event.target.value)}
                  className={`${inputClass('edible_yield_pct')} pr-8 tabular-nums`}
                  placeholder="100"
                  aria-invalid={Boolean(errors.edible_yield_pct)}
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-bold text-ink-faint">%</span>
              </div>
            </Field>
            <Field label="Purchase pack size" htmlFor="m-pack" error={errors.purchase_pack_size} hint={`Size of one supplier pack in ${uomSuffix}.`}>
              <div className="relative">
                <input
                  id="m-pack"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={state.purchase_pack_size}
                  onChange={(event) => update('purchase_pack_size', event.target.value)}
                  className={`${inputClass('purchase_pack_size')} pr-11 tabular-nums`}
                  placeholder="e.g. 5"
                  aria-invalid={Boolean(errors.purchase_pack_size)}
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-bold text-ink-faint">{uomSuffix}</span>
              </div>
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-4 border-t border-dashed border-line pt-5">
          <legend className="eyebrow mb-1">Stock &amp; par level</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Stock on hand" htmlFor="m-on-hand" error={errors.stock_on_hand} hint={`Counted stock in ${uomSuffix}.`}>
              <input
                id="m-on-hand"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={state.stock_on_hand}
                onChange={(event) => update('stock_on_hand', event.target.value)}
                className={`${inputClass('stock_on_hand')} tabular-nums`}
                aria-invalid={Boolean(errors.stock_on_hand)}
              />
            </Field>
            <Field label="Reserved stock" htmlFor="m-reserved" error={errors.reserved_stock} hint="Held for events or other orders.">
              <input
                id="m-reserved"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={state.reserved_stock}
                onChange={(event) => update('reserved_stock', event.target.value)}
                className={`${inputClass('reserved_stock')} tabular-nums`}
                aria-invalid={Boolean(errors.reserved_stock)}
              />
            </Field>
            <Field label="Min stock to keep" htmlFor="m-min" error={errors.min_stock_keep} hint="Par level in base UOM. Reorder checks keep this buffer.">
              <input
                id="m-min"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={state.min_stock_keep}
                onChange={(event) => update('min_stock_keep', event.target.value)}
                className={`${inputClass('min_stock_keep')} tabular-nums`}
                aria-invalid={Boolean(errors.min_stock_keep)}
              />
            </Field>
          </div>
          <p className="rounded-xl bg-paper px-3.5 py-2.5 text-xs text-ink-soft">
            Free stock = MAX(0, stock on hand − reserved). Shortage = MAX(0, gross demand + min stock to keep − free stock).
          </p>
        </fieldset>

        <fieldset className="space-y-4 border-t border-dashed border-line pt-5">
          <legend className="eyebrow mb-1">Expiry &amp; status</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Nearest expiry date"
              htmlFor="m-expiry"
              error={errors.nearest_expiry_date}
              hint="Leave empty for items with no tracked expiry. Dates within 7 days trigger a warning."
            >
              <div className="flex items-center gap-2">
                <input
                  id="m-expiry"
                  type="date"
                  value={state.nearest_expiry_date}
                  onChange={(event) => update('nearest_expiry_date', event.target.value)}
                  className={inputClass('nearest_expiry_date')}
                  aria-invalid={Boolean(errors.nearest_expiry_date)}
                />
                {state.nearest_expiry_date && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => update('nearest_expiry_date', '')}
                  >
                    Clear
                  </button>
                )}
              </div>
            </Field>
            <div>
              <span className="field-label">Status</span>
              <label
                htmlFor="m-active"
                className="flex items-start gap-3 rounded-xl border border-line bg-paper/60 px-3.5 py-2.5 text-sm"
              >
                <input
                  id="m-active"
                  type="checkbox"
                  checked={state.is_active}
                  onChange={(event) => update('is_active', event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#0f2a22]"
                />
                <span>
                  <span className="block font-semibold text-ink">Active item</span>
                  <span className="block text-xs text-ink-soft">
                    Clear this to retire the item. Existing recipes keep their lines, and it stays in the ledger as inactive.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </fieldset>
      </form>
    </Drawer>
  );
}
