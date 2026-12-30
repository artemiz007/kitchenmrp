import type {
  BaseUom,
  Dish,
  InputUom,
  RawMaterial,
  StorageLocation,
  SubOutputUom,
  SubRecipe,
} from './types';

/* ------------------------------------------------------------------ */
/* UOM normalization                                                   */
/* ------------------------------------------------------------------ */

/** Factor that converts a recipe input UOM into the base UOM (kg, L, pcs). */
export const UOM_FACTOR: Record<InputUom, number> = {
  g: 0.001,
  kg: 1,
  ml: 0.001,
  L: 1,
  pcs: 1,
};

/** The base UOM that each input UOM normalizes to. */
export const UOM_BASE: Record<InputUom, BaseUom> = {
  g: 'kg',
  kg: 'kg',
  ml: 'L',
  L: 'L',
  pcs: 'pcs',
};

export function inputUomsForBase(base: BaseUom): InputUom[] {
  if (base === 'kg') return ['g', 'kg'];
  if (base === 'L') return ['ml', 'L'];
  return ['pcs'];
}

export function isUomCompatible(uom: InputUom, base: BaseUom): boolean {
  return UOM_BASE[uom] === base;
}

/** Convert a quantity in g / ml / kg / L / pcs into kg / L / pcs. */
export function toBaseQty(qty: number, uom: InputUom): number {
  return qty * (UOM_FACTOR[uom] ?? 1);
}

/* ------------------------------------------------------------------ */
/* Sub-recipe costing                                                  */
/* ------------------------------------------------------------------ */

export interface SubRecipeComponentCost {
  raw_material_id: number;
  /** Net ingredient quantity for one full batch, in the recorded input UOM. */
  netQty: number;
  inputUom: InputUom;
  /** Net ingredient quantity for one full batch, in base UOM. */
  netBaseQty: number;
  /** Gross quantity after edible yield, for one full batch, in base UOM. */
  grossBaseQty: number;
  lineCostAed: number;
}

export interface SubRecipeCost {
  subRecipeId: number;
  batchCostAed: number;
  outputQty: number;
  outputUom: SubOutputUom;
  /** Cost of 1 unit of output (per kg or per L), including cooking loss. */
  unitCostAed: number;
  components: SubRecipeComponentCost[];
}

/**
 * Batch cost = sum of every raw material's gross (yield-adjusted) cost.
 * Unit cost  = batch cost / output_qty, so evaporation and cooking loss
 * are absorbed into the cost per kg or per L of finished sub-recipe.
 */
export function computeSubRecipeCost(
  sub: SubRecipe,
  materialsById: Map<number, RawMaterial>,
): SubRecipeCost {
  let batchCostAed = 0;
  const components: SubRecipeComponentCost[] = sub.items.map((item) => {
    const material = materialsById.get(item.raw_material_id);
    const netBaseQty = toBaseQty(item.net_qty, item.input_uom);
    const yieldPct = material && material.edible_yield_pct > 0 ? material.edible_yield_pct : 100;
    const grossBaseQty = netBaseQty / (yieldPct / 100);
    const lineCostAed = grossBaseQty * (material?.unit_price_aed ?? 0);
    batchCostAed += lineCostAed;
    return {
      raw_material_id: item.raw_material_id,
      netQty: item.net_qty,
      inputUom: item.input_uom,
      netBaseQty,
      grossBaseQty,
      lineCostAed,
    };
  });
  const outputQty = sub.output_qty > 0 ? sub.output_qty : 0;
  return {
    subRecipeId: sub.id,
    batchCostAed,
    outputQty,
    outputUom: sub.output_uom,
    unitCostAed: outputQty > 0 ? batchCostAed / outputQty : 0,
    components,
  };
}

export function buildSubRecipeCosts(
  subRecipes: SubRecipe[],
  materialsById: Map<number, RawMaterial>,
): Map<number, SubRecipeCost> {
  const map = new Map<number, SubRecipeCost>();
  for (const sub of subRecipes) {
    map.set(sub.id, computeSubRecipeCost(sub, materialsById));
  }
  return map;
}

