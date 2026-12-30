import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Calculator,
  ChevronDown,
  CircleCheck,
  CornerDownRight,
  FileText,
  LayoutGrid,
  Layers,
  Lock,
  Minus,
  NotebookPen,
  OctagonX,
  Plus,
  ReceiptText,
  Search,
  ShoppingBasket,
  Table2,
  TriangleExclamationPoint,
  UtensilsCrossed,
} from 'lucide-react';
import { buildSubRecipeCosts, costDish, type DishCosting, type MaterialBreakdownRow } from '../lib/costing';
import { fmtAed, fmtDate, fmtMoney, fmtPct, fmtQty, roundTo } from '../lib/format';
import { api } from '../lib/api';
import { buildDishCostingDocById, buildDishPurchaseRequestDoc, buildMasterReportDoc, exportDoc } from '../lib/exports';
import type { BootstrapData, Dish, RawMaterial, RoleKey, SubRecipe } from '../lib/types';
import { ROLE_LABELS } from '../lib/roles';
import { StatusBadge, StorageZone, SubRecipeBadge } from '../components/ui';
import SummaryStrip from '../components/SummaryStrip';
import { InfoTooltip } from '../components/InfoTooltip';
import ExportButtons from '../components/ExportButtons';

interface CostingDashboardProps {
  data: BootstrapData;
  onNavigate: (view: 'materials' | 'recipes') => void;
  role: RoleKey;
  actorName: string;
}

interface DishSummary {
  dish: Dish;
  cost: DishCosting;
}

const QUICK_TRAYS = [1, 2, 5, 10];
const MAX_TRAYS = 100_000;

