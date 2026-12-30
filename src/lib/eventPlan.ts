import { buildSubRecipeCosts, toBaseQty } from './costing';
import type {
  BootstrapData,
  Dish,
  EventSnapshot,
  InventoryTransaction,
  KitchenEvent,
  RawMaterial,
  StorageLocation,
  SubRecipe,
} from './types';

const EPSILON = 1e-9;
const STORAGE_ORDER: StorageLocation[] = ['Chiller', 'Freezer', 'Dry Store'];

export type PlanLineStatus = 'in-stock' | 'below-par' | 'order-required';

/**
 * draft  = live prices and live stock, reservation not yet made
 * active = confirmed; quantities and costs come from the locked snapshot, stock is live
 * issued = issued to the kitchen or completed; snapshot only, no picking columns
 */
export type PlanMode = 'draft' | 'active' | 'issued';

export interface PlanDishLine {
  dish_id: number;
  code: string;
  name: string;
  category: string;
  tray_count: number;
  selling_price_per_tray_aed: number;
  target_food_cost_pct: number;
  cost_per_tray_aed: number;
  line_total_aed: number;
  food_cost_pct: number | null;
  /** True when the dish no longer exists in the master list (draft only). */
  missing: boolean;
}

export interface PickingRow {
  raw_material_id: number;
  item_code: string;
  name: string;
  category: string;
  base_uom: string;
  storage_location: StorageLocation;
  purchase_pack_size: number;
  expiry_date: string | null;
  unit_price_aed: number;
  gross_qty: number;
  cost_aed: number;
  used_in: string[];
  physical_stock: number;
  other_reserved: number;
  /** Quantity this event holds in reserved_stock (0 in draft). */
  own_reserved: number;
  free_available: number;
  min_stock_keep: number;
  exact_shortage: number;
  order_packs: number;
  rounded_order_qty: number;
  order_cost_aed: number;
  status: PlanLineStatus;
  /** Material has left the master list; figures shown are from the snapshot only. */
  missing: boolean;
}

export interface PlanTotals {
  total_trays: number;
  cost_aed: number;
  selling_aed: number;
  margin_aed: number;
  food_cost_pct: number | null;
}

export interface EventPlan {
  mode: PlanMode;
  dishes: PlanDishLine[];
  rows: PickingRow[];
  totals: PlanTotals;
  /** Live-price totals for a confirmed event (cost at today's prices). */
  liveTotals: PlanTotals | null;
  /** Rows where free stock is below the gross requirement. */
  requiredRows: PickingRow[];
  /** Rows with an exact shortage (need + min keep above free stock). */
  shortageRows: PickingRow[];
  lockedAt: string | null;
  snapshotMissing: boolean;
}

export interface EventDishDraftLine {
  dish_id: number;
  tray_count: number;
}

/* ------------------------------------------------------------------ */
/* Snapshot parsing                                                    */
/* ------------------------------------------------------------------ */

export function parseSnapshot(json: string | null): EventSnapshot | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<EventSnapshot>;
    if (!parsed || !Array.isArray(parsed.dishes) || !Array.isArray(parsed.materials) || !parsed.totals) {
      return null;
    }
    return parsed as EventSnapshot;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

function storageRank(zone: StorageLocation): number {
  const index = STORAGE_ORDER.indexOf(zone);
  return index === -1 ? STORAGE_ORDER.length : index;
}

function compareRows(a: PickingRow, b: PickingRow): number {
  const zone = storageRank(a.storage_location) - storageRank(b.storage_location);
  if (zone !== 0) return zone;
  if (a.expiry_date !== b.expiry_date) {
    if (a.expiry_date === null) return 1;
    if (b.expiry_date === null) return -1;
    return a.expiry_date < b.expiry_date ? -1 : 1;
  }
  return a.item_code.localeCompare(b.item_code);
}

function foodCostPct(cost: number, selling: number): number | null {
  return selling > EPSILON ? (cost / selling) * 100 : null;
}

function makeTotals(cost: number, selling: number, trays: number): PlanTotals {
  return {
    total_trays: trays,
    cost_aed: cost,
    selling_aed: selling,
    margin_aed: selling - cost,
    food_cost_pct: foodCostPct(cost, selling),
  };
}

interface DemandAccumulator {
  gross: number;
  cost: number;
  unitPrice: number;
  usedIn: Set<string>;
  category: string;
  baseUom: string;
  storageLocation: StorageLocation;
  purchasePackSize: number;
  itemCode: string;
  name: string;
}

