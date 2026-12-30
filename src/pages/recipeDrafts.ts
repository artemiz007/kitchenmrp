import { UOM_BASE, toBaseQty, type SubRecipeCost } from '../lib/costing';
import type {
  BaseUom,
  Dish,
  DishInput,
  InputUom,
  RawMaterial,
  RecipeItem,
  SubOutputUom,
  SubRecipe,
  SubRecipeInput,
  SubRecipeItem,
} from '../lib/types';

const EPSILON = 1e-9;

export const DEFAULT_DISH_TARGET_FC = 30;

let lineSeq = 0;

function newLineKey(): string {
  lineSeq += 1;
  return `line-${lineSeq}`;
}

export interface LineDraft {
  key: string;
  kind: 'material' | 'subrecipe';
  refId: number | null;
  qty: string;
  uom: InputUom;
}

export interface DishDraft {
  kind: 'dish';
  id: number | null;
  code: string;
  name: string;
  category: string;
  targetFC: string;
  sellingPrice: string;
  lines: LineDraft[];
}

export interface SubDraft {
  kind: 'sub';
  id: number | null;
  code: string;
  name: string;
  outputQty: string;
  outputUom: SubOutputUom;
  notes: string;
  lines: LineDraft[];
}

export type RecipeDraft = DishDraft | SubDraft;

/* ------------------------------------------------------------------ */
/* Draft construction                                                  */
/* ------------------------------------------------------------------ */

export function defaultLineUom(base: BaseUom): InputUom {
  if (base === 'kg') return 'g';
  if (base === 'L') return 'ml';
  return 'pcs';
}

export function emptyLine(kind: 'material' | 'subrecipe', uom: InputUom = 'g'): LineDraft {
  return { key: newLineKey(), kind, refId: null, qty: '', uom };
}

