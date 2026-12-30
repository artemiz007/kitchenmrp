import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CircleCheck,
  CircleExclamationPoint,
  LoaderCircle,
  Lock,
  PackagePlus,
  Pencil,
  Plus,
  Search,
  Trash,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { daysUntil, fmtDate, fmtInt, fmtMoney, fmtQty, fmtQtyUom } from '../lib/format';
import { actorFor, can, ROLE_LABELS } from '../lib/roles';
import {
  CATEGORIES,
  STORAGE_LOCATIONS,
  type BootstrapData,
  type Category,
  type RawMaterial,
  type RoleKey,
  type StorageLocation,
} from '../lib/types';
import { Modal, StatusBadge, StorageZone } from '../components/ui';
import { InfoTooltip } from '../components/InfoTooltip';
import MaterialFormModal from './MaterialFormModal';
import ReceiveStockModal from './ReceiveStockModal';

interface MaterialsPageProps {
  data: BootstrapData;
  onChanged: (message: string) => Promise<void>;
  role: RoleKey;
}

const EPSILON = 1e-9;

function suggestMaterialCode(materials: RawMaterial[]): string {
  let max = 1000;
  for (const material of materials) {
    const match = /^RAW-(\d+)$/i.exec(material.item_code.trim());
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `RAW-${String(max + 1).padStart(4, '0')}`;
}

type ExpiryTone = 'muted' | 'soon' | 'expired';

function expiryMeta(material: RawMaterial): { text: string; tone: ExpiryTone } {
  const days = daysUntil(material.nearest_expiry_date);
  if (days === null) return { text: 'No expiry date', tone: 'muted' };
  if (days < 0) return { text: `Expired ${Math.abs(days)} d ago (${fmtDate(material.nearest_expiry_date)})`, tone: 'expired' };
  if (days === 0) return { text: 'Expires today', tone: 'soon' };
  if (days <= 7) return { text: `Expires in ${days} d (${fmtDate(material.nearest_expiry_date)})`, tone: 'soon' };
  return { text: `Expiry ${fmtDate(material.nearest_expiry_date)}`, tone: 'muted' };
}

const EXPIRY_TONE_CLASS: Record<ExpiryTone, string> = {
  muted: 'text-ink-faint',
  soon: 'font-semibold text-saffron-dark',
  expired: 'font-semibold text-tomato-dark',
};

interface UsageInfo {
  dishNames: string[];
  subRecipeNames: string[];
}

export default function MaterialsPage({ data, onChanged, role }: MaterialsPageProps) {
  const canManage = can(role, 'materials.manage');
  const canReceive = can(role, 'stock.receive');
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'All' | Category>('All');
  const [storageFilter, setStorageFilter] = useState<'All' | StorageLocation>('All');
  const [activeOnly, setActiveOnly] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RawMaterial | null>(null);

  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveMaterial, setReceiveMaterial] = useState<RawMaterial | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<RawMaterial | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const materials = data.materials;

  /* Quick search in the top bar jumps to a material. */
  useEffect(() => {
    const onFocusMaterial = (event: Event) => {
      const code = (event as CustomEvent<string>).detail;
      if (typeof code === 'string' && materials.some((m) => m.item_code === code)) {
        setCategoryFilter('All');
        setStorageFilter('All');
        setActiveOnly(false);
        setQuery(code);
      }
    };
    window.addEventListener('kitchenmrp:focus-material', onFocusMaterial);
    return () => window.removeEventListener('kitchenmrp:focus-material', onFocusMaterial);
  }, [materials]);

  const usageById = useMemo(() => {
    const map = new Map<number, UsageInfo>();
    const touch = (id: number | null): UsageInfo | null => {
      if (id === null) return null;
      let entry = map.get(id);
      if (!entry) {
        entry = { dishNames: [], subRecipeNames: [] };
        map.set(id, entry);
      }
      return entry;
    };
    for (const sub of data.subRecipes) {
      for (const line of sub.items) {
        const entry = touch(line.raw_material_id);
        if (entry && !entry.subRecipeNames.includes(sub.name)) entry.subRecipeNames.push(sub.name);
      }
    }
    for (const dish of data.dishes) {
      for (const line of dish.items) {
        const entry = touch(line.raw_material_id);
        if (entry && !entry.dishNames.includes(dish.name)) entry.dishNames.push(dish.name);
      }
    }
    return map;
  }, [data]);

  const stats = useMemo(() => {
    let belowPar = 0;
    let expiringSoon = 0;
    let expired = 0;
    let inactive = 0;
    for (const material of materials) {
      if (!material.is_active) {
        inactive += 1;
        continue;
      }
      const free = Math.max(0, material.stock_on_hand - material.reserved_stock);
      if (free + EPSILON < material.min_stock_keep) belowPar += 1;
      const days = daysUntil(material.nearest_expiry_date);
      if (days !== null) {
        if (days < 0) expired += 1;
        else if (days <= 7) expiringSoon += 1;
      }
    }
    return { belowPar, expiringSoon, expired, inactive };
  }, [materials]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return materials.filter((material) => {
      if (activeOnly && !material.is_active) return false;
      if (categoryFilter !== 'All' && material.category !== categoryFilter) return false;
      if (storageFilter !== 'All' && material.storage_location !== storageFilter) return false;
      if (!needle) return true;
      return (
        material.item_code.toLowerCase().includes(needle) ||
        material.name.toLowerCase().includes(needle) ||
        material.category.toLowerCase().includes(needle)
      );
    });
  }, [materials, query, categoryFilter, storageFilter, activeOnly]);

  const filtersActive = query.trim() !== '' || categoryFilter !== 'All' || storageFilter !== 'All' || activeOnly;

  const resetFilters = () => {
    setQuery('');
    setCategoryFilter('All');
    setStorageFilter('All');
    setActiveOnly(false);
  };

  const suggestedCode = useMemo(() => suggestMaterialCode(materials), [materials]);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (material: RawMaterial) => {
    setEditing(material);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const target = deleteTarget;
    try {
      await api.deleteMaterial(target.id);
      setDeleteTarget(null);
      await onChanged(`${target.name} (${target.item_code}) deleted from the stock ledger.`);
    } catch (error: unknown) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const editingUsage = editing ? usageById.get(editing.id) : undefined;
  const baseUomLocked = Boolean(editing && editingUsage && (editingUsage.dishNames.length > 0 || editingUsage.subRecipeNames.length > 0));

  return (
    <>
      <section className="card overflow-hidden">
        {!canManage && (
          <div className="flex items-start gap-2 border-b border-harbor-line bg-harbor-soft px-4 py-2.5 text-[12.5px] text-harbor sm:px-5">
            <span className="font-semibold">{actorFor(role).role}:</span>
            <span>
              {canReceive
                ? 'You can view all materials and record stock deliveries. Price, yield, pack size and master data edits need an Admin / Cost Controller.'
                : 'Read-only view of materials, prices and stock. Price, stock and master data edits need an Admin / Cost Controller.'}
            </span>
          </div>
        )}
        {/* Toolbar */}
        <div className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:px-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-faint" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="field-input w-full pl-9"
                placeholder="Search code, name or category"
                aria-label="Search raw materials"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value as 'All' | Category)}
              className="field-input w-auto"
              aria-label="Filter by category"
            >
              <option value="All">All categories</option>
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
            <select
              value={storageFilter}
              onChange={(event) => setStorageFilter(event.target.value as 'All' | StorageLocation)}
              className="field-input w-auto"
              aria-label="Filter by storage zone"
            >
              <option value="All">All storage zones</option>
              {STORAGE_LOCATIONS.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
            <label htmlFor="m-active-only" className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-xs font-semibold text-ink-soft select-none">
              <input
                id="m-active-only"
                type="checkbox"
                checked={activeOnly}
                onChange={(event) => setActiveOnly(event.target.checked)}
                className="h-4 w-4 accent-[#0f2a22]"
              />
              Active only
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 xl:justify-end">
            <span className="text-xs whitespace-nowrap text-ink-soft">
              Showing <span className="font-bold text-ink tabular-nums">{fmtInt(filtered.length)}</span> of{' '}
              <span className="font-bold text-ink tabular-nums">{fmtInt(materials.length)}</span>
            </span>
            {canReceive && (
              <InfoTooltip text="Receive a supplier delivery: raises Stock On Hand, logs a Receive transaction, updates the nearest expiry date and writes to the audit trail. Enter the quantity in the item base unit (kg, L or pcs).">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setReceiveMaterial(null);
                    setReceiveOpen(true);
                  }}
                  data-tour="record-delivery"
                >
                  <PackagePlus className="h-4 w-4" />
                  Record Delivery (+ Stock)
                </button>
              </InfoTooltip>
            )}
            {canManage && (
              <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                <Plus className="h-4 w-4" />
                Add material
              </button>
            )}
          </div>
        </div>

        {/* Stock strip */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-line bg-paper px-4 py-2.5 text-xs text-ink-soft sm:px-5">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-leaf" />
            <span>
              <span className="font-bold text-ink tabular-nums">{fmtInt(materials.length - stats.inactive)}</span> active items
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-saffron" />
            <span>
              Below par: <span className="font-bold text-ink tabular-nums">{fmtInt(stats.belowPar)}</span>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-saffron" />
            <span>
              Expiring within 7 days: <span className="font-bold text-ink tabular-nums">{fmtInt(stats.expiringSoon)}</span>
            </span>
          </span>
          {stats.expired > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-tomato" />
              <span>
                Expired: <span className="font-bold text-tomato-dark tabular-nums">{fmtInt(stats.expired)}</span>
              </span>
            </span>
          )}
          {stats.inactive > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-ink-faint" />
              <span>
                Inactive: <span className="font-bold text-ink tabular-nums">{fmtInt(stats.inactive)}</span>
              </span>
            </span>
          )}
          <span className="ml-auto hidden lg:inline">Stock, par levels and pack sizes are kept in each item&apos;s base UOM.</span>
        </div>

        {/* Table */}
        <div className="scroll-slim max-h-[calc(100dvh/var(--pz,1)_-_12rem)] overflow-auto">
          <table className="w-full min-w-[1120px] border-collapse text-left">
            <caption className="sr-only">Raw materials, stock levels and reorder thresholds</caption>
            <thead>
              <tr className="border-b border-line bg-[#eef2f6]">
                <th className="th sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Internal item code and material name. The code is used on deliveries, imports and supplier orders.">
                    Item Code &amp; Name
                  </InfoTooltip>
                </th>
                <th className="th sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Material group (for example Meat & Poultry, Dry Goods, Dairy) used for filtering and reports.">
                    Category
                  </InfoTooltip>
                </th>
                <th className="th sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Storage zone (Chiller, Freezer, Dry Store) and the nearest expiry date. Red means expired; amber means use first within 7 days.">
                    Storage &amp; Expiry
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Live cost per base unit (kg, L or pcs). Only an Admin / Cost Controller can change it.">
                    Unit Price (AED)
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Edible share of the purchased weight, above 1% and up to 100%. Lower yield means more gross weight to buy.">
                    Yield %
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Sealed pack size in base UOM used to round supplier orders up. Must be greater than 0; blank imports default to 1.">
                    Pack Size
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Stock on hand: physical quantity in the store right now, in base UOM.">
                    On Hand
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Stock already promised to confirmed events. It is not available for new orders.">
                    Reserved
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Free stock = On Hand − Reserved (never below 0). This is what new events can still use.">
                    Free Stock
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Par / minimum stock to keep: the safety buffer that should stay on the shelf.">
                    Min Par
                  </InfoTooltip>
                </th>
                <th className="th sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Compares free stock with the par level: Covered, Near par or Below par.">
                    Stock vs Par
                  </InfoTooltip>
                </th>
                <th className="th-num sticky top-0 z-10 bg-[#eef2f6]">
                  <InfoTooltip text="Available actions for this row. Record Delivery is open to Storekeeper and Admin; Add / Edit / Delete material is Admin only.">
                    Actions
                  </InfoTooltip>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((material) => {
                const free = Math.max(0, material.stock_on_hand - material.reserved_stock);
                const belowPar = free + EPSILON < material.min_stock_keep;
                const expiry = expiryMeta(material);
                const usage = usageById.get(material.id);
                const usageCount = usage ? usage.dishNames.length + usage.subRecipeNames.length : 0;
                const usageNames = usage ? [...usage.dishNames, ...usage.subRecipeNames].join(', ') : '';
                return (
                  <tr key={material.id} className={`border-b border-line last:border-b-0 hover:bg-paper/50 ${material.is_active ? '' : 'bg-paper/40'}`}>
                    <td className="td">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="code-chip">{material.item_code}</span>
                        {!material.is_active && (
                          <span className="rounded-full bg-ink/10 px-2 py-0.5 text-[10px] font-bold tracking-wide text-ink-soft uppercase ring-1 ring-line">
                            Inactive
                          </span>
                        )}
                      </div>
                      <p className={`mt-1 text-[13px] leading-snug font-semibold ${material.is_active ? 'text-ink' : 'text-ink-soft'}`}>
                        {material.name}
                      </p>
                      {usageCount > 0 && (
                        <p className="mt-0.5 text-[11px] text-ink-faint">
                          Used in {usageCount} recipe line{usageCount === 1 ? '' : 's'}
                        </p>
                      )}
                    </td>
                    <td className="td text-[12.5px] whitespace-nowrap text-ink-soft">{material.category}</td>
                    <td className="td">
                      <StorageZone zone={material.storage_location} />
                      <p className={`mt-1 flex items-center gap-1 text-[11px] whitespace-nowrap ${EXPIRY_TONE_CLASS[expiry.tone]}`}>
                        <CalendarClock className="h-3 w-3 shrink-0" />
                        {expiry.text}
                      </p>
                    </td>
                    <td className="td td-num">
                      <span className="font-semibold text-ink tabular-nums">{fmtMoney(material.unit_price_aed)}</span>
                      <span className="text-[11px] text-ink-faint"> /{material.base_uom}</span>
                    </td>
                    <td className="td td-num">
                      <span className={`tabular-nums ${material.edible_yield_pct === 100 ? 'text-ink-faint' : 'font-semibold text-ink'}`}>
                        {fmtQty(material.edible_yield_pct, 1)}%
                      </span>
                    </td>
                    <td className="td td-num whitespace-nowrap tabular-nums text-ink-soft">{fmtQtyUom(material.purchase_pack_size, material.base_uom)}</td>
                    <td className="td td-num whitespace-nowrap tabular-nums text-ink-soft">{fmtQtyUom(material.stock_on_hand, material.base_uom)}</td>
                    <td className={`td td-num whitespace-nowrap tabular-nums ${material.reserved_stock > 0 ? 'text-ink-soft' : 'text-ink-faint'}`}>
                      {fmtQtyUom(material.reserved_stock, material.base_uom)}
                    </td>
                    <td className="td td-num whitespace-nowrap font-semibold text-ink tabular-nums">{fmtQtyUom(free, material.base_uom)}</td>
                    <td className="td td-num whitespace-nowrap tabular-nums text-ink-soft">{fmtQtyUom(material.min_stock_keep, material.base_uom)}</td>
                    <td className="td">
                      {belowPar ? (
                        <StatusBadge status="below-par" size="sm" />
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-leaf-soft px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap text-leaf-dark ring-1 ring-leaf-line">
                          <CircleCheck className="h-3 w-3 shrink-0" strokeWidth={2.4} />
                          Par Covered
                        </span>
                      )}
                    </td>
                    <td className="td td-num whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        {canReceive && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-icon text-leaf-dark hover:bg-leaf-soft"
                            onClick={() => {
                              setReceiveMaterial(material);
                              setReceiveOpen(true);
                            }}
                            title={`Record a delivery for ${material.item_code}`}
                            aria-label={`Record delivery for ${material.name}`}
                          >
                            <PackagePlus className="h-4 w-4" />
                          </button>
                        )}
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openEdit(material)}
                              aria-label={`Edit ${material.name}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon text-ink-faint hover:bg-tomato-soft hover:text-tomato-dark disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-faint"
                              disabled={Boolean(usage)}
                              title={
                                usage
                                  ? `In use by ${usageNames}. Edit the item and clear "Active item" instead.`
                                  : `Delete ${material.item_code}`
                              }
                              aria-label={
                                usage
                                  ? `${material.name} cannot be deleted because recipes use it`
                                  : `Delete ${material.name}`
                              }
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(material);
                              }}
                            >
                              <Trash className="h-4 w-4" />
                            </button>
                          </>
                        )}
                        {!canManage && (
                          <span className="inline-flex items-center gap-1 text-[11.5px] text-ink-faint">
                            <InfoTooltip
                              text={
                                canReceive
                                  ? `${ROLE_LABELS[role]} role cannot edit master prices, yields, packs or par levels. You can record deliveries. Ask an Admin / Cost Controller for master data edits.`
                                  : `${ROLE_LABELS[role]} role cannot edit master prices, stock or master data. Read-only access. Ask an Admin / Cost Controller.`
                              }
                            >
                              <span
                                tabIndex={0}
                                className="inline-flex cursor-help items-center gap-1 rounded px-1 py-0.5 text-[11.5px] font-medium text-ink-faint ring-1 ring-line"
                                aria-label={
                                  canReceive
                                    ? `${ROLE_LABELS[role]} role cannot edit master prices or stock parameters`
                                    : `${ROLE_LABELS[role]} role cannot edit master prices or stock`
                                }
                              >
                                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                                Read-only
                              </span>
                            </InfoTooltip>
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-5 py-14 text-center">
                    {materials.length === 0 ? (
                      <>
                        <p className="text-sm font-semibold text-ink">The stock ledger is empty</p>
                        <p className="mt-1 text-sm text-ink-soft">
                          {canManage
                            ? 'Add the first raw material to start costing recipes.'
                            : 'An Admin / Cost Controller can add raw materials.'}
                        </p>
                        {canManage && (
                          <button type="button" className="btn btn-primary btn-sm mt-4" onClick={openCreate}>
                            <Plus className="h-4 w-4" />
                            Add material
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-semibold text-ink">No materials match these filters</p>
                        <p className="mt-1 text-sm text-ink-soft">Try a different search term, category or storage zone.</p>
                        {filtersActive && (
                          <button type="button" className="btn btn-secondary btn-sm mt-4" onClick={resetFilters}>
                            Clear filters
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {receiveOpen && (
        <ReceiveStockModal
          key={receiveMaterial ? `receive-${receiveMaterial.id}` : 'receive-new'}
          material={receiveMaterial}
          materials={materials}
          onClose={() => setReceiveOpen(false)}
          onChanged={onChanged}
        />
      )}

      {formOpen && (
        <MaterialFormModal
          key={editing ? `edit-${editing.id}` : 'create'}
          data={data}
          material={editing}
          suggestedCode={suggestedCode}
          baseUomLocked={baseUomLocked}
          onClose={closeForm}
          onChanged={onChanged}
        />
      )}

      {deleteTarget && (
        <Modal
          title={`Delete ${deleteTarget.name}?`}
          onClose={closeDelete}
          widthClass="max-w-md"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={closeDelete} disabled={deleting}>
                Keep material
              </button>
              <button type="button" className="btn btn-danger" onClick={confirmDelete} disabled={deleting}>
                {deleting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash className="h-4 w-4" />}
                {deleting ? 'Deleting…' : 'Delete material'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-ink-soft">
            This removes <span className="code-chip">{deleteTarget.item_code}</span> and its stock record for good. You cannot undo this.
          </p>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-soft">
            To retire an item but keep its history, edit it and clear the <span className="font-semibold text-ink">Active item</span> box instead.
          </p>
          {deleteError && (
            <div
              className="mt-4 flex items-start gap-2 rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark"
              role="alert"
            >
              <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