/** Expand every dish line into gross raw material demand, including sub-recipes. */
function expandDemand(
  lines: EventDishDraftLine[],
  dishesById: Map<number, Dish>,
  subRecipesById: Map<number, SubRecipe>,
  materialsById: Map<number, RawMaterial>,
  subCosts: ReturnType<typeof buildSubRecipeCosts>,
) {
  const demand = new Map<number, DemandAccumulator>();
  const dishTotals = new Map<number, { cost: number; trays: number }>();

  const add = (material: RawMaterial, gross: number, source: string) => {
    let acc = demand.get(material.id);
    if (!acc) {
      acc = {
        gross: 0,
        cost: 0,
        unitPrice: material.unit_price_aed,
        usedIn: new Set<string>(),
        category: material.category,
        baseUom: material.base_uom,
        storageLocation: material.storage_location,
        purchasePackSize: material.purchase_pack_size,
        itemCode: material.item_code,
        name: material.name,
      };
      demand.set(material.id, acc);
    }
    acc.gross += gross;
    acc.cost += gross * material.unit_price_aed;
    acc.usedIn.add(source);
  };

  for (const line of lines) {
    const dish = dishesById.get(line.dish_id);
    if (!dish) continue;
    const trays = Number.isFinite(line.tray_count) && line.tray_count > 0 ? line.tray_count : 0;
    const source = `${dish.code} ${dish.name}`;
    let dishCost = 0;

    for (const item of dish.items) {
      if (item.raw_material_id !== null) {
        const material = materialsById.get(item.raw_material_id);
        if (!material) continue;
        const netBase = toBaseQty(item.net_qty_per_tray, item.input_uom) * trays;
        const yieldPct = material.edible_yield_pct > 0 ? material.edible_yield_pct : 100;
        const gross = netBase / (yieldPct / 100);
        add(material, gross, source);
        dishCost += gross * material.unit_price_aed;
        continue;
      }
      if (item.sub_recipe_id !== null) {
        const sub = subRecipesById.get(item.sub_recipe_id);
        if (!sub) continue;
        const subCost = subCosts.get(sub.id);
        if (!subCost) continue;
        const requiredQty = toBaseQty(item.net_qty_per_tray, item.input_uom) * trays;
        const scale = sub.output_qty > 0 ? requiredQty / sub.output_qty : 0;
        for (const component of subCost.components) {
          const material = materialsById.get(component.raw_material_id);
          if (!material) continue;
          const gross = component.grossBaseQty * scale;
          add(material, gross, source);
          dishCost += gross * material.unit_price_aed;
        }
      }
    }
    dishTotals.set(dish.id, { cost: dishCost, trays });
  }

  return { demand, dishTotals };
}

/* ------------------------------------------------------------------ */
/* Live plan (draft: live prices + live stock; confirmed: live prices) */
/* ------------------------------------------------------------------ */

/**
 * Plan an event from the current master data.
 *
 * Live stock columns treat the event's own reservation as belonging to the
 * event: in draft nothing is reserved yet, in "active" mode ownQty is excluded
 * from "Already Reserved (Other Events)".
 */