function EmptyBlock({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: typeof Calculator;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-paper text-ink-soft">
        <Icon className="h-5 w-5" />
      </span>
      <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-ink-soft">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export default function CostingDashboard({ data, onNavigate, role, actorName }: CostingDashboardProps) {
  const { dishes, materials, subRecipes } = data;

  const materialsById = useMemo(() => new Map<number, RawMaterial>(materials.map((m) => [m.id, m])), [materials]);
  const subRecipesById = useMemo(() => new Map<number, SubRecipe>(subRecipes.map((s) => [s.id, s])), [subRecipes]);
  const subCosts = useMemo(() => buildSubRecipeCosts(subRecipes, materialsById), [subRecipes, materialsById]);

  const dishSummaries = useMemo<DishSummary[]>(
    () => dishes.map((dish) => ({ dish, cost: costDish(dish, 1, materialsById, subRecipesById, subCosts) })),
    [dishes, materialsById, subRecipesById, subCosts],
  );

  const [selectedDishId, setSelectedDishId] = useState<number | null>(dishes[0]?.id ?? null);
  const selectedDish = dishes.find((d) => d.id === selectedDishId) ?? dishes[0] ?? null;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const pickerRef = useRef<HTMLDivElement | null>(null);

  const [traysText, setTraysText] = useState('1');
  const [compact, setCompact] = useState(false);
  const [narrow, setNarrow] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : window.matchMedia('(max-width: 767px)').matches,
  );
  const [manualView, setManualView] = useState<'table' | 'cards' | null>(null);
  const viewMode: 'table' | 'cards' = manualView ?? (narrow ? 'cards' : 'table');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const onChange = () => setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  /* Quick selector in the top bar jumps to a dish. */
  useEffect(() => {
    const onFocusDish = (event: Event) => {
      const id = (event as CustomEvent<number>).detail;
      if (typeof id === 'number' && dishes.some((d) => d.id === id)) {
        setSelectedDishId(id);
        setPickerOpen(false);
      }
    };
    window.addEventListener('kitchenmrp:focus-dish', onFocusDish);
    return () => window.removeEventListener('kitchenmrp:focus-dish', onFocusDish);
  }, [dishes]);

  /* A new dish or tray count invalidates row selection and expanded cards. */
  useEffect(() => {
    setSelectedKeys(new Set());
    setExpandedCards(new Set());
  }, [selectedDishId, traysText]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) setPickerOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pickerOpen]);

  const normalizedTrays = traysText.trim().replace(',', '.');
  const traysValue = normalizedTrays === '' ? Number.NaN : Number(normalizedTrays);
  const traysValid = Number.isFinite(traysValue) && traysValue > 0 && traysValue <= MAX_TRAYS;
  const traysError = traysValid
    ? null
    : normalizedTrays === '' || traysValue <= 0
      ? 'Enter a number of trays greater than 0, for example 1.5.'
      : `Enter a tray count up to ${MAX_TRAYS.toLocaleString('en-US')}.`;

  const costing = useMemo(() => {
    if (!selectedDish || !traysValid) return null;
    return costDish(selectedDish, traysValue, materialsById, subRecipesById, subCosts);
  }, [selectedDish, traysValid, traysValue, materialsById, subRecipesById, subCosts]);

  const stepTrays = (delta: number) => {
    const base = traysValid ? traysValue : 1;
    const next = Math.min(MAX_TRAYS, Math.max(0.5, roundTo(base + delta, 2)));
    setTraysText(String(next));
  };

  const pickerFilter = pickerQuery.trim().toLowerCase();
  const filteredSummaries = dishSummaries.filter(({ dish }) => {
    if (!pickerFilter) return true;
    return (
      dish.name.toLowerCase().includes(pickerFilter) ||
      dish.code.toLowerCase().includes(pickerFilter) ||
      dish.category.toLowerCase().includes(pickerFilter)
    );
  });

  const sellingPrice = selectedDish?.selling_price_per_tray_aed ?? 0;
  const foodCostPct = costing?.foodCostPct ?? null;
  const overTarget = costing?.overTarget ?? false;
  const targetPct = costing?.targetFoodCostPct ?? selectedDish?.target_food_cost_pct ?? 0;
  const gaugeMax = foodCostPct !== null ? Math.max(targetPct * 1.5, foodCostPct * 1.15, 40) : 100;
  const gaugeFill = foodCostPct !== null ? Math.min(100, (foodCostPct / gaugeMax) * 100) : 0;
  const gaugeTarget = Math.min(100, (targetPct / gaugeMax) * 100);

  const reorderItems = costing?.reorderItems ?? 0;
  const hasValidDishCosting = Boolean(costing && selectedDish);

  const orderRows = useMemo<MaterialBreakdownRow[]>(
    () =>
      costing
        ? costing.rows.filter(
            (row): row is MaterialBreakdownRow =>
              row.kind === 'material' && row.stock.status === 'order-required' && row.stock.recommendedOrderPacks > 0,
          )
        : [],
    [costing],
  );

  /* Cost totals count each raw material once, even when several lines share it. */
  const selectedSummary = useMemo(() => {
    const seen = new Set<number>();
    let packs = 0;
    let cost = 0;
    let count = 0;
    for (const row of orderRows) {
      if (!selectedKeys.has(row.key) || seen.has(row.raw_material_id)) continue;
      seen.add(row.raw_material_id);
      count += 1;
      packs += row.stock.recommendedOrderPacks;
      cost += row.stock.orderCostAed;
    }
    return { count, packs, cost };
  }, [orderRows, selectedKeys]);

  const toggleRow = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleExpanded = (key: string) => {
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const generatePurchaseRequest = () => {
    if (!selectedDish || !traysValid || selectedSummary.count === 0) return;
    const doc = buildDishPurchaseRequestDoc(data, selectedDish, traysValue, Array.from(selectedKeys), { name: actorName, role });
    exportDoc(doc, 'pdf');
  };

  const priceLockReason =
    role === 'admin'
      ? null
      : `${ROLE_LABELS[role]} role cannot edit master prices. Ask an Admin / Cost Controller to change unit prices.`;

  const summaryItems = [
    {
      label: 'Cost / Tray',
      value: costing ? `${fmtMoney(costing.costPerTrayAed)} AED` : '—',
      sub: selectedDish ? selectedDish.name : 'Pick a dish',
      tour: 'cost-per-tray',
    },
    {
      label: 'Batch Total',
      value: costing ? `${fmtMoney(costing.totalBatchCostAed)} AED` : '—',
      sub: traysValid ? `${fmtQty(traysValue)} ${traysValue === 1 ? 'tray' : 'trays'}` : 'Enter trays',
    },
    {
      label: 'Food Cost % vs Target',
      value: foodCostPct !== null ? fmtPct(foodCostPct) : '—',
      sub: `Target ${fmtPct(targetPct)}`,
      tone: (overTarget ? 'danger' : 'good') as 'danger' | 'good',
    },
    {
      label: 'Items to Order',
      value: costing ? String(reorderItems) : '—',
      sub: costing ? `${costing.reorderPacks} ${costing.reorderPacks === 1 ? 'pack' : 'packs'}` : undefined,
      tone: (reorderItems > 0 ? 'warn' : 'good') as 'warn' | 'good',
    },
    {
      label: 'Est. PO Cost (AED)',
      value: costing ? fmtMoney(costing.reorderValueAed) : '—',
      sub: 'For this batch',
      tone: ((costing?.reorderValueAed ?? 0) > 0 ? 'warn' : 'default') as 'warn' | 'default',
    },
  ];

  const formatDelta = (value: number) => `${fmtPct(Math.abs(value))} pts`;

  return (
    <div className={`space-y-4 sm:space-y-5 ${compact ? 'density-compact' : ''}`}>
      <SummaryStrip items={summaryItems} />

      {/* Control deck: dish picker + tray scaling */}
      <section className="card p-4 sm:p-5" aria-label="Dish and tray selection">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-7">
          <div className="min-w-0">
            <label className="field-label" htmlFor="dish-picker-button">
              Dish
            </label>
            <div className="relative" ref={pickerRef}>
              <button
                id="dish-picker-button"
                type="button"
                onClick={() => {
                  setPickerOpen((open) => !open);
                  setPickerQuery('');
                }}
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-line-strong bg-white px-3.5 py-2.5 text-left transition hover:border-pine-700/60 focus:border-pine-700 focus:ring-2 focus:ring-pine-700/15 focus:outline-none"
              >
                {selectedDish ? (
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="code-chip shrink-0">{selectedDish.code}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-display text-[15px] leading-tight font-semibold text-ink">
                        {selectedDish.name}
                      </span>
                      <span className="mt-0.5 block truncate text-[11.5px] text-ink-faint">
                        {selectedDish.category} · {selectedDish.items.length} recipe lines
                      </span>
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-ink-faint">No dishes in the ledger yet</span>
                )}
                <ChevronDown className={`h-4 w-4 shrink-0 text-ink-faint transition ${pickerOpen ? 'rotate-180' : ''}`} />
              </button>

              {pickerOpen && (
                <div className="absolute inset-x-0 z-40 mt-2 overflow-hidden rounded-2xl border border-line bg-white shadow-pop">
                  <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
                    <Search className="h-4 w-4 shrink-0 text-ink-faint" />
                    <input
                      autoFocus
                      value={pickerQuery}
                      onChange={(event) => setPickerQuery(event.target.value)}
                      placeholder="Search by dish name, code or category…"
                      aria-label="Search dishes"
                      className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:font-normal placeholder:text-ink-faint/70"
                    />
                    {pickerQuery && (
                      <button
                        type="button"
                        onClick={() => setPickerQuery('')}
                        className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-ink-faint hover:bg-paper hover:text-ink"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {filteredSummaries.length > 0 ? (
                    <ul role="listbox" aria-label="Dishes" className="scroll-slim max-h-[320px] space-y-0.5 overflow-y-auto p-1.5">
                      {filteredSummaries.map(({ dish, cost }) => {
                        const active = dish.id === selectedDish?.id;
                        return (
                          <li key={dish.id} role="option" aria-selected={active}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDishId(dish.id);
                                setPickerOpen(false);
                              }}
                              className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition ${
                                active ? 'bg-paper' : 'hover:bg-paper/70'
                              }`}
                            >
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-2">
                                  <span className="truncate text-sm font-semibold text-ink">{dish.name}</span>
                                  {cost.overTarget && (
                                    <span className="shrink-0 rounded-full bg-tomato px-1.5 py-px text-[9.5px] font-bold tracking-wide text-white uppercase">
                                      Over target
                                    </span>
                                  )}
                                </span>
                                <span className="mt-0.5 block truncate text-[11.5px] text-ink-faint">
                                  {dish.code} · {dish.category}
                                </span>
                              </span>
                              <span className="shrink-0 text-right">
                                <span className="block text-[13px] font-semibold text-ink tabular-nums">
                                  {fmtMoney(cost.costPerTrayAed)}
                                </span>
                                <span className="block text-[11px] text-ink-faint tabular-nums">
                                  {cost.foodCostPct !== null ? `${fmtPct(cost.foodCostPct)} food cost` : 'No selling price'}
                                </span>
                              </span>
                              {active && <BadgeCheck className="h-4 w-4 shrink-0 text-leaf" />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="px-4 py-7 text-center text-sm text-ink-faint">
                      No dish matches “{pickerQuery.trim()}”.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="min-w-0">
            <label className="field-label inline-flex flex-wrap items-center gap-1.5" htmlFor="tray-count">
              Number of serving trays
              <InfoTooltip
                label="About tray count"
                text="How many serving trays to cook. Every ingredient quantity scales from this number. Decimals like 1.5 are allowed; zero and negative values are blocked."
              />
            </label>
            <div className="flex flex-wrap items-center gap-2" data-tour="tray-count">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  onClick={() => stepTrays(-0.5)}
                  disabled={traysValid && traysValue <= 0.5}
                  aria-label="Decrease trays by 0.5"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  id="tray-count"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={traysText}
                  onChange={(event) => setTraysText(event.target.value)}
                  onFocus={(event) => event.target.select()}
                  aria-invalid={!traysValid}
                  aria-describedby="tray-count-hint"
                  className={`field-input w-[92px] text-center font-display text-base font-semibold tabular-nums ${
                    traysValid ? '' : 'field-input-error'
                  }`}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  onClick={() => stepTrays(0.5)}
                  disabled={traysValid && traysValue >= MAX_TRAYS}
                  aria-label="Increase trays by 0.5"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <span className="text-xs font-semibold text-ink-soft">trays</span>
              <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="hidden text-[11px] font-medium text-ink-faint sm:inline">Quick set</span>
                {QUICK_TRAYS.map((count) => {
                  const active = traysValid && traysValue === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setTraysText(String(count))}
                      className={`rounded-lg border px-2 py-1 text-[11.5px] font-bold tabular-nums transition ${
                        active
                          ? 'border-pine-900 bg-pine-900 text-white'
                          : 'border-line-strong bg-white text-ink-soft hover:bg-paper'
                      }`}
                    >
                      {count}
                    </button>
                  );
                })}
              </div>
            </div>
            {traysError ? (
              <p id="tray-count-hint" className="field-error" role="alert">
                {traysError}
              </p>
            ) : (
              <p id="tray-count-hint" className="field-hint">
                Decimals are allowed for half and part trays, for example 1.5 or 12.25.
              </p>
            )}
          </div>
        </div>

        {selectedDish && (
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-dashed border-line pt-3.5 text-xs text-ink-soft">
            <span>
              Selling price <span className="font-semibold text-ink tabular-nums">{fmtAed(selectedDish.selling_price_per_tray_aed)}</span> per tray
            </span>
            <span>
              Target food cost <span className="font-semibold text-ink tabular-nums">{fmtPct(selectedDish.target_food_cost_pct)}</span>
            </span>
            {hasValidDishCosting && costing && (
              <span>
                <span className="font-semibold text-ink tabular-nums">{costing.materialCount}</span> raw materials
                {costing.subRecipeCount > 0 && (
                  <>
                    {' · '}
                    <span className="font-semibold text-ink tabular-nums">{costing.subRecipeCount}</span> sub-recipe
                    {costing.subRecipeCount === 1 ? '' : 's'} expanded
                  </>
                )}
              </span>
            )}
            <button
              type="button"
              onClick={() => onNavigate('materials')}
              className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-pine-700 hover:text-pine-900"
            >
              Update prices or stock <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* One-click exports: dish costing sheet + master inventory and audit report */}
      <section className="card flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3.5 sm:px-5" aria-label="Exports">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <span className="text-[11px] font-bold tracking-[0.14em] text-ink-faint uppercase">Export</span>
          <span className="text-[12.5px] font-medium text-ink">Dish Tray Costing Sheet</span>
          {selectedDish && traysValid && (
            <span className="hidden text-[11.5px] text-ink-faint sm:inline">
              {selectedDish.code} · {fmtQty(traysValue)} {traysValue === 1 ? 'tray' : 'trays'}
            </span>
          )}
          <ExportButtons
            label={selectedDish ? `${selectedDish.code} costing sheet` : 'Dish costing sheet'}
            disabled={!selectedDish || !traysValid}
            build={() => {
              if (!selectedDish || !traysValid) throw new Error('Select a dish and a valid tray count first.');
              return buildDishCostingDocById(data, selectedDish, traysValue);
            }}
          />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2.5 border-t border-dashed border-line pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
          <span className="text-[12.5px] font-medium text-ink">Master Inventory &amp; Audit Log Report</span>
          <ExportButtons
            label="master inventory and audit report"
            build={async () => {
              const audit = await api.auditLog({ limit: 2000 });
              return buildMasterReportDoc(data, audit.rows, { name: actorName, role });
            }}
          />
        </div>
      </section>

      {/* KPI cards */}
      <section className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4" aria-label="Costing summary">
        {/* Cost per tray */}
        <article className="card min-w-0 p-3.5 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <p className="eyebrow">
              <InfoTooltip text="Total food cost of one tray: each ingredient's gross quantity × unit price (sub-recipes expanded), live from the current ledger. Add a selling price to see gross profit.">
                Cost Per Tray (AED)
              </InfoTooltip>
            </p>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-paper text-ink-soft">
              <ReceiptText className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 flex items-baseline gap-1.5">
            <span className="font-display text-[22px] leading-none font-semibold tracking-tight text-ink tabular-nums sm:text-[30px]">
              {costing ? fmtMoney(costing.costPerTrayAed) : '—'}
            </span>
            <span className="text-xs font-bold text-ink-faint">AED</span>
          </p>
          <p className="mt-3 text-xs text-ink-soft">
            {costing ? (
              costing.grossProfitPerTrayAed !== null ? (
                <>
                  Selling {fmtAed(sellingPrice)} · gross profit{' '}
                  <span className="font-semibold text-leaf-dark">{fmtAed(costing.grossProfitPerTrayAed)}</span> per tray
                </>
              ) : (
                'Add a selling price in the Recipe Builder to see gross profit.'
              )
            ) : (
              'Waiting for a valid tray count.'
            )}
          </p>
        </article>

        {/* Total batch cost */}
        <article className="card min-w-0 p-3.5 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <p className="eyebrow">Total Batch Cost (AED)</p>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-paper text-ink-soft">
              <Layers className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 flex items-baseline gap-1.5">
            <span className="font-display text-[22px] leading-none font-semibold tracking-tight text-ink tabular-nums sm:text-[30px]">
              {costing ? fmtMoney(costing.totalBatchCostAed) : '—'}
            </span>
            <span className="text-xs font-bold text-ink-faint">AED</span>
          </p>
          <p className="mt-3 text-xs text-ink-soft">
            {costing ? (
              <>
                <span className="font-semibold text-ink tabular-nums">{fmtQty(traysValue)}</span>{' '}
                {traysValue === 1 ? 'tray' : 'trays'} ×{' '}
                <span className="font-semibold text-ink tabular-nums">{fmtAed(costing.costPerTrayAed)}</span> per tray
              </>
            ) : (
              'Waiting for a valid tray count.'
            )}
          </p>
        </article>

        {/* Food cost % vs target */}
        <article className={`card min-w-0 p-3.5 sm:p-5 ${overTarget ? 'border-tomato-line bg-tomato-soft/75' : ''}`}>
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <p className={`eyebrow ${overTarget ? 'text-tomato-dark' : ''}`}>Food Cost % vs. Target</p>
            {costing && foodCostPct !== null && (
              <InfoTooltip text="Food cost % = Cost Per Tray ÷ selling price. A red 'Over target' badge means the dish costs more than its target percentage; adjust the portion or the selling price.">
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[10px] font-bold tracking-wide uppercase ${
                    overTarget ? 'bg-tomato text-white' : 'bg-leaf-soft text-leaf-dark ring-1 ring-leaf-line'
                  }`}
                >
                  {overTarget ? <OctagonX className="h-3 w-3" strokeWidth={2.5} /> : <CircleCheck className="h-3 w-3" strokeWidth={2.5} />}
                  {overTarget ? 'Over target' : 'On target'}
                </span>
              </InfoTooltip>
            )}
            {!costing && (
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-paper text-ink-soft">
                <Calculator className="h-4 w-4" />
              </span>
            )}
          </div>
          <p className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span
              className={`font-display text-[22px] leading-none font-semibold tracking-tight tabular-nums sm:text-[30px] ${
                overTarget ? 'text-tomato-dark' : 'text-ink'
              }`}
            >
              {foodCostPct !== null ? fmtPct(foodCostPct) : '—'}
            </span>
            {costing && (
              <span className={`text-xs font-semibold ${overTarget ? 'text-tomato-dark' : 'text-ink-soft'}`}>
                vs target {fmtPct(targetPct)}
              </span>
            )}
          </p>
          {costing && foodCostPct !== null && costing.variancePts !== null ? (
            <>
              <div className="relative mt-3 h-1.5 w-full">
                <div className={`absolute inset-0 rounded-full ${overTarget ? 'bg-white/85' : 'bg-paper-deep'}`} />
                <div
                  className={`absolute inset-y-0 left-0 rounded-full ${overTarget ? 'bg-tomato' : 'bg-leaf'}`}
                  style={{ width: `${gaugeFill}%` }}
                />
                <div
                  className="absolute -top-1 -bottom-1 w-[2px] rounded-full bg-pine-900"
                  style={{ left: `calc(${gaugeTarget}% - 1px)` }}
                  title={`Target ${fmtPct(targetPct)}`}
                />
              </div>
              <p className={`mt-2.5 text-xs font-semibold ${overTarget ? 'text-tomato-dark' : 'text-leaf-dark'}`}>
                {overTarget
                  ? `${formatDelta(costing.variancePts)} over target — review portion cost or selling price.`
                  : costing.variancePts < 0
                    ? `${formatDelta(costing.variancePts)} under target. Target marker sits at ${fmtPct(targetPct)}.`
                    : `Exactly on the ${fmtPct(targetPct)} target.`}
              </p>
            </>
          ) : (
            <p className="mt-3 text-xs text-ink-soft">
              {costing ? 'Add a selling price per tray to compare food cost with the target.' : 'Waiting for a valid tray count.'}
            </p>
          )}
        </article>

        {/* Items requiring reorder */}
        <article className="card min-w-0 p-3.5 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <p className="eyebrow">Items Requiring Reorder</p>
            {costing ? (
              reorderItems > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-saffron-soft px-2 py-1 text-[10px] font-bold tracking-wide text-saffron-dark uppercase ring-1 ring-saffron-line">
                  <TriangleExclamationPoint className="h-3 w-3" strokeWidth={2.5} />
                  Reorder
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-leaf-soft px-2 py-1 text-[10px] font-bold tracking-wide text-leaf-dark uppercase ring-1 ring-leaf-line">
                  <CircleCheck className="h-3 w-3" strokeWidth={2.5} />
                  All covered
                </span>
              )
            ) : (
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-paper text-ink-soft">
                <ShoppingBasket className="h-4 w-4" />
              </span>
            )}
          </div>
          <p className="mt-3 flex items-baseline gap-2">
            <span className="font-display text-[22px] leading-none font-semibold tracking-tight text-ink tabular-nums sm:text-[30px]">
              {costing ? reorderItems : '—'}
            </span>
            <span className="text-xs font-semibold text-ink-soft">
              {reorderItems === 1 ? 'item needs ordering' : 'items need ordering'}
            </span>
          </p>
          <p className="mt-3 text-xs text-ink-soft">
            {costing ? (
              reorderItems > 0 ? (
                <>
                  <span className="font-semibold text-ink tabular-nums">{costing.reorderPacks}</span>{' '}
                  {costing.reorderPacks === 1 ? 'pack' : 'packs'} to buy · estimated{' '}
                  <span className="font-semibold text-ink tabular-nums">{fmtAed(costing.reorderValueAed)}</span> for this batch
                </>
              ) : (
                'Free stock covers every demand line plus its par level. No purchase is needed for this batch.'
              )
            ) : (
              'Waiting for a valid tray count.'
            )}
          </p>
        </article>
      </section>

      {/* Breakdown table */}
      <section className="card overflow-hidden" aria-label="Cost and procurement breakdown">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-ink">Cost &amp; procurement breakdown</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-ink-soft">
              {selectedDish && costing ? (
                <>
                  {fmtQty(traysValue)} {traysValue === 1 ? 'tray' : 'trays'} of {selectedDish.name}. Quantities in stock columns are flat{' '}
                  {costing.stockChecks.length > 0 ? 'kg / L / pcs' : 'base units'}; stock cover combines every line that uses the same raw material.
                </>
              ) : (
                'Line cost, edible yield and stock cover for every raw material in this dish.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden flex-wrap items-center gap-1.5 xl:flex">
              <StatusBadge status="in-stock" size="sm" />
              <StatusBadge status="below-par" size="sm" />
              <StatusBadge status="order-required" size="sm" />
              <SubRecipeBadge size="sm" />
            </div>
            {/* Row density (desktop table) */}
            <div className="inline-flex rounded-md border border-line-strong bg-white p-0.5" role="group" aria-label="Row density">
              <button
                type="button"
                onClick={() => setCompact(false)}
                aria-pressed={!compact}
                className={`rounded px-2 py-1 text-[11px] font-semibold transition ${!compact ? 'bg-[#1e293b] text-white' : 'text-ink-soft hover:bg-paper'}`}
              >
                Comfortable
              </button>
              <button
                type="button"
                onClick={() => setCompact(true)}
                aria-pressed={compact}
                className={`rounded px-2 py-1 text-[11px] font-semibold transition ${compact ? 'bg-[#1e293b] text-white' : 'text-ink-soft hover:bg-paper'}`}
              >
                Compact
              </button>
            </div>
            {/* Table / Cards view */}
            <div className="inline-flex rounded-md border border-line-strong bg-white p-0.5" role="group" aria-label="Grid view">
              <button
                type="button"
                onClick={() => setManualView('table')}
                aria-pressed={viewMode === 'table'}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold transition ${viewMode === 'table' ? 'bg-[#1e293b] text-white' : 'text-ink-soft hover:bg-paper'}`}
              >
                <Table2 className="h-3.5 w-3.5" aria-hidden="true" /> Table
              </button>
              <button
                type="button"
                onClick={() => setManualView('cards')}
                aria-pressed={viewMode === 'cards'}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold transition ${viewMode === 'cards' ? 'bg-[#1e293b] text-white' : 'text-ink-soft hover:bg-paper'}`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" /> Cards
              </button>
            </div>
          </div>
        </div>

        {!selectedDish ? (
          <EmptyBlock
            icon={UtensilsCrossed}
            title="No dishes in the ledger yet"
            body="Create your first dish in the Recipe Builder. When you add raw materials and trays, its cost and reorder list appear here."
            action={
              <button type="button" className="btn btn-primary" onClick={() => onNavigate('recipes')}>
                Open Recipe Builder <ArrowRight className="h-4 w-4" />
              </button>
            }
          />
        ) : !traysValid ? (
          <EmptyBlock
            icon={Calculator}
            title="Tray count needs a number"
            body="Enter a positive number of serving trays in the box above (for example 1.5) to calculate cost, yield and stock cover."
          />
        ) : selectedDish.items.length === 0 ? (
          <EmptyBlock
            icon={NotebookPen}
            title="This dish has no ingredient lines"
            body={`${selectedDish.name} has no raw materials or sub-recipes yet. Add lines in the Recipe Builder, then come back to cost it.`}
            action={
              <button type="button" className="btn btn-primary" onClick={() => onNavigate('recipes')}>
                Edit this dish <ArrowRight className="h-4 w-4" />
              </button>
            }
          />
        ) : (
          costing && (
            <>
              {orderRows.length > 0 && (
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-[#fffbeb] px-4 py-2.5 sm:px-5"
                  role="region"
                  aria-label="Batch purchase request actions"
                >
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                    <ShoppingBasket className="h-4 w-4 text-[#b45309]" aria-hidden="true" />
                    {orderRows.length} Order Required {orderRows.length === 1 ? 'line' : 'lines'}
                  </span>
                  <span className="text-[11.5px] text-ink-soft tabular-nums">
                    {selectedSummary.count} selected · {selectedSummary.packs} {selectedSummary.packs === 1 ? 'pack' : 'packs'} · Est.{' '}
                    <span className="font-semibold text-ink">{fmtAed(selectedSummary.cost)}</span>
                  </span>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm min-h-[36px]"
                      onClick={() => setSelectedKeys(new Set(orderRows.map((row) => row.key)))}
                      disabled={orderRows.every((row) => selectedKeys.has(row.key))}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm min-h-[36px]"
                      onClick={() => setSelectedKeys(new Set())}
                      disabled={selectedKeys.size === 0}
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      className="btn btn-accent btn-sm min-h-[36px]"
                      onClick={generatePurchaseRequest}
                      disabled={selectedSummary.count === 0}
                    >
                      <FileText className="h-4 w-4" aria-hidden="true" /> Generate Supplier PR
                    </button>
                  </div>
                </div>
              )}

              {viewMode === 'cards' ? (
                <div className="divide-y divide-line" data-tour="cost-table">
                  {costing.rows.map((row) => {
                    const expanded = expandedCards.has(row.key);

                    if (row.kind === 'subrecipe') {
                      return (
                        <article key={row.key} className="min-w-0 border-l-2 border-harbor/50 bg-[#f2f5fa] px-4 py-3">
                          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="code-chip">{row.itemCode}</span>
                                <span className="text-[13px] font-semibold text-ink">{row.name}</span>
                                <SubRecipeBadge size="sm" />
                              </div>
                              <p className="mt-1 text-[11.5px] leading-snug text-ink-soft">
                                {row.componentCount} raw materials expanded below. Cost scales from the finished batch.
                              </p>
                            </div>
                            <span className="shrink-0 font-mono text-[13px] font-semibold text-ink tabular-nums">
                              {fmtMoney(row.lineCostAed)}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11.5px] text-ink-soft tabular-nums">
                            Needed <span className="font-semibold text-ink">{fmtQty(row.requiredQty, 4)} {row.outputUom}</span> · unit cost{' '}
                            {fmtMoney(row.unitCostAed)}/{row.outputUom}
                          </p>
                        </article>
                      );
                    }

                    const isComponent = row.parentSubRecipeId !== null;
                    const parentSub = isComponent && row.parentSubRecipeId !== null ? subRecipesById.get(row.parentSubRecipeId) : null;
                    const shared = row.stock.demandLineCount > 1;
                    const isOrderRow = row.stock.status === 'order-required' && row.stock.recommendedOrderPacks > 0;
                    const selected = selectedKeys.has(row.key);

                    return (
                      <article key={row.key} className={`min-w-0 px-4 py-3 ${selected ? 'bg-harbor-soft/40' : isComponent ? 'bg-[#f8fafc]' : 'bg-white'}`}>
                        <div className="flex items-start gap-2">
                          {isOrderRow ? (
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleRow(row.key)}
                              aria-label={`Select ${row.name} for supplier purchase request`}
                              className="mt-0.5 h-5 w-5 shrink-0 accent-[#3b4c7a]"
                            />
                          ) : isComponent ? (
                            <CornerDownRight className="mt-1 h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
                          ) : null}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="code-chip">{row.itemCode}</span>
                              <span className={`text-[13px] leading-snug font-semibold ${isComponent ? 'text-ink-soft' : 'text-ink'}`}>{row.name}</span>
                              {!row.isActive && (
                                <span className="rounded bg-paper-deep px-1 py-px text-[9.5px] font-bold tracking-wide text-ink-faint uppercase">Inactive</span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <StorageZone zone={row.storageLocation} />
                              <StatusBadge status={row.stock.status} size="sm" />
                            </div>
                            {parentSub && (
                              <p className="mt-1 text-[11px] leading-snug text-ink-faint">component of {parentSub.name}</p>
                            )}
                            {shared && (
                              <p className="mt-1 text-[11px] leading-snug font-semibold text-[#b45309]">
                                Stock check combines {row.stock.demandLineCount} lines
                              </p>
                            )}
                          </div>
                        </div>

                        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 rounded-md border border-line bg-paper/70 px-3 py-2">
                          <div className="min-w-0">
                            <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">Gross Req</dt>
                            <dd className="truncate font-mono text-[12.5px] font-semibold text-ink tabular-nums">
                              {fmtQty(row.grossRequiredQty, 4)} {row.baseUom}
                            </dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">Free Stock</dt>
                            <dd className="truncate font-mono text-[12.5px] font-semibold text-ink tabular-nums">
                              {fmtQty(row.stock.freeAvailableStock, 3)} {row.baseUom}
                            </dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">To Order (Packs)</dt>
                            <dd className="truncate font-mono text-[12.5px] font-semibold text-ink tabular-nums">
                              {row.stock.recommendedOrderPacks > 0 ? (
                                <>
                                  {row.stock.recommendedOrderPacks}{' '}
                                  <span className="text-[10.5px] font-normal text-ink-faint">
                                    ({fmtQty(row.stock.roundedOrderQty, 3)} {row.baseUom})
                                  </span>
                                </>
                              ) : (
                                <span className="text-ink-faint">0</span>
                              )}
                            </dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">Line Cost AED</dt>
                            <dd className="truncate font-mono text-[12.5px] font-semibold text-ink tabular-nums">{fmtMoney(row.lineCostAed)}</dd>
                          </div>
                        </dl>

                        <button
                          type="button"
                          onClick={() => toggleExpanded(row.key)}
                          aria-expanded={expanded}
                          className="mt-2 inline-flex min-h-[36px] items-center gap-1 text-[12px] font-semibold text-harbor"
                        >
                          {expanded ? 'Hide unit price, yield, par & expiry' : 'Unit price, yield, par & expiry'}
                          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                        </button>

                        {expanded && (
                          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-dashed border-line pt-2 text-[12px]">
                            <div className="min-w-0">
                              <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">Unit Price (AED/{row.baseUom})</dt>
                              <dd className="font-mono font-semibold text-ink tabular-nums">{fmtMoney(row.unitPriceAed)}</dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">Yield %</dt>
                              <dd className="font-mono font-semibold text-ink tabular-nums">{fmtQty(row.yieldPct, 1)}%</dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">Min Par</dt>
                              <dd className="font-mono font-semibold text-ink tabular-nums">
                                {fmtQty(row.stock.minStockKeep, 3)} {row.baseUom}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-[10px] font-bold tracking-wide text-ink-faint uppercase">Expiry Date</dt>
                              <dd className={`font-mono font-semibold tabular-nums ${row.expiryDate ? 'text-ink' : 'text-ink-faint'}`}>
                                {row.expiryDate ? fmtDate(row.expiryDate) : 'No expiry'}
                              </dd>
                            </div>
                          </dl>
                        )}
                      </article>
                    );
                  })}
                  <div className="flex items-center justify-between gap-3 bg-paper/70 px-4 py-3">
                    <span className="text-[12px] font-semibold text-ink">Batch total · {fmtQty(traysValue)} {traysValue === 1 ? 'tray' : 'trays'}</span>
                    <span className="font-mono text-[15px] font-semibold text-ink tabular-nums">{fmtMoney(costing.totalBatchCostAed)}</span>
                  </div>
                </div>
              ) : (
              <div className="scroll-slim max-h-[calc(100dvh/var(--pz,1)_-_11.5rem)] overflow-auto" data-tour="cost-table">
                <table className="w-full border-collapse text-left" aria-label="Cost and procurement breakdown by item">
                  <thead>
                    <tr className="border-b border-line bg-[#eef2f6]">
                      <th scope="col" className="th sticky top-0 left-0 z-30 w-[112px] min-w-[112px] max-w-[112px] bg-[#eef2f6]">
                        <InfoTooltip text="Internal item code from the raw materials ledger. Use it on supplier orders and delivery notes.">
                          Item Code
                        </InfoTooltip>
                      </th>
                      <th
                        scope="col"
                        className="th sticky top-0 left-[112px] z-30 w-[238px] min-w-[238px] max-w-[238px] border-r border-line bg-[#eef2f6]"
                      >
                        <InfoTooltip text="Raw material name. Sub-recipes appear in amber with their raw components expanded below.">
                          Item Name
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Where the item is stored (Chiller, Freezer or Dry Store) so the picker pulls from the right place.">
                          Storage Zone
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Base unit used to hold and buy stock: kg, L or pcs. Recipe lines in g or ml are converted to this unit.">
                          UOM
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <span className="inline-flex items-center gap-1">
                          <InfoTooltip text="Live purchase price per base unit for the material. Only an Admin / Cost Controller can change prices.">
                            Unit Price (AED)
                          </InfoTooltip>
                          {priceLockReason && (
                            <InfoTooltip text={priceLockReason}>
                              <span
                                className="inline-flex cursor-help items-center text-ink-faint"
                                aria-label={priceLockReason}
                                tabIndex={0}
                              >
                                <Lock className="h-3 w-3" aria-hidden="true" />
                              </span>
                            </InfoTooltip>
                          )}
                        </span>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Edible quantity needed for one tray after sub-recipe expansion, before edible yield loss.">
                          Net Qty/Tray
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Share of the purchased weight that is edible (strictly above 1% and up to 100%). Gross Required Qty divides by this yield.">
                          Yield %
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="As-purchased quantity needed: Net Qty ÷ (Yield % ÷ 100). This is what the kitchen must pull from stock.">
                          Gross Required Qty
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Stock On Hand minus stock reserved on confirmed events. Free stock is what this dish can still use.">
                          Free Stock Available
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Par level (safety buffer) that must stay on the shelf. It is added to the need before free stock is subtracted.">
                          Min Stock to Keep
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Gross Required Qty + Min Stock to Keep − Free Stock Available. Zero means stock covers the dish and the par level.">
                          Net Shortage
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Net Shortage ÷ Purchase Pack Size, rounded up to whole packs, because suppliers sell sealed packs only.">
                          Rounded Order Qty
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th-num sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Cost of this line for the tray count: gross quantity × unit price, or sub-recipe batch cost × batches needed.">
                          Line Cost (AED)
                        </InfoTooltip>
                      </th>
                      <th scope="col" className="th sticky top-0 z-20 bg-[#eef2f6]">
                        <InfoTooltip text="Stock cover for the line: Covered, Near par or Reorder required.">
                          Status
                        </InfoTooltip>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {costing.rows.map((row) => {
                      if (row.kind === 'subrecipe') {
                        return (
                          <tr key={row.key} className="border-b border-line/80 bg-[#f2f5fa]">
                            <td className="td sticky left-0 z-10 w-[112px] min-w-[112px] max-w-[112px] bg-[#f2f5fa]">
                              <span className="inline-flex items-center rounded-md bg-harbor-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-tight text-harbor">
                                {row.itemCode}
                              </span>
                            </td>
                            <td className="sticky left-[112px] z-10 w-[238px] min-w-[238px] max-w-[238px] border-r border-line bg-[#f2f5fa] px-3 py-2.5 align-top text-[13px] whitespace-normal">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-ink">{row.name}</span>
                                <SubRecipeBadge size="sm" />
                              </div>
                              <p className="mt-0.5 text-[11px] leading-snug text-ink-soft">
                                {row.componentCount} raw materials expanded below. Cost scales from the finished batch.
                              </p>
                            </td>
                            <td className="td text-ink-faint">—</td>
                            <td className="td font-medium text-ink-soft">{row.outputUom}</td>
                            <td className="td-num">
                              <span className="font-medium text-harbor">{fmtMoney(row.unitCostAed)}</span>
                              <span className="text-[11px] text-ink-faint"> /{row.outputUom}</span>
                            </td>
                            <td className="td-num font-medium text-ink">
                              {fmtQty(row.netQtyPerTray, 5)} {row.inputUom}
                            </td>
                            <td className="td-num text-ink-faint">—</td>
                            <td className="td-num">
                              <span className="font-semibold text-ink">
                                {fmtQty(row.requiredQty, 4)} {row.outputUom}
                              </span>
                              <span className="block text-[10.5px] text-ink-faint">finished sub-recipe needed</span>
                            </td>
                            <td className="td-num text-ink-faint">—</td>
                            <td className="td-num text-ink-faint">—</td>
                            <td className="td-num text-ink-faint">—</td>
                            <td className="td-num text-ink-faint">—</td>
                            <td className="td-num font-semibold text-ink">{fmtMoney(row.lineCostAed)}</td>
                            <td className="td">
                              <SubRecipeBadge size="sm" />
                            </td>
                          </tr>
                        );
                      }

                      const isComponent = row.parentSubRecipeId !== null;
                      const parentSub = isComponent && row.parentSubRecipeId !== null ? subRecipesById.get(row.parentSubRecipeId) : null;
                      const shared = row.stock.demandLineCount > 1;
                      const rowBase = isComponent ? 'bg-[#f8fafc]' : 'bg-white';
                      const rowHover = isComponent ? 'group-hover:bg-[#f1f5f9]' : 'group-hover:bg-[#f8fafc]';
                      const stickyBase = `${rowBase} ${rowHover}`;
                      const shortage = row.stock.exactNetShortage;
                      const packs = row.stock.recommendedOrderPacks;
                      const isOrderRow = row.stock.status === 'order-required' && packs > 0;
                      const isSelected = selectedKeys.has(row.key);

                      return (
                        <tr key={row.key} className={`group border-b border-line/70 ${isSelected ? 'bg-harbor-soft/40' : rowBase}`}>
                          <td className={`td sticky left-0 z-10 w-[112px] min-w-[112px] max-w-[112px] ${isSelected ? 'bg-harbor-soft/40' : stickyBase}`}>
                            <div className="flex items-center gap-1.5">
                              {isOrderRow ? (
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleRow(row.key)}
                                  aria-label={`Select ${row.name} for supplier purchase request`}
                                  className="h-4 w-4 shrink-0 cursor-pointer accent-[#3b4c7a]"
                                />
                              ) : (
                                <span className="inline-block h-4 w-4 shrink-0" aria-hidden="true" />
                              )}
                              <span className="code-chip">{row.itemCode}</span>
                            </div>
                          </td>
                          <td
                            className={`sticky left-[112px] z-10 w-[238px] min-w-[238px] max-w-[238px] border-r border-line px-3 py-2.5 align-top text-[13px] whitespace-normal ${isSelected ? 'bg-harbor-soft/40' : stickyBase}`}
                          >
                            <div className="flex items-start gap-1.5">
                              {isComponent && <CornerDownRight className="mt-[3px] h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />}
                              <div className="min-w-0">
                                <p className="leading-snug font-semibold text-ink">
                                  <span className={isComponent ? 'font-medium text-ink-soft' : ''}>{row.name}</span>
                                  {!row.isActive && (
                                    <span className="ml-1.5 rounded bg-paper-deep px-1 py-px align-middle text-[9.5px] font-bold tracking-wide text-ink-faint uppercase">
                                      Inactive
                                    </span>
                                  )}
                                </p>
                                {parentSub && (
                                  <p className="mt-0.5 text-[11px] leading-snug text-ink-faint">
                                    component of {parentSub.name} · {row.netQtyPerTray > 0 ? 'per tray qty from batch scale' : ''}
                                  </p>
                                )}
                                {shared && (
                                  <p className="mt-0.5 text-[11px] leading-snug font-semibold text-saffron-dark">
                                    Stock check combines {row.stock.demandLineCount} lines
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="td">
                            <StorageZone zone={row.storageLocation} />
                          </td>
                          <td className="td font-medium text-ink-soft">{row.baseUom}</td>
                          <td className="td-num font-medium text-ink">{fmtMoney(row.unitPriceAed)}</td>
                          <td className="td-num font-medium text-ink">
                            {fmtQty(row.netQtyPerTray, 5)} <span className="text-[11px] font-normal text-ink-faint">{row.inputUom}</span>
                          </td>
                          <td className={`td-num ${row.yieldPct < 100 ? 'font-medium text-ink' : 'text-ink-faint'}`}>
                            {fmtQty(row.yieldPct, 1)}%
                          </td>
                          <td className="td-num">
                            <span className="font-medium text-ink">
                              {fmtQty(row.grossRequiredQty, 4)} {row.baseUom}
                            </span>
                            {shared && (
                              <span className="block text-[10.5px] font-semibold text-saffron-dark">
                                All lines: {fmtQty(row.stock.grossRequiredQty, 4)} {row.baseUom}
                              </span>
                            )}
                          </td>
                          <td className="td-num font-medium text-ink">
                            {fmtQty(row.stock.freeAvailableStock, 3)} {row.baseUom}
                          </td>
                          <td className={`td-num ${row.stock.minStockKeep > 0 ? 'text-ink-soft' : 'text-ink-faint'}`}>
                            {fmtQty(row.stock.minStockKeep, 3)} {row.baseUom}
                          </td>
                          <td className="td-num">
                            {shortage > 0 ? (
                              <span className="font-semibold text-tomato-dark">
                                {fmtQty(shortage, 3)} {row.baseUom}
                              </span>
                            ) : (
                              <span className="text-ink-faint">0</span>
                            )}
                          </td>
                          <td className="td-num">
                            {packs > 0 ? (
                              <>
                                <span className="font-semibold text-ink">
                                  {fmtQty(row.stock.roundedOrderQty, 3)} {row.baseUom}
                                </span>
                                <span className="block text-[10.5px] text-ink-faint">
                                  {packs} × {fmtQty(row.packSize, 3)} {row.baseUom} pack{packs === 1 ? '' : 's'}
                                </span>
                              </>
                            ) : (
                              <span className="text-ink-faint">—</span>
                            )}
                          </td>
                          <td className="td-num font-medium text-ink">{fmtMoney(row.lineCostAed)}</td>
                          <td className="td">
                            <StatusBadge status={row.stock.status} size="sm" />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-pine-900/80 bg-paper/70">
                      <td colSpan={12} className="px-3 py-3.5 text-xs whitespace-normal text-ink-soft">
                        <span className="font-semibold text-ink">
                          Batch total · {fmtQty(traysValue)} {traysValue === 1 ? 'tray' : 'trays'} of {selectedDish.name}
                        </span>
                        <span className="block text-[11.5px] text-ink-faint">
                          Raw material rows add up to the batch cost. Sub-recipe rows are expanded into their components and are not counted twice.
                        </span>
                      </td>
                      <td className="td-num font-display text-base font-semibold text-ink">{fmtMoney(costing.totalBatchCostAed)}</td>
                      <td className="td" />
                    </tr>
                  </tfoot>
                </table>
              </div>
              )}

              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line bg-paper/40 px-5 py-3 text-[11.5px] text-ink-soft">
                <span>
                  <span className="font-semibold text-ink">Order Required</span> means free stock cannot cover the gross demand for this batch.
                </span>
                <span>
                  <span className="font-semibold text-ink">Below Par</span> means the batch is covered, but stock falls under the par level to keep.
                </span>
                <span className="tabular-nums">
                  Reorder value for this batch:{' '}
                  <span className="font-semibold text-ink">{fmtAed(costing.reorderValueAed)}</span>
                </span>
              </div>
            </>
          )
        )}
      </section>
    </div>
  );
}