function nextNumericCode(prefix: string, codes: string[], floor: number, digits: number): string {
  let max = floor;
  const pattern = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  for (const code of codes) {
    const match = pattern.exec(code.trim());
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}-${String(max + 1).padStart(digits, '0')}`;
}

export function nextDishCode(dishes: Dish[]): string {
  return nextNumericCode('DISH', dishes.map((dish) => dish.code), 100, 3);
}

export function nextSubCode(subRecipes: SubRecipe[]): string {
  return nextNumericCode('SUB', subRecipes.map((sub) => sub.code), 2000, 4);
}

export function dishToDraft(dish: Dish): DishDraft {
  return {
    kind: 'dish',
    id: dish.id,
    code: dish.code,
    name: dish.name,
    category: dish.category,
    targetFC: String(dish.target_food_cost_pct),
    sellingPrice: String(dish.selling_price_per_tray_aed),
    lines: dish.items.map((item) => {
      const isSub = item.sub_recipe_id !== null;
      return {
        key: newLineKey(),
        kind: isSub ? 'subrecipe' : 'material',
        refId: isSub ? item.sub_recipe_id : item.raw_material_id,
        qty: String(item.net_qty_per_tray),
        uom: item.input_uom,
      };
    }),
  };
}

export function subToDraft(sub: SubRecipe): SubDraft {
  return {
    kind: 'sub',
    id: sub.id,
    code: sub.code,
    name: sub.name,
    outputQty: String(sub.output_qty),
    outputUom: sub.output_uom,
    notes: sub.notes ?? '',
    lines: sub.items.map((item) => ({
      key: newLineKey(),
      kind: 'material' as const,
      refId: item.raw_material_id,
      qty: String(item.net_qty),
      uom: item.input_uom,
    })),
  };
}

export function newDishDraft(dishes: Dish[]): DishDraft {
  return {
    kind: 'dish',
    id: null,
    code: nextDishCode(dishes),
    name: '',
    category: '',
    targetFC: String(DEFAULT_DISH_TARGET_FC),
    sellingPrice: '',
    lines: [emptyLine('material')],
  };
}

export function newSubDraft(subRecipes: SubRecipe[]): SubDraft {
  return {
    kind: 'sub',
    id: null,
    code: nextSubCode(subRecipes),
    name: '',
    outputQty: '1',
    outputUom: 'kg',
    notes: '',
    lines: [emptyLine('material')],
  };
}

/* ------------------------------------------------------------------ */
/* Live estimates                                                      */
/* ------------------------------------------------------------------ */

function parseDecimal(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function parsePositiveNumber(raw: string): number | null {
  const value = parseDecimal(raw);
  if (value === null || value <= 0 || value > 1e9) return null;
  return value;
}

export interface LineEstimate {
  /** Line cost in AED, or null when the line is incomplete. */
  costAed: number | null;
  /** Net quantity converted to base UOM (per tray for dishes, per batch for sub-recipes). */
  netBaseQty: number | null;
  /** Yield-adjusted quantity in base UOM. */
  grossBaseQty: number | null;
}

const EMPTY_ESTIMATE: LineEstimate = { costAed: null, netBaseQty: null, grossBaseQty: null };

export function estimateLine(
  line: LineDraft,
  materialsById: Map<number, RawMaterial>,
  subCosts: Map<number, SubRecipeCost>,
): LineEstimate {
  if (line.refId === null) return EMPTY_ESTIMATE;
  const qty = parsePositiveNumber(line.qty);
  if (qty === null) return EMPTY_ESTIMATE;

  if (line.kind === 'material') {
    const material = materialsById.get(line.refId);
    if (!material) return EMPTY_ESTIMATE;
    const netBaseQty = toBaseQty(qty, line.uom);
    const yieldPct = material.edible_yield_pct > 0 ? material.edible_yield_pct : 100;
    const grossBaseQty = netBaseQty / (yieldPct / 100);
    return { costAed: grossBaseQty * material.unit_price_aed, netBaseQty, grossBaseQty };
  }

  const subCost = subCosts.get(line.refId);
  if (!subCost) return EMPTY_ESTIMATE;
  const netBaseQty = toBaseQty(qty, line.uom);
  return { costAed: netBaseQty * subCost.unitCostAed, netBaseQty, grossBaseQty: netBaseQty };
}

export interface DraftSummary {
  lineEstimates: LineEstimate[];
  /** Dish: cost of one tray. Sub-recipe: cost of one full batch. */
  totalAed: number;
  /** Dish: cost per tray. Sub-recipe: cost per 1 output unit (kg or L). */
  unitCostAed: number;
  foodCostPct: number | null;
  targetFoodCostPct: number | null;
  overTarget: boolean;
  marginPerTrayAed: number | null;
  outputQty: number | null;
}

export function summarizeDraft(
  draft: RecipeDraft,
  materialsById: Map<number, RawMaterial>,
  subCosts: Map<number, SubRecipeCost>,
): DraftSummary {
  const lineEstimates = draft.lines.map((line) => estimateLine(line, materialsById, subCosts));
  const totalAed = lineEstimates.reduce((sum, estimate) => sum + (estimate.costAed ?? 0), 0);

  if (draft.kind === 'dish') {
    const selling = parsePositiveNumber(draft.sellingPrice);
    const targetRaw = parseDecimal(draft.targetFC);
    const targetFoodCostPct = targetRaw !== null && targetRaw > 0 && targetRaw <= 100 ? targetRaw : null;
    const foodCostPct = selling !== null ? (totalAed / selling) * 100 : null;
    const overTarget = foodCostPct !== null && targetFoodCostPct !== null && foodCostPct > targetFoodCostPct + EPSILON;
    return {
      lineEstimates,
      totalAed,
      unitCostAed: totalAed,
      foodCostPct,
      targetFoodCostPct,
      overTarget,
      marginPerTrayAed: selling !== null ? selling - totalAed : null,
      outputQty: null,
    };
  }

  const outputQty = parsePositiveNumber(draft.outputQty);
  return {
    lineEstimates,
    totalAed,
    unitCostAed: outputQty !== null ? totalAed / outputQty : 0,
    foodCostPct: null,
    targetFoodCostPct: null,
    overTarget: false,
    marginPerTrayAed: null,
    outputQty,
  };
}

/* ------------------------------------------------------------------ */
/* Validation & payload building                                       */
/* ------------------------------------------------------------------ */

function checkLines(
  lines: LineDraft[],
  materialsById: Map<number, RawMaterial>,
  subRecipesById: Map<number, SubRecipe> | null,
  qtyLabel: string,
  errors: Record<string, string>,
): { materialLines: Array<{ line: LineDraft; material: RawMaterial; qty: number }>; subLines: Array<{ line: LineDraft; sub: SubRecipe; qty: number }> } {
  const materialLines: Array<{ line: LineDraft; material: RawMaterial; qty: number }> = [];
  const subLines: Array<{ line: LineDraft; sub: SubRecipe; qty: number }> = [];

  for (const line of lines) {
    const errorKey = `line-${line.key}`;
    if (line.refId === null) {
      errors[errorKey] = 'Choose an ingredient for this line.';
      continue;
    }
    if (line.kind === 'subrecipe') {
      if (!subRecipesById) {
        errors[errorKey] = 'Sub-recipes can go into a dish, not into another sub-recipe. Choose a raw material.';
        continue;
      }
      const sub = subRecipesById.get(line.refId);
      if (!sub) {
        errors[errorKey] = 'This sub-recipe no longer exists. Remove the line.';
        continue;
      }
      if (UOM_BASE[line.uom] !== sub.output_uom) {
        errors[errorKey] = `${sub.name} is measured in ${sub.output_uom}. Choose ${sub.output_uom === 'kg' ? 'g or kg' : 'ml or L'} for this line.`;
        continue;
      }
      const qty = parsePositiveNumber(line.qty);
      if (qty === null) {
        errors[errorKey] = `Enter ${qtyLabel} greater than 0.`;
        continue;
      }
      subLines.push({ line, sub, qty });
      continue;
    }

    const material = materialsById.get(line.refId);
    if (!material) {
      errors[errorKey] = 'This raw material no longer exists. Remove the line.';
      continue;
    }
    if (!subRecipesById && material.base_uom === 'pcs') {
      errors[errorKey] = `${material.name} is counted in pcs and cannot go into a sub-recipe. Add it straight to the dish instead.`;
      continue;
    }
    if (UOM_BASE[line.uom] !== material.base_uom) {
      const allowed = material.base_uom === 'kg' ? 'g or kg' : material.base_uom === 'L' ? 'ml or L' : 'pcs';
      errors[errorKey] = `${material.name} is stocked in ${material.base_uom}. Choose ${allowed} for this line.`;
      continue;
    }
    const qty = parsePositiveNumber(line.qty);
    if (qty === null) {
      errors[errorKey] = `Enter ${qtyLabel} greater than 0.`;
      continue;
    }
    materialLines.push({ line, material, qty });
  }

  return { materialLines, subLines };
}

export interface DishValidation {
  payload: DishInput | null;
  errors: Record<string, string>;
}

export function validateDishDraft(
  draft: DishDraft,
  materialsById: Map<number, RawMaterial>,
  subRecipesById: Map<number, SubRecipe>,
): DishValidation {
  const errors: Record<string, string> = {};
  const code = draft.code.trim().toUpperCase();
  const name = draft.name.trim();
  const category = draft.category.trim();

  if (!code) errors.code = 'Code is required, for example DISH-105.';
  else if (code.length > 40) errors.code = 'Code must be 40 characters or fewer.';
  if (!name) errors.name = 'Name is required.';
  else if (name.length > 120) errors.name = 'Name must be 120 characters or fewer.';
  if (!category) errors.category = 'Category is required, for example Rice & Biryani.';
  else if (category.length > 80) errors.category = 'Category must be 80 characters or fewer.';

  const targetRaw = parseDecimal(draft.targetFC);
  if (targetRaw === null || targetRaw <= 0 || targetRaw > 100) {
    errors.targetFC = 'Target food cost % must be greater than 0 and 100 or less.';
  }
  const selling = parsePositiveNumber(draft.sellingPrice);
  if (selling === null) errors.sellingPrice = 'Selling price per tray must be a number greater than 0.';

  if (draft.lines.length === 0) errors.lines = 'Add at least one ingredient to the dish.';
  const { materialLines, subLines } = checkLines(draft.lines, materialsById, subRecipesById, 'net quantity per tray', errors);

  if (Object.keys(errors).length > 0) return { payload: null, errors };

  const items: RecipeItem[] = [
    ...materialLines.map(({ line, material, qty }) => ({
      raw_material_id: material.id,
      sub_recipe_id: null,
      net_qty_per_tray: qty,
      input_uom: line.uom,
    })),
    ...subLines.map(({ line, sub, qty }) => ({
      raw_material_id: null,
      sub_recipe_id: sub.id,
      net_qty_per_tray: qty,
      input_uom: line.uom,
    })),
  ];

  return {
    payload: {
      code,
      name,
      category,
      target_food_cost_pct: targetRaw as number,
      selling_price_per_tray_aed: selling as number,
      items,
    },
    errors,
  };
}

export interface SubValidation {
  payload: SubRecipeInput | null;
  errors: Record<string, string>;
}

export function validateSubDraft(
  draft: SubDraft,
  materialsById: Map<number, RawMaterial>,
): SubValidation {
  const errors: Record<string, string> = {};
  const code = draft.code.trim().toUpperCase();
  const name = draft.name.trim();
  const notes = draft.notes.trim();

  if (!code) errors.code = 'Code is required, for example SUB-2003.';
  else if (code.length > 40) errors.code = 'Code must be 40 characters or fewer.';
  if (!name) errors.name = 'Name is required.';
  else if (name.length > 120) errors.name = 'Name must be 120 characters or fewer.';
  if (notes.length > 500) errors.notes = 'Notes must be 500 characters or fewer.';

  const outputQty = parsePositiveNumber(draft.outputQty);
  if (outputQty === null) errors.outputQty = 'Output quantity must be a number greater than 0.';

  if (draft.lines.length === 0) errors.lines = 'Add at least one raw material to the sub-recipe.';
  const { materialLines } = checkLines(draft.lines, materialsById, null, 'batch quantity', errors);

  if (Object.keys(errors).length > 0) return { payload: null, errors };

  const items: SubRecipeItem[] = materialLines.map(({ line, material, qty }) => ({
    raw_material_id: material.id,
    net_qty: qty,
    input_uom: line.uom,
  }));

  return {
    payload: {
      code,
      name,
      output_qty: outputQty as number,
      output_uom: draft.outputUom,
      notes: notes === '' ? null : notes,
      items,
    },
    errors,
  };
}
