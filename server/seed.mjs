/**
 * Demo data for KitchenMRP Phase 1 (Intercat Hospitality).
 * 20 raw materials, 2 sub-recipes and 4 UAE catering dishes.
 * Stock levels are set so that shortages and target warnings show on load.
 */

function dateFromToday(days) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// [item_code, name, category, base_uom, unit_price_aed, edible_yield_pct, purchase_pack_size,
//  stock_on_hand, reserved_stock, min_stock_keep, storage_location, expiry_in_days | null, is_active]
const RAW_MATERIALS = [
  ['RAW-1001', 'Chicken Whole Fresh', 'Meat', 'kg', 13.5, 72, 10, 2.0, 0.5, 15, 'Chiller', 2, 1],
  ['RAW-1002', 'Mutton Shoulder Bone-In', 'Meat', 'kg', 32.0, 68, 12, 8.0, 1.0, 10, 'Freezer', 45, 1],
  ['RAW-1003', 'Beef Mince Lean', 'Meat', 'kg', 28.5, 96, 5, 7.0, 1.5, 8, 'Chiller', 1, 1],
  ['RAW-2001', 'Onion UAE', 'Produce', 'kg', 2.8, 88, 10, 34.0, 4.0, 20, 'Dry Store', null, 1],
  ['RAW-2002', 'Tomato Local', 'Produce', 'kg', 4.5, 92, 5, 9.0, 1.5, 8, 'Chiller', 4, 1],
  ['RAW-2003', 'Garlic Peeled', 'Produce', 'kg', 14.0, 95, 1, 3.8, 0.5, 3, 'Chiller', 7, 1],
  ['RAW-2004', 'Ginger Fresh', 'Produce', 'kg', 12.5, 85, 1, 2.2, 0.5, 2, 'Chiller', 6, 1],
  ['RAW-2005', 'Coriander Leaves', 'Produce', 'kg', 9.0, 80, 1, 1.6, 0.2, 1, 'Chiller', 2, 1],
  ['RAW-3001', 'Basmati Rice Premium', 'Dry Goods', 'kg', 6.75, 100, 25, 22.0, 6.0, 25, 'Dry Store', null, 1],
  ['RAW-3002', 'Toor Dal Split', 'Dry Goods', 'kg', 9.8, 100, 5, 9.0, 1.5, 6, 'Dry Store', 180, 1],
  ['RAW-3003', 'Sunflower Cooking Oil', 'Dry Goods', 'L', 8.4, 100, 5, 14.0, 2.0, 10, 'Dry Store', 240, 1],
  ['RAW-3004', 'Garam Masala Powder', 'Dry Goods', 'kg', 42.0, 100, 1, 1.3, 0.2, 1, 'Dry Store', 120, 1],
  ['RAW-3005', 'Kashmiri Chilli Powder', 'Dry Goods', 'kg', 28.0, 100, 1, 2.2, 0.3, 1, 'Dry Store', 150, 1],
  ['RAW-3006', 'Cashew Nuts W320', 'Dry Goods', 'kg', 58.0, 100, 1, 2.4, 0.4, 1, 'Dry Store', 90, 1],
  ['RAW-3007', 'Lasagne Pasta Sheets', 'Dry Goods', 'kg', 12.0, 100, 5, 4.0, 0.5, 3, 'Dry Store', 200, 1],
  ['RAW-4001', 'Butter Unsalted', 'Dairy', 'kg', 34.0, 100, 5, 3.2, 0.8, 4, 'Chiller', 20, 1],
  ['RAW-4002', 'Cooking Cream', 'Dairy', 'L', 21.0, 100, 12, 9.0, 2.0, 12, 'Chiller', 8, 1],
  ['RAW-4003', 'Cheddar Cheese Block', 'Dairy', 'kg', 36.0, 100, 5, 2.2, 0.4, 2, 'Chiller', 15, 1],
  ['RAW-5001', 'Aluminium Tray 1/1 GN', 'Packaging', 'pcs', 6.5, 100, 50, 70, 15, 100, 'Dry Store', null, 1],
  ['RAW-5002', 'Aluminium Foil Lid 1/1 GN', 'Packaging', 'pcs', 2.25, 100, 100, 260, 30, 100, 'Dry Store', null, 1],
];