/* ------------------------------------------------------------------ */
/* Stock availability & supplier pack rounding                         */
/* ------------------------------------------------------------------ */

export type StockStatus = 'in-stock' | 'below-par' | 'order-required';

export interface StockCheck {
  raw_material_id: number;
  /** Combined gross demand for this raw material across the whole dish. */
  grossRequiredQty: number;
  netRequiredQty: number;
  lineCostAed: number;
  freeAvailableStock: number;
  minStockKeep: number;
  totalDemandQty: number;
  exactNetShortage: number;
  recommendedOrderPacks: number;
  roundedOrderQty: number;
  orderCostAed: number;
  status: StockStatus;
  usedIn: string[];
  demandLineCount: number;
}

const EPSILON = 1e-9;

export function computeStockCheck(material: RawMaterial, grossRequiredQty: number) {
  const freeAvailableStock = Math.max(0, material.stock_on_hand - material.reserved_stock);
  const totalDemandQty = grossRequiredQty + material.min_stock_keep;
  const rawShortage = Math.max(0, totalDemandQty - freeAvailableStock);
  const exactNetShortage = rawShortage > EPSILON ? rawShortage : 0;
  const packSize = material.purchase_pack_size > 0 ? material.purchase_pack_size : 1;
  const recommendedOrderPacks =
    exactNetShortage > EPSILON ? Math.ceil((exactNetShortage - EPSILON) / packSize) : 0;
  const roundedOrderQty = recommendedOrderPacks * packSize;
  const status: StockStatus =
    freeAvailableStock < grossRequiredQty - EPSILON
      ? 'order-required'
      : exactNetShortage > EPSILON
        ? 'below-par'
        : 'in-stock';
  return {
    freeAvailableStock,
    totalDemandQty,
    exactNetShortage,
    recommendedOrderPacks,
    roundedOrderQty,
    orderCostAed: roundedOrderQty * material.unit_price_aed,
    status,
  };
}

/* ------------------------------------------------------------------ */
/* Dish costing                                                        */
/* ------------------------------------------------------------------ */

export interface MaterialBreakdownRow {
  kind: 'material';
  key: string;
  raw_material_id: number;
  parentSubRecipeId: number | null;
  itemCode: string;
  name: string;
  category: RawMaterial['category'];
  storageLocation: StorageLocation;
  baseUom: BaseUom;
  unitPriceAed: number;
  packSize: number;
  expiryDate: string | null;
  isActive: boolean;
  /** UOM of the recipe line (base UOM for sub-recipe components). */
  inputUom: InputUom;
  /** Net quantity per tray in inputUom. */
  netQtyPerTray: number;
  yieldPct: number;
  /** Gross quantity for this line only, for the whole batch, in base UOM. */
  grossRequiredQty: number;
  /** Cost of this line for the whole batch. */
  lineCostAed: number;
  /** Stock figures for this raw material, combined across all lines. */
  stock: StockCheck;
}

export interface SubRecipeBreakdownRow {
  kind: 'subrecipe';
  key: string;
  subRecipeId: number;
  itemCode: string;
  name: string;
  outputUom: SubOutputUom;
  /** Cost of 1 outputUom of finished sub-recipe. */
  unitCostAed: number;
  inputUom: InputUom;
  netQtyPerTray: number;
  /** Finished sub-recipe quantity needed for the whole batch, in outputUom. */
  requiredQty: number;
  /** Scaled cost of the sub-recipe for the whole batch. */
  lineCostAed: number;
  notes: string | null;
  componentCount: number;
}

export type BreakdownRow = MaterialBreakdownRow | SubRecipeBreakdownRow;

export interface DishCosting {
  dishId: number;
  trays: number;
  rows: BreakdownRow[];
  costPerTrayAed: number;
  totalBatchCostAed: number;
  foodCostPct: number | null;
  targetFoodCostPct: number;
  /** Actual food cost % minus target food cost %, in percentage points. */
  variancePts: number | null;
  overTarget: boolean;
  grossProfitPerTrayAed: number | null;
  reorderItems: number;
  reorderPacks: number;
  reorderValueAed: number;
  materialCount: number;
  subRecipeCount: number;
  stockChecks: StockCheck[];
}