export function planEventLive(
  data: BootstrapData,
  lines: EventDishDraftLine[],
  mode: 'draft' | 'active' = 'draft',
  ownReservedByMaterial?: Map<number, number>,
): EventPlan {
  const materialsById = new Map(data.materials.map((m) => [m.id, m]));
  const dishesById = new Map(data.dishes.map((d) => [d.id, d]));
  const subRecipesById = new Map(data.subRecipes.map((s) => [s.id, s]));
  const subCosts = buildSubRecipeCosts(data.subRecipes, materialsById);
  const { demand, dishTotals } = expandDemand(lines, dishesById, subRecipesById, materialsById, subCosts);

  const planDishes: PlanDishLine[] = lines.map((line) => {
    const dish = dishesById.get(line.dish_id);
    const trays = Number.isFinite(line.tray_count) && line.tray_count > 0 ? line.tray_count : 0;
    const totals = dishTotals.get(line.dish_id) ?? { cost: 0, trays: 0 };
    const costPerTray = trays > 0 ? totals.cost / trays : 0;
    if (!dish) {
      return {
        dish_id: line.dish_id,
        code: `#${line.dish_id}`,
        name: 'Dish no longer exists',
        category: '—',
        tray_count: trays,
        selling_price_per_tray_aed: 0,
        target_food_cost_pct: 0,
        cost_per_tray_aed: costPerTray,
        line_total_aed: totals.cost,
        food_cost_pct: null,
        missing: true,
      };
    }
    return {
      dish_id: dish.id,
      code: dish.code,
      name: dish.name,
      category: dish.category,
      tray_count: trays,
      selling_price_per_tray_aed: dish.selling_price_per_tray_aed,
      target_food_cost_pct: dish.target_food_cost_pct,
      cost_per_tray_aed: costPerTray,
      line_total_aed: totals.cost,
      food_cost_pct: dish.selling_price_per_tray_aed > 0 ? foodCostPct(costPerTray, dish.selling_price_per_tray_aed) : null,
      missing: false,
    };
  });

  const rows: PickingRow[] = [];
  for (const [materialId, acc] of demand) {
    const material = materialsById.get(materialId);
    if (!material) continue;
    const own = ownReservedByMaterial?.get(materialId) ?? 0;
    const otherReserved = mode === 'draft' ? material.reserved_stock : Math.max(0, material.reserved_stock - own);
    const free = Math.max(0, material.stock_on_hand - otherReserved);
    const minKeep = material.min_stock_keep;
    const rawShortage = Math.max(0, acc.gross + minKeep - free);
    const exactShortage = rawShortage > EPSILON ? rawShortage : 0;
    const packSize = material.purchase_pack_size > 0 ? material.purchase_pack_size : 1;
    const packs = exactShortage > EPSILON ? Math.ceil((exactShortage - EPSILON) / packSize) : 0;
    const roundedQty = packs * packSize;
    const status: PlanLineStatus =
      free < acc.gross - EPSILON ? 'order-required' : exactShortage > EPSILON ? 'below-par' : 'in-stock';
    rows.push({
      raw_material_id: materialId,
      item_code: material.item_code,
      name: material.name,
      category: material.category,
      base_uom: material.base_uom,
      storage_location: material.storage_location,
      purchase_pack_size: packSize,
      expiry_date: material.nearest_expiry_date,
      unit_price_aed: material.unit_price_aed,
      gross_qty: acc.gross,
      cost_aed: acc.cost,
      used_in: Array.from(acc.usedIn).sort(),
      physical_stock: material.stock_on_hand,
      other_reserved: otherReserved,
      own_reserved: mode === 'draft' ? 0 : own,
      free_available: free,
      min_stock_keep: minKeep,
      exact_shortage: exactShortage,
      order_packs: packs,
      rounded_order_qty: roundedQty,
      order_cost_aed: roundedQty * material.unit_price_aed,
      status,
      missing: false,
    });
  }
  rows.sort(compareRows);

  let cost = 0;
  let selling = 0;
  let trays = 0;
  for (const dish of planDishes) {
    cost += dish.line_total_aed;
    selling += dish.selling_price_per_tray_aed * dish.tray_count;
    trays += dish.tray_count;
  }

  return {
    mode,
    dishes: planDishes,
    rows,
    totals: makeTotals(cost, selling, trays),
    liveTotals: null,
    requiredRows: rows.filter((r) => r.status === 'order-required'),
    shortageRows: rows.filter((r) => r.exact_shortage > EPSILON),
    lockedAt: null,
    snapshotMissing: false,
  };
}

/* ------------------------------------------------------------------ */
/* Snapshot plan (confirmed / issued / completed)                      */
/* ------------------------------------------------------------------ */

/**
 * Plan a confirmed or issued event from its locked snapshot.
 * Quantities and costs are locked; physical stock, reservations and expiry
 * dates are read live so the kitchen sees current availability.
 */