const SUB_RECIPES = [
  {
    code: 'SUB-2001',
    name: 'Biryani Masala Paste',
    output_qty: 2.0,
    output_uom: 'kg',
    notes: 'Slow-cooked onion-tomato masala base for biryani. Yields 2 kg after reduction.',
    items: [
      ['RAW-2001', 1.2, 'kg'],
      ['RAW-2003', 0.25, 'kg'],
      ['RAW-2004', 0.25, 'kg'],
      ['RAW-2002', 0.6, 'kg'],
      ['RAW-3004', 0.08, 'kg'],
      ['RAW-3005', 0.1, 'kg'],
      ['RAW-3003', 0.35, 'L'],
      ['RAW-2005', 0.1, 'kg'],
    ],
  },
  {
    code: 'SUB-2002',
    name: 'Makhani Gravy Base',
    output_qty: 4.0,
    output_uom: 'L',
    notes: 'Silky tomato-butter gravy, simmered and strained. Yields 4 L.',
    items: [
      ['RAW-2002', 2.2, 'kg'],
      ['RAW-4001', 0.4, 'kg'],
      ['RAW-4002', 0.6, 'L'],
      ['RAW-3006', 0.25, 'kg'],
      ['RAW-2001', 0.8, 'kg'],
      ['RAW-2003', 0.15, 'kg'],
      ['RAW-2004', 0.1, 'kg'],
      ['RAW-3005', 0.05, 'kg'],
      ['RAW-3004', 0.03, 'kg'],
      ['RAW-3003', 0.2, 'L'],
    ],
  },
];

const DISHES = [
  {
    code: 'DISH-101',
    name: 'Chicken Biryani',
    category: 'Rice & Biryani',
    target_food_cost_pct: 30,
    selling_price_per_tray_aed: 210,
    items: [
      { raw: 'RAW-1001', qty: 1.4, uom: 'kg' },
      { raw: 'RAW-3001', qty: 1.0, uom: 'kg' },
      { sub: 'SUB-2001', qty: 350, uom: 'g' },
      { raw: 'RAW-3003', qty: 120, uom: 'ml' },
      { raw: 'RAW-2001', qty: 300, uom: 'g' },
      { raw: 'RAW-5001', qty: 1, uom: 'pcs' },
      { raw: 'RAW-5002', qty: 1, uom: 'pcs' },
    ],
  },
  {
    code: 'DISH-102',
    name: 'Mutton Mandi',
    category: 'Rice & Biryani',
    target_food_cost_pct: 32,
    selling_price_per_tray_aed: 285,
    items: [
      { raw: 'RAW-1002', qty: 1.5, uom: 'kg' },
      { raw: 'RAW-3001', qty: 1.1, uom: 'kg' },
      { raw: 'RAW-2001', qty: 250, uom: 'g' },
      { raw: 'RAW-3003', qty: 100, uom: 'ml' },
      { raw: 'RAW-3004', qty: 30, uom: 'g' },
      { raw: 'RAW-3005', qty: 20, uom: 'g' },
      { raw: 'RAW-4001', qty: 60, uom: 'g' },
      { raw: 'RAW-5001', qty: 1, uom: 'pcs' },
      { raw: 'RAW-5002', qty: 1, uom: 'pcs' },
    ],
  },
  {
    code: 'DISH-103',
    name: 'Beef Lasagna',
    category: 'Bakes & Pastas',
    target_food_cost_pct: 30,
    selling_price_per_tray_aed: 265,
    items: [
      { raw: 'RAW-1003', qty: 1.2, uom: 'kg' },
      { raw: 'RAW-3007', qty: 350, uom: 'g' },
      { raw: 'RAW-2002', qty: 900, uom: 'g' },
      { raw: 'RAW-2001', qty: 300, uom: 'g' },
      { raw: 'RAW-2003', qty: 60, uom: 'g' },
      { raw: 'RAW-4001', qty: 100, uom: 'g' },
      { raw: 'RAW-4003', qty: 350, uom: 'g' },
      { raw: 'RAW-4002', qty: 300, uom: 'ml' },
      { raw: 'RAW-3003', qty: 50, uom: 'ml' },
      { raw: 'RAW-5001', qty: 1, uom: 'pcs' },
      { raw: 'RAW-5002', qty: 1, uom: 'pcs' },
    ],
  },
  {
    code: 'DISH-104',
    name: 'Dal Fry',
    category: 'Indian Curries',
    target_food_cost_pct: 28,
    selling_price_per_tray_aed: 95,
    items: [
      { raw: 'RAW-3002', qty: 800, uom: 'g' },
      { sub: 'SUB-2002', qty: 400, uom: 'ml' },
      { raw: 'RAW-2001', qty: 200, uom: 'g' },
      { raw: 'RAW-2003', qty: 40, uom: 'g' },
      { raw: 'RAW-2004', qty: 30, uom: 'g' },
      { raw: 'RAW-3005', qty: 10, uom: 'g' },
      { raw: 'RAW-3004', qty: 10, uom: 'g' },
      { raw: 'RAW-2005', qty: 20, uom: 'g' },
      { raw: 'RAW-3003', qty: 60, uom: 'ml' },
      { raw: 'RAW-5001', qty: 1, uom: 'pcs' },
      { raw: 'RAW-5002', qty: 1, uom: 'pcs' },
    ],
  },
];