interface MaterialAccumulator {
  gross: number;
  net: number;
  cost: number;
  usedIn: Set<string>;
  lines: number;
}

/**
 * Cost a dish for a given tray count.
 *
 *   Normalized_Net_Qty   = Net_Qty_Per_Tray * Tray_Count * UOM_Factor
 *   Gross_Required_Qty   = Normalized_Net_Qty / (Edible_Yield_Pct / 100)
 *   Line_Cost_AED        = Gross_Required_Qty * Unit_Price_AED
 *
 * Sub-recipes are scaled by (required qty / output qty). Their raw
 * ingredients are expanded so stock and reorder checks see every material.
 */
export function costDish(
  dish: Dish,
  trays: number,
  materialsById: Map<number, RawMaterial>,
  subRecipesById: Map<number, SubRecipe>,
  subRecipeCosts?: Map<number, SubRecipeCost>,
): DishCosting {
  const trayCount = Number.isFinite(trays) && trays > 0 ? trays : 0;
  const rows: BreakdownRow[] = [];
  const materialRows: MaterialBreakdownRow[] = [];
  const accumulators = new Map<number, MaterialAccumulator>();
  let subRecipeCount = 0;

  const addDemand = (materialId: number, net: number, gross: number, cost: number, source: string) => {
    let acc = accumulators.get(materialId);
    if (!acc) {
      acc = { gross: 0, net: 0, cost: 0, usedIn: new Set<string>(), lines: 0 };
      accumulators.set(materialId, acc);
    }
    acc.gross += gross;
    acc.net += net;
    acc.cost += cost;
    acc.usedIn.add(source);
    acc.lines += 1;
  };

  const makeMaterialRow = (
    material: RawMaterial,
    details: {
      key: string;
      parentSubRecipeId: number | null;
      inputUom: InputUom;
      netQtyPerTray: number;
      grossRequiredQty: number;
      lineCostAed: number;
    },
  ): MaterialBreakdownRow => {
    const row: MaterialBreakdownRow = {
      kind: 'material',
      key: details.key,
      raw_material_id: material.id,
      parentSubRecipeId: details.parentSubRecipeId,
      itemCode: material.item_code,
      name: material.name,
      category: material.category,
      storageLocation: material.storage_location,
      baseUom: material.base_uom,
      unitPriceAed: material.unit_price_aed,
      packSize: material.purchase_pack_size,
      expiryDate: material.nearest_expiry_date,
      isActive: material.is_active,
      inputUom: details.inputUom,
      netQtyPerTray: details.netQtyPerTray,
      yieldPct: material.edible_yield_pct,
      grossRequiredQty: details.grossRequiredQty,
      lineCostAed: details.lineCostAed,
      stock: {
        raw_material_id: material.id,
        grossRequiredQty: 0,
        netRequiredQty: 0,
        lineCostAed: 0,
        freeAvailableStock: 0,
        minStockKeep: material.min_stock_keep,
        totalDemandQty: 0,
        exactNetShortage: 0,
        recommendedOrderPacks: 0,
        roundedOrderQty: 0,
        orderCostAed: 0,
        status: 'in-stock',
        usedIn: [],
        demandLineCount: 0,
      },
    };
    materialRows.push(row);
    return row;
  };

  dish.items.forEach((item, index) => {
    if (item.raw_material_id !== null) {
      const material = materialsById.get(item.raw_material_id);
      if (!material) return;
      const netBaseQty = toBaseQty(item.net_qty_per_tray, item.input_uom) * trayCount;
      const yieldPct = material.edible_yield_pct > 0 ? material.edible_yield_pct : 100;
      const grossRequiredQty = netBaseQty / (yieldPct / 100);
      const lineCostAed = grossRequiredQty * material.unit_price_aed;
      addDemand(material.id, netBaseQty, grossRequiredQty, lineCostAed, 'Direct');
      rows.push(
        makeMaterialRow(material, {
          key: `mat-${index}-${material.id}`,
          parentSubRecipeId: null,
          inputUom: item.input_uom,
          netQtyPerTray: item.net_qty_per_tray,
          grossRequiredQty,
          lineCostAed,
        }),
      );
      return;
    }

    if (item.sub_recipe_id !== null) {
      const sub = subRecipesById.get(item.sub_recipe_id);
      if (!sub) return;
      const subCost = subRecipeCosts?.get(sub.id) ?? computeSubRecipeCost(sub, materialsById);
      const requiredQty = toBaseQty(item.net_qty_per_tray, item.input_uom) * trayCount;
      const scale = sub.output_qty > 0 ? requiredQty / sub.output_qty : 0;
      const subLineCost = requiredQty * subCost.unitCostAed;
      rows.push({
        kind: 'subrecipe',
        key: `sub-${index}-${sub.id}`,
        subRecipeId: sub.id,
        itemCode: sub.code,
        name: sub.name,
        outputUom: sub.output_uom,
        unitCostAed: subCost.unitCostAed,
        inputUom: item.input_uom,
        netQtyPerTray: item.net_qty_per_tray,
        requiredQty,
        lineCostAed: subLineCost,
        notes: sub.notes,
        componentCount: subCost.components.length,
      });
      subRecipeCount += 1;

      subCost.components.forEach((component, componentIndex) => {
        const material = materialsById.get(component.raw_material_id);
        if (!material) return;
        const netBaseQty = component.netBaseQty * scale;
        const grossRequiredQty = component.grossBaseQty * scale;
        const lineCostAed = grossRequiredQty * material.unit_price_aed;
        addDemand(material.id, netBaseQty, grossRequiredQty, lineCostAed, sub.name);
        rows.push(
          makeMaterialRow(material, {
            key: `mat-${index}-${componentIndex}-${material.id}`,
            parentSubRecipeId: sub.id,
            inputUom: component.inputUom,
            netQtyPerTray: trayCount > 0 ? (component.netQty * scale) / trayCount : 0,
            grossRequiredQty,
            lineCostAed,
          }),
        );
      });
    }
  });

  // Stock checks run once per raw material on combined demand.
  const stockChecks: StockCheck[] = [];
  const checksByMaterial = new Map<number, StockCheck>();
  let totalBatchCostAed = 0;
  let reorderItems = 0;
  let reorderPacks = 0;
  let reorderValueAed = 0;

  for (const [materialId, acc] of accumulators) {
    const material = materialsById.get(materialId);
    if (!material) continue;
    const check = computeStockCheck(material, acc.gross);
    const fullCheck: StockCheck = {
      ...check,
      raw_material_id: materialId,
      grossRequiredQty: acc.gross,
      netRequiredQty: acc.net,
      lineCostAed: acc.cost,
      minStockKeep: material.min_stock_keep,
      usedIn: Array.from(acc.usedIn),
      demandLineCount: acc.lines,
    };
    checksByMaterial.set(materialId, fullCheck);
    stockChecks.push(fullCheck);
    totalBatchCostAed += acc.cost;
    if (fullCheck.recommendedOrderPacks > 0) {
      reorderItems += 1;
      reorderPacks += fullCheck.recommendedOrderPacks;
      reorderValueAed += fullCheck.orderCostAed;
    }
  }

  for (const row of materialRows) {
    const check = checksByMaterial.get(row.raw_material_id);
    if (check) row.stock = check;
  }

  const costPerTrayAed = trayCount > 0 ? totalBatchCostAed / trayCount : 0;
  const sellingPrice = dish.selling_price_per_tray_aed;
  const foodCostPct = sellingPrice > 0 ? (costPerTrayAed / sellingPrice) * 100 : null;
  const target = dish.target_food_cost_pct;
  const variancePts = foodCostPct !== null ? foodCostPct - target : null;

  return {
    dishId: dish.id,
    trays: trayCount,
    rows,
    costPerTrayAed,
    totalBatchCostAed,
    foodCostPct,
    targetFoodCostPct: target,
    variancePts,
    overTarget: variancePts !== null && variancePts > EPSILON,
    grossProfitPerTrayAed: sellingPrice > 0 ? sellingPrice - costPerTrayAed : null,
    reorderItems,
    reorderPacks,
    reorderValueAed,
    materialCount: accumulators.size,
    subRecipeCount,
    stockChecks,
  };
}