export function planEventFromSnapshot(data: BootstrapData, event: KitchenEvent): EventPlan {
  const snapshot = parseSnapshot(event.locked_snapshot_json);
  const materialsById = new Map(data.materials.map((m) => [m.id, m]));

  if (!snapshot) {
    return {
      mode: 'issued',
      dishes: [],
      rows: [],
      totals: makeTotals(0, 0, 0),
      liveTotals: null,
      requiredRows: [],
      shortageRows: [],
      lockedAt: null,
      snapshotMissing: true,
    };
  }

  const isIssued = event.status === 'Issued_to_Kitchen' || event.status === 'Completed';
  const mode: PlanMode = isIssued ? 'issued' : 'active';

  const dishes: PlanDishLine[] = snapshot.dishes.map((dish) => ({
    dish_id: dish.dish_id,
    code: dish.code,
    name: dish.name,
    category: dish.category,
    tray_count: dish.tray_count,
    selling_price_per_tray_aed: dish.selling_price_per_tray_aed,
    target_food_cost_pct: dish.target_food_cost_pct,
    cost_per_tray_aed: dish.cost_per_tray_aed,
    line_total_aed: dish.line_total_aed,
    food_cost_pct: dish.food_cost_pct,
    missing: false,
  }));

  const rows: PickingRow[] = snapshot.materials.map((item) => {
    const live = materialsById.get(item.raw_material_id);
    const own = item.gross_qty;
    const physical = live ? live.stock_on_hand : 0;
    const otherReserved = live ? Math.max(0, live.reserved_stock - own) : 0;
    const free = Math.max(0, physical - otherReserved);
    const minKeep = live ? live.min_stock_keep : 0;
    const rawShortage = Math.max(0, own + minKeep - free);
    const exactShortage = rawShortage > EPSILON ? rawShortage : 0;
    const packSize = live && live.purchase_pack_size > 0 ? live.purchase_pack_size : item.purchase_pack_size > 0 ? item.purchase_pack_size : 1;
    const packs = exactShortage > EPSILON ? Math.ceil((exactShortage - EPSILON) / packSize) : 0;
    const roundedQty = packs * packSize;
    const status: PlanLineStatus =
      free < own - EPSILON ? 'order-required' : exactShortage > EPSILON ? 'below-par' : 'in-stock';
    return {
      raw_material_id: item.raw_material_id,
      item_code: item.item_code,
      name: item.name,
      category: item.category,
      base_uom: item.base_uom,
      storage_location: item.storage_location,
      purchase_pack_size: packSize,
      expiry_date: live ? live.nearest_expiry_date : null,
      unit_price_aed: item.unit_price_aed,
      gross_qty: own,
      cost_aed: item.cost_aed,
      used_in: item.used_in,
      physical_stock: physical,
      other_reserved: otherReserved,
      own_reserved: isIssued ? 0 : own,
      free_available: free,
      min_stock_keep: minKeep,
      exact_shortage: isIssued ? 0 : exactShortage,
      order_packs: isIssued ? 0 : packs,
      rounded_order_qty: isIssued ? 0 : roundedQty,
      order_cost_aed: isIssued ? 0 : roundedQty * (live ? live.unit_price_aed : item.unit_price_aed),
      status: isIssued ? 'in-stock' : status,
      missing: !live,
    };
  });
  rows.sort(compareRows);

  const totals: PlanTotals = {
    total_trays: snapshot.totals.total_trays,
    cost_aed: snapshot.totals.cost_aed,
    selling_aed: snapshot.totals.selling_aed,
    margin_aed: snapshot.totals.margin_aed,
    food_cost_pct: snapshot.totals.food_cost_pct,
  };

  let liveTotals: PlanTotals | null = null;
  if (!isIssued) {
    const ownMap = new Map(snapshot.materials.map((m) => [m.raw_material_id, m.gross_qty]));
    const live = planEventLive(
      data,
      snapshot.dishes.map((d) => ({ dish_id: d.dish_id, tray_count: d.tray_count })),
      'active',
      ownMap,
    );
    liveTotals = live.totals;
  }

  return {
    mode,
    dishes,
    rows,
    totals,
    liveTotals,
    requiredRows: rows.filter((r) => r.status === 'order-required'),
    shortageRows: isIssued ? [] : rows.filter((r) => r.exact_shortage > EPSILON),
    lockedAt: snapshot.locked_at ?? null,
    snapshotMissing: false,
  };
}

/* ------------------------------------------------------------------ */
/* Grouping & ledger helpers                                           */
/* ------------------------------------------------------------------ */

export interface PickingGroup {
  zone: StorageLocation;
  rows: PickingRow[];
}

export function groupRowsByZone(rows: PickingRow[]): PickingGroup[] {
  const groups: PickingGroup[] = [];
  for (const zone of STORAGE_ORDER) {
    const zoneRows = rows.filter((r) => r.storage_location === zone);
    if (zoneRows.length > 0) groups.push({ zone, rows: zoneRows });
  }
  return groups;
}

export function eventTransactions(transactions: InventoryTransaction[], eventId: number): InventoryTransaction[] {
  return transactions.filter((tx) => tx.event_id === eventId);
}

export const STATUS_LABELS: Record<KitchenEvent['status'], string> = {
  Draft: 'Draft',
  Confirmed: 'Confirmed',
  Issued_to_Kitchen: 'Issued to Kitchen',
  Completed: 'Completed',
};

export const TRANSACTION_LABELS: Record<InventoryTransaction['transaction_type'], string> = {
  Receive: 'Delivery received',
  Reserve: 'Reserved',
  Release_Reserve: 'Reservation released',
  Kitchen_Issue: 'Kitchen issue',
  Adjustment: 'Adjustment',
};