// Demo event for the Phase 2 Event / Menu Planner, created as a Draft so the
// picking list, shortages and "Confirm & Reserve Stock" flow show on load.
const EVENTS = [
  {
    event_name: 'Al Noor Wedding Reception',
    client_name: 'Al Noor Events & Catering',
    event_date_in_days: 9,
    dishes: [
      ['DISH-101', 30],
      ['DISH-104', 20],
      ['DISH-102', 10],
    ],
  },
];

export function seedDatabase(db) {
  const insertMaterial = db.prepare(`
    INSERT INTO Raw_Materials
      (item_code, name, category, base_uom, unit_price_aed, edible_yield_pct, purchase_pack_size,
       stock_on_hand, reserved_stock, min_stock_keep, storage_location, nearest_expiry_date, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertSubRecipe = db.prepare(
    'INSERT INTO Sub_Recipes (code, name, output_qty, output_uom, notes) VALUES (?, ?, ?, ?, ?)',
  );
  const insertSubItem = db.prepare(
    'INSERT INTO Sub_Recipe_Items (sub_recipe_id, raw_material_id, net_qty, input_uom) VALUES (?, ?, ?, ?)',
  );
  const insertDish = db.prepare(`
    INSERT INTO Dishes (code, name, category, target_food_cost_pct, selling_price_per_tray_aed)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertDishItem = db.prepare(`
    INSERT INTO Recipe_Items (dish_id, raw_material_id, sub_recipe_id, net_qty_per_tray, input_uom)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertEvent = db.prepare(`
    INSERT INTO Events (event_name, client_name, event_date, status)
    VALUES (?, ?, ?, 'Draft')
  `);
  const insertEventDish = db.prepare('INSERT INTO Event_Dishes (event_id, dish_id, tray_count) VALUES (?, ?, ?)');

  db.exec('BEGIN');
  try {
    const materialIds = new Map();
    const dishIds = new Map();
    for (const [code, name, category, baseUom, price, yieldPct, packSize, stock, reserved, minKeep, storage, expiryDays, active] of RAW_MATERIALS) {
      const result = insertMaterial.run(
        code,
        name,
        category,
        baseUom,
        price,
        yieldPct,
        packSize,
        stock,
        reserved,
        minKeep,
        storage,
        expiryDays === null ? null : dateFromToday(expiryDays),
        active,
      );
      materialIds.set(code, Number(result.lastInsertRowid));
    }

    const subRecipeIds = new Map();
    for (const sub of SUB_RECIPES) {
      const result = insertSubRecipe.run(sub.code, sub.name, sub.output_qty, sub.output_uom, sub.notes);
      const subId = Number(result.lastInsertRowid);
      subRecipeIds.set(sub.code, subId);
      for (const [rawCode, netQty, inputUom] of sub.items) {
        insertSubItem.run(subId, materialIds.get(rawCode), netQty, inputUom);
      }
    }

    for (const dish of DISHES) {
      const result = insertDish.run(dish.code, dish.name, dish.category, dish.target_food_cost_pct, dish.selling_price_per_tray_aed);
      const dishId = Number(result.lastInsertRowid);
      dishIds.set(dish.code, dishId);
      for (const item of dish.items) {
        if (item.raw) {
          insertDishItem.run(dishId, materialIds.get(item.raw), null, item.qty, item.uom);
        } else {
          insertDishItem.run(dishId, null, subRecipeIds.get(item.sub), item.qty, item.uom);
        }
      }
    }

    for (const event of EVENTS) {
      const result = insertEvent.run(event.event_name, event.client_name, dateFromToday(event.event_date_in_days));
      const eventId = Number(result.lastInsertRowid);
      for (const [dishCode, trays] of event.dishes) {
        insertEventDish.run(eventId, dishIds.get(dishCode), trays);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
