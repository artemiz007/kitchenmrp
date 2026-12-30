/**
 * Server-side event costing engine (Phase 2).
 *
 * Mirrors the gross-demand math of the client engine (src/lib/costing.ts):
 *   Normalized_Net_Qty = Net_Qty_Per_Tray * Tray_Count * UOM_Factor
 *   Gross_Required_Qty = Normalized_Net_Qty / (Edible_Yield_Pct / 100)
 *   Sub-recipes are scaled by (required output / batch output).
 *
 * The server uses it to build the immutable locked cost snapshot when an
 * event is confirmed, so reserved quantities and locked costs never depend
 * on data sent by the browser.
 */

const UOM_FACTOR = { g: 0.001, kg: 1, ml: 0.001, L: 1, pcs: 1 };

function round(value, decimals = 6) {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}

function factor(uom) {
  return UOM_FACTOR[uom] ?? 1;
}

/** Unit cost (per kg or per L of finished output) and gross base qty of every component. */
function computeSubRecipeCosts(subRecipes, materialsById) {
  const map = new Map();
  for (const sub of subRecipes) {
    let batchCost = 0;
    const components = sub.items.map((item) => {
      const material = materialsById.get(item.raw_material_id);
      const netBaseQty = item.net_qty * factor(item.input_uom);
      const yieldPct = material && material.edible_yield_pct > 0 ? material.edible_yield_pct : 100;
      const grossBaseQty = netBaseQty / (yieldPct / 100);
      batchCost += grossBaseQty * (material?.unit_price_aed ?? 0);
      return { raw_material_id: item.raw_material_id, grossBaseQty };
    });
    map.set(sub.id, {
      unitCostAed: sub.output_qty > 0 ? batchCost / sub.output_qty : 0,
      components,
    });
  }
  return map;
}

/**
 * Build the locked cost snapshot for an event.
 *
 * @param {object} params
 * @param {number} params.eventId
 * @param {string} params.eventName
 * @param {string} params.clientName
 * @param {string} params.eventDate
 * @param {{ dish_id: number, tray_count: number }[]} params.eventDishes
 * @param {object[]} params.dishes      Serialized dishes (listDishes shape).
 * @param {object[]} params.subRecipes  Serialized sub-recipes (listSubRecipes shape).
 * @param {object[]} params.materials   Serialized raw materials (listMaterials shape).
 * @param {string} [params.lockedAt]
 */
export function computeEventSnapshot({
  eventId,
  eventName,
  clientName,
  eventDate,
  eventDishes,
  dishes,
  subRecipes,
  materials,
  lockedAt,
}) {
  const materialsById = new Map(materials.map((m) => [m.id, m]));
  const subRecipesById = new Map(subRecipes.map((s) => [s.id, s]));
  const dishesById = new Map(dishes.map((d) => [d.id, d]));
  const subCosts = computeSubRecipeCosts(subRecipes, materialsById);

  /** @type {Map<number, { gross: number, cost: number, usedIn: Set<string> }>} */
  const totals = new Map();
  const snapshotDishes = [];
  let totalCost = 0;
  let totalSelling = 0;
  let totalTrays = 0;

  for (const line of eventDishes) {
    const dish = dishesById.get(line.dish_id);
    if (!dish) throw new Error(`Dish ${line.dish_id} no longer exists.`);
    const trays = Number(line.tray_count);
    let dishCost = 0;
    /** @type {Map<number, { gross: number, cost: number }>} */
    const dishMaterials = new Map();

    const add = (material, grossQty) => {
      const cost = grossQty * material.unit_price_aed;
      dishCost += cost;
      let own = dishMaterials.get(material.id);
      if (!own) {
        own = { gross: 0, cost: 0 };
        dishMaterials.set(material.id, own);
      }
      own.gross += grossQty;
      own.cost += cost;
      let acc = totals.get(material.id);
      if (!acc) {
        acc = { gross: 0, cost: 0, usedIn: new Set() };
        totals.set(material.id, acc);
      }
      acc.gross += grossQty;
      acc.cost += cost;
      acc.usedIn.add(`${dish.code} ${dish.name}`);
    };

    for (const item of dish.items) {
      if (item.raw_material_id !== null) {
        const material = materialsById.get(item.raw_material_id);
        if (!material) continue;
        const netBaseQty = item.net_qty_per_tray * factor(item.input_uom) * trays;
        const yieldPct = material.edible_yield_pct > 0 ? material.edible_yield_pct : 100;
        add(material, netBaseQty / (yieldPct / 100));
        continue;
      }
      if (item.sub_recipe_id !== null) {
        const sub = subRecipesById.get(item.sub_recipe_id);
        if (!sub) continue;
        const subCost = subCosts.get(sub.id);
        if (!subCost) continue;
        const requiredQty = item.net_qty_per_tray * factor(item.input_uom) * trays;
        const scale = sub.output_qty > 0 ? requiredQty / sub.output_qty : 0;
        for (const component of subCost.components) {
          const material = materialsById.get(component.raw_material_id);
          if (!material) continue;
          add(material, component.grossBaseQty * scale);
        }
      }
    }

    const costPerTray = trays > 0 ? dishCost / trays : 0;
    const sellingPrice = dish.selling_price_per_tray_aed;
    snapshotDishes.push({
      dish_id: dish.id,
      code: dish.code,
      name: dish.name,
      category: dish.category,
      tray_count: trays,
      selling_price_per_tray_aed: sellingPrice,
      target_food_cost_pct: dish.target_food_cost_pct,
      cost_per_tray_aed: round(costPerTray, 4),
      line_total_aed: round(dishCost, 4),
      food_cost_pct: sellingPrice > 0 ? round((costPerTray / sellingPrice) * 100, 4) : null,
      materials: [...dishMaterials.entries()]
        .map(([materialId, own]) => {
          const material = materialsById.get(materialId);
          return {
            raw_material_id: materialId,
            item_code: material.item_code,
            name: material.name,
            base_uom: material.base_uom,
            unit_price_aed: material.unit_price_aed,
            gross_qty: round(own.gross, 6),
            cost_aed: round(own.cost, 4),
          };
        })
        .sort((a, b) => a.item_code.localeCompare(b.item_code)),
    });

    totalCost += dishCost;
    totalSelling += sellingPrice * trays;
    totalTrays += trays;
  }

  const snapshotMaterials = [...totals.entries()]
    .map(([materialId, acc]) => {
      const material = materialsById.get(materialId);
      return {
        raw_material_id: materialId,
        item_code: material.item_code,
        name: material.name,
        category: material.category,
        base_uom: material.base_uom,
        storage_location: material.storage_location,
        purchase_pack_size: material.purchase_pack_size,
        unit_price_aed: material.unit_price_aed,
        gross_qty: round(acc.gross, 6),
        cost_aed: round(acc.cost, 4),
        used_in: [...acc.usedIn].sort(),
      };
    })
    .sort((a, b) => a.item_code.localeCompare(b.item_code));

  return {
    version: 1,
    locked_at: lockedAt ?? new Date().toISOString(),
    event_id: eventId,
    event_name: eventName,
    client_name: clientName,
    event_date: eventDate,
    dishes: snapshotDishes,
    materials: snapshotMaterials,
    totals: {
      total_trays: totalTrays,
      cost_aed: round(totalCost, 4),
      selling_aed: round(totalSelling, 4),
      margin_aed: round(totalSelling - totalCost, 4),
      food_cost_pct: totalSelling > 0 ? round((totalCost / totalSelling) * 100, 4) : null,
    },
  };
}
