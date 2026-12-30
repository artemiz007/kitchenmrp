import { openDatabase, DEFAULT_DB_PATH } from './db.mjs';
import { computeEventSnapshot } from './costing.mjs';

const CATEGORIES = ['Meat', 'Produce', 'Dry Goods', 'Dairy', 'Packaging'];
const BASE_UOMS = ['kg', 'L', 'pcs'];
const INPUT_UOMS = ['g', 'kg', 'ml', 'L', 'pcs'];
const INPUT_BASE = { g: 'kg', kg: 'kg', ml: 'L', L: 'L', pcs: 'pcs' };
const UOMS_FOR_BASE = { kg: 'g or kg', L: 'ml or L', pcs: 'pcs' };
const STORAGE_LOCATIONS = ['Chiller', 'Freezer', 'Dry Store'];
const SUB_OUTPUT_UOMS = ['kg', 'L'];
const EVENT_STATUSES = ['Draft', 'Confirmed', 'Issued_to_Kitchen', 'Completed'];
const STATUS_LABELS = {
  Draft: 'Draft',
  Confirmed: 'Confirmed',
  Issued_to_Kitchen: 'Issued to the kitchen',
  Completed: 'Completed',
};
const EPSILON = 1e-9;
const BODY_LIMIT = 1_000_000;
const IMPORT_BODY_LIMIT = 8_000_000;
const MAX_TRAYS_PER_LINE = 100_000;

const ROLE_PROFILES = {
  admin: { user_name: 'Ayesha Rahman', role: 'Admin / Cost Controller' },
  chef: { user_name: 'Chef Vikram Nair', role: 'Chef / Kitchen Manager' },
  store: { user_name: 'Imran Sheikh', role: 'Storekeeper' },
};

const PERMISSIONS = {
  'materials.manage': ['admin'],
  'stock.receive': ['admin', 'store'],
  'recipes.manage': ['admin'],
  'events.draft': ['admin', 'chef'],
  'events.confirm': ['admin'],
  'events.release': ['admin'],
  'stock.issue': ['admin', 'store'],
  'events.complete': ['admin', 'store'],
  'imports.manage': ['admin'],
  'audit.view': ['admin'],
};

const IMPORT_TYPES = ['materials', 'recipes'];
const IMPORT_COLUMNS = {
  materials: [
    'Item_Code', 'Name', 'Category', 'Base_UOM', 'Unit_Price_AED', 'Edible_Yield_Pct',
    'Purchase_Pack_Size', 'Stock_On_Hand', 'Min_Stock_Keep', 'Storage_Location', 'Nearest_Expiry_Date',
  ],
  recipes: [
    'Dish_Code', 'Dish_Name', 'Selling_Price_AED', 'Target_Food_Cost_Pct',
    'Ingredient_Code', 'Net_Qty_Per_Tray', 'Input_UOM',
  ],
};

const MATERIAL_AUDIT_FIELDS = [
  ['item_code', 'Item Code'],
  ['name', 'Name'],
  ['category', 'Category'],
  ['base_uom', 'Base UOM'],
  ['unit_price_aed', 'Unit Price (AED)'],
  ['edible_yield_pct', 'Edible Yield %'],
  ['purchase_pack_size', 'Purchase Pack Size'],
  ['stock_on_hand', 'Stock On Hand'],
  ['reserved_stock', 'Reserved Stock'],
  ['min_stock_keep', 'Min Stock Keep'],
  ['storage_location', 'Storage Location'],
  ['nearest_expiry_date', 'Nearest Expiry Date'],
  ['is_active', 'Active'],
];

const DISH_AUDIT_FIELDS = [
  ['code', 'Dish Code'],
  ['name', 'Dish Name'],
  ['category', 'Category'],
  ['target_food_cost_pct', 'Target Food Cost %'],
  ['selling_price_per_tray_aed', 'Selling Price (AED)'],
  ['items', 'Recipe Lines'],
];

const SUB_AUDIT_FIELDS = [
  ['code', 'Code'],
  ['name', 'Name'],
  ['output_qty', 'Output Qty'],
  ['output_uom', 'Output UOM'],
  ['notes', 'Notes'],
  ['items', 'Ingredient Lines'],
];

const EVENT_AUDIT_FIELDS = [
  ['event_name', 'Event Name'],
  ['client_name', 'Client Name'],
  ['event_date', 'Event Date'],
  ['dishes', 'Event Dishes'],
];

const qtyFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
function fmtQty(value) {
  return qtyFormatter.format(value);
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ------------------------------------------------------------------ */
/* Validation helpers                                                  */
/* ------------------------------------------------------------------ */

function requireObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'Request body must be a JSON object.');
  }
  return body;
}

function requireText(value, label, max = 120) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ApiError(400, `${label} is required.`);
  }
  const text = value.trim().replace(/\s+/g, ' ');
  if (text.length > max) {
    throw new ApiError(400, `${label} must be ${max} characters or fewer.`);
  }
  return text;
}

function optionalText(value, label, max = 500) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new ApiError(400, `${label} must be text.`);
  const text = value.trim();
  if (text.length > max) throw new ApiError(400, `${label} must be ${max} characters or fewer.`);
  return text === '' ? null : text;
}

function requireNumber(value, label, { min = -Infinity, max = Infinity, exclusiveMin = false } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new ApiError(400, `${label} must be a number.`);
  }
  if (exclusiveMin ? n <= min : n < min) {
    throw new ApiError(400, `${label} must be ${exclusiveMin ? 'greater than' : 'at least'} ${min}.`);
  }
  if (n > max) {
    throw new ApiError(400, `${label} must be ${max} or less.`);
  }
  return n;
}

function requireId(value, label) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(400, `${label} is invalid.`);
  return n;
}

function requireEnum(value, allowed, label) {
  if (!allowed.includes(value)) {
    throw new ApiError(400, `${label} must be one of: ${allowed.join(', ')}.`);
  }
  return value;
}

function normalizeDate(value, label) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(400, `${label} must be a date in YYYY-MM-DD format.`);
  }
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new ApiError(400, `${label} is not a valid date.`);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* Roles, permissions and audit trail                                  */
/* ------------------------------------------------------------------ */

function resolveActor(req) {
  const raw = req.headers['x-kitchenmrp-role'];
  const key = (Array.isArray(raw) ? raw[0] : raw ?? '').toString().trim().toLowerCase();
  if (key === '') throw new ApiError(401, 'Missing role header. Reload the app and pick a role again.');
  const roleKey = key;
  const profile = ROLE_PROFILES[roleKey];
  if (!profile) throw new ApiError(401, 'Unknown role. Reload the app and pick a role again.');
  return { role_key: roleKey, user_name: profile.user_name, role: profile.role };
}

function ensurePermission(actor, action) {
  const allowed = PERMISSIONS[action] ?? [];
  if (!allowed.includes(actor.role_key)) {
    throw new ApiError(
      403,
      `Your role (${actor.role}) does not have permission for this action. Ask an Admin / Cost Controller.`,
    );
  }
}

function auditValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(Number(value.toFixed(6)));
  return String(value);
}

function auditEqual(a, b) {
  const na = a === undefined ? null : a;
  const nb = b === undefined ? null : b;
  if (typeof na === 'number' && typeof nb === 'number') return Math.abs(na - nb) < 1e-9;
  return (na ?? '') === (nb ?? '');
}

function logAudit(db, actor, entry) {
  db.prepare(`
    INSERT INTO Audit_Log
      (user_name, role, action_source, entity, entity_label, field_changed, old_value, new_value, import_batch_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    actor.user_name,
    actor.role,
    entry.source ?? 'UI',
    entry.entity,
    entry.entityLabel,
    entry.fieldChanged,
    auditValue(entry.oldValue),
    auditValue(entry.newValue),
    entry.importBatchId ?? null,
  );
}

function logChanges(db, actor, { source = 'UI', entity, entityLabel, changes, importBatchId = null }) {
  for (const change of changes) {
    logAudit(db, actor, {
      source,
      entity,
      entityLabel,
      fieldChanged: change.field,
      oldValue: change.old,
      newValue: change.new,
      importBatchId,
    });
  }
}

function diffRecords(before, after, fieldSpecs) {
  const changes = [];
  for (const [key, label] of fieldSpecs) {
    if (!auditEqual(before[key], after[key])) {
      changes.push({ field: label, old: auditValue(before[key]), new: auditValue(after[key]) });
    }
  }
  return changes;
}

function materialSummary(m) {
  return `${m.category} | ${m.base_uom} | Price AED ${fmtQty(m.unit_price_aed, 2)} | Yield ${fmtQty(m.edible_yield_pct)}% | Pack ${fmtQty(m.purchase_pack_size)} ${m.base_uom} | Stock ${fmtQty(m.stock_on_hand)} ${m.base_uom} | Min keep ${fmtQty(m.min_stock_keep)} | ${m.storage_location}${m.nearest_expiry_date ? ` | Expiry ${m.nearest_expiry_date}` : ''}`;
}

function mapsFor(db) {
  const materialsById = new Map(
    db.prepare('SELECT * FROM Raw_Materials').all().map((row) => [Number(row.id), serializeMaterial(row)]),
  );
  const subsById = new Map(listSubRecipes(db).map((sub) => [sub.id, sub]));
  return { materialsById, subsById };
}

function describeRecipeLines(items, materialsById, subsById) {
  if (!items || items.length === 0) return 'none';
  return items
    .map((item) => {
      const qty = Number(item.net_qty_per_tray ?? item.net_qty);
      if (item.sub_recipe_id !== null && item.sub_recipe_id !== undefined) {
        const sub = subsById.get(Number(item.sub_recipe_id));
        return `${sub ? `${sub.code} ${sub.name}` : `Sub-recipe #${item.sub_recipe_id}`}: ${fmtQty(qty)} ${item.input_uom}`;
      }
      const mat = materialsById.get(Number(item.raw_material_id));
      return `${mat ? `${mat.item_code} ${mat.name}` : `Material #${item.raw_material_id}`}: ${fmtQty(qty)} ${item.input_uom}`;
    })
    .join('; ');
}

function recipeLinesKey(items) {
  return (items ?? [])
    .map((it) => `${it.raw_material_id ?? ''}|${it.sub_recipe_id ?? ''}|${Number(it.net_qty_per_tray ?? it.net_qty)}|${it.input_uom}`)
    .sort()
    .join(';');
}

function dishSummary(dish, materialsById, subsById) {
  return `${dish.category} | Selling Price AED ${fmtQty(dish.selling_price_per_tray_aed, 2)} | Target Food Cost ${fmtQty(dish.target_food_cost_pct)}% | Lines: ${describeRecipeLines(dish.items, materialsById, subsById)}`;
}

function subRecipeSummary(sub, materialsById) {
  return `${fmtQty(sub.output_qty)} ${sub.output_uom} | Notes: ${sub.notes ?? '—'} | Lines: ${describeRecipeLines(sub.items, materialsById, new Map())}`;
}

function serializeDishRow(row) {
  return {
    id: Number(row.id),
    code: row.code,
    name: row.name,
    category: row.category,
    target_food_cost_pct: Number(row.target_food_cost_pct),
    selling_price_per_tray_aed: Number(row.selling_price_per_tray_aed),
  };
}

function eventDishLabels(db, lines) {
  const dishes = new Map(
    db.prepare('SELECT id, code, name FROM Dishes').all().map((row) => [Number(row.id), `${row.code} ${row.name}`]),
  );
  return (lines ?? [])
    .map((line) => `${dishes.get(Number(line.dish_id)) ?? `Dish #${line.dish_id}`} × ${fmtQty(Number(line.tray_count))}`)
    .join('; ');
}

function eventSummary(db, event) {
  return `Client ${event.client_name} | Date ${event.event_date} | Status ${event.status} | Dishes: ${eventDishLabels(db, event.dishes)}`;
}

/* ------------------------------------------------------------------ */
/* Payload parsers                                                     */
/* ------------------------------------------------------------------ */

function parseMaterialPayload(body) {
  requireObject(body);
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
    throw new ApiError(400, 'Active flag must be true or false.');
  }
  return {
    item_code: requireText(body.item_code, 'Item code', 40).toUpperCase(),
    name: requireText(body.name, 'Name', 120),
    category: requireEnum(body.category, CATEGORIES, 'Category'),
    base_uom: requireEnum(body.base_uom, BASE_UOMS, 'Base UOM'),
    unit_price_aed: requireNumber(body.unit_price_aed, 'Unit price (AED)', { min: 0 }),
    edible_yield_pct: requireNumber(body.edible_yield_pct, 'Edible yield %', { min: 1, max: 100, exclusiveMin: true }),
    purchase_pack_size: requireNumber(
      body.purchase_pack_size === undefined || body.purchase_pack_size === null || body.purchase_pack_size === ''
        ? 1
        : body.purchase_pack_size,
      'Purchase pack size',
      { min: 0, exclusiveMin: true },
    ),
    stock_on_hand: requireNumber(body.stock_on_hand, 'Stock on hand', { min: 0 }),
    reserved_stock: requireNumber(body.reserved_stock, 'Reserved stock', { min: 0 }),
    min_stock_keep: requireNumber(body.min_stock_keep, 'Min stock to keep', { min: 0 }),
    storage_location: requireEnum(body.storage_location, STORAGE_LOCATIONS, 'Storage location'),
    nearest_expiry_date: normalizeDate(body.nearest_expiry_date, 'Nearest expiry date'),
    is_active: body.is_active === undefined ? true : body.is_active,
  };
}

function parseSubRecipeItems(db, rawItems, outputUom, context = {}) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiError(400, 'Add at least one raw material to the sub-recipe.');
  }
  return rawItems.map((item, index) => {
    const n = index + 1;
    if (!item || typeof item !== 'object') throw new ApiError(400, `Line ${n} is invalid.`);
    const hasSubRef = item.sub_recipe_id !== null && item.sub_recipe_id !== undefined && item.sub_recipe_id !== '';
    if (hasSubRef) {
      const refId = Number(item.sub_recipe_id);
      const label = context.subLabel ?? 'This sub-recipe';
      const known = Number.isFinite(refId)
        ? db.prepare('SELECT code, name FROM Sub_Recipes WHERE id = ?').get(refId)
        : null;
      const isSelf = context.subId !== null && context.subId !== undefined && refId === context.subId;
      if (isSelf) {
        throw new ApiError(
          400,
          `Circular sub-recipe reference blocked: ${label} cannot contain itself. A sub-recipe can only use raw materials.`,
        );
      }
      const refLabel = known ? `${known.code} ${known.name}` : 'another sub-recipe';
      throw new ApiError(
        400,
        `Line ${n}: sub-recipe lines can only use raw materials. Nested sub-recipes (${refLabel}) are not supported, so circular references cannot be saved.`,
      );
    }
    const materialId = requireId(item.raw_material_id, `Line ${n}: raw material`);
    const netQty = requireNumber(item.net_qty, `Line ${n}: net quantity`, { min: 0, exclusiveMin: true });
    const uom = requireEnum(item.input_uom, INPUT_UOMS, `Line ${n}: unit`);
    const material = db.prepare('SELECT name, base_uom FROM Raw_Materials WHERE id = ?').get(materialId);
    if (!material) throw new ApiError(400, `Line ${n}: the selected raw material no longer exists.`);
    if (INPUT_BASE[uom] !== material.base_uom) {
      throw new ApiError(
        400,
        `Line ${n}: ${material.name} is stocked in ${material.base_uom}. Choose ${UOMS_FOR_BASE[material.base_uom]} for this line.`,
      );
    }
    if (material.base_uom === 'pcs' && outputUom && material.base_uom !== outputUom) {
      // Packaging cannot be an ingredient of a kg or L sub-recipe.
      throw new ApiError(400, `Line ${n}: ${material.name} is counted in pcs and cannot be used in a ${outputUom} sub-recipe.`);
    }
    return { raw_material_id: materialId, net_qty: netQty, input_uom: uom };
  });
}

function parseRecipeItems(db, rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiError(400, 'Add at least one ingredient to the dish.');
  }
  return rawItems.map((item, index) => {
    const n = index + 1;
    if (!item || typeof item !== 'object') throw new ApiError(400, `Line ${n} is invalid.`);
    const hasRaw = item.raw_material_id !== null && item.raw_material_id !== undefined && item.raw_material_id !== '';
    const hasSub = item.sub_recipe_id !== null && item.sub_recipe_id !== undefined && item.sub_recipe_id !== '';
    if (hasRaw === hasSub) {
      throw new ApiError(400, `Line ${n}: choose either a raw material or a sub-recipe, not both.`);
    }
    const netQty = requireNumber(item.net_qty_per_tray, `Line ${n}: net quantity per tray`, { min: 0, exclusiveMin: true });
    const uom = requireEnum(item.input_uom, INPUT_UOMS, `Line ${n}: unit`);

    if (hasRaw) {
      const materialId = requireId(item.raw_material_id, `Line ${n}: raw material`);
      const material = db.prepare('SELECT name, base_uom FROM Raw_Materials WHERE id = ?').get(materialId);
      if (!material) throw new ApiError(400, `Line ${n}: the selected raw material no longer exists.`);
      if (INPUT_BASE[uom] !== material.base_uom) {
        throw new ApiError(
          400,
          `Line ${n}: ${material.name} is stocked in ${material.base_uom}. Choose ${UOMS_FOR_BASE[material.base_uom]} for this line.`,
        );
      }
      return { raw_material_id: materialId, sub_recipe_id: null, net_qty_per_tray: netQty, input_uom: uom };
    }

    const subId = requireId(item.sub_recipe_id, `Line ${n}: sub-recipe`);
    const sub = db.prepare('SELECT name, output_uom FROM Sub_Recipes WHERE id = ?').get(subId);
    if (!sub) throw new ApiError(400, `Line ${n}: the selected sub-recipe no longer exists.`);
    if (INPUT_BASE[uom] !== sub.output_uom) {
      throw new ApiError(
        400,
        `Line ${n}: ${sub.name} is measured in ${sub.output_uom}. Choose ${UOMS_FOR_BASE[sub.output_uom]} for this line.`,
      );
    }
    return { raw_material_id: null, sub_recipe_id: subId, net_qty_per_tray: netQty, input_uom: uom };
  });
}

function parseSubRecipePayload(db, body, existing = null) {
  requireObject(body);
  const outputQty = requireNumber(body.output_qty, 'Output quantity', { min: 0, exclusiveMin: true });
  const outputUom = requireEnum(body.output_uom, SUB_OUTPUT_UOMS, 'Output UOM');
  const code = requireText(body.code, 'Code', 40).toUpperCase();
  const name = requireText(body.name, 'Name', 120);
  return {
    code,
    name,
    output_qty: outputQty,
    output_uom: outputUom,
    notes: optionalText(body.notes, 'Notes', 500),
    items: parseSubRecipeItems(db, body.items, outputUom, {
      subId: existing ? Number(existing.id) : null,
      subLabel: existing ? `${existing.code} ${existing.name}` : `${code} ${name}`,
    }),
  };
}

function parseDishPayload(db, body) {
  requireObject(body);
  return {
    code: requireText(body.code, 'Code', 40).toUpperCase(),
    name: requireText(body.name, 'Name', 120),
    category: requireText(body.category, 'Category', 80),
    target_food_cost_pct: requireNumber(body.target_food_cost_pct, 'Target food cost %', { min: 0, max: 100, exclusiveMin: true }),
    selling_price_per_tray_aed: requireNumber(body.selling_price_per_tray_aed, 'Selling price per tray (AED)', { min: 0, exclusiveMin: true }),
    items: parseRecipeItems(db, body.items),
  };
}

function parseEventPayload(db, body) {
  requireObject(body);
  const eventDate = normalizeDate(body.event_date, 'Event date');
  if (!eventDate) throw new ApiError(400, 'Event date is required.');
  if (!Array.isArray(body.dishes) || body.dishes.length === 0) {
    throw new ApiError(400, 'Add at least one dish to the event.');
  }
  const seen = new Set();
  const dishes = body.dishes.map((line, index) => {
    const n = index + 1;
    if (!line || typeof line !== 'object') throw new ApiError(400, `Dish line ${n} is invalid.`);
    const dishId = requireId(line.dish_id, `Dish line ${n}: dish`);
    const trayCount = requireNumber(line.tray_count, `Dish line ${n}: trays`, { min: 0, exclusiveMin: true });
    if (!Number.isInteger(trayCount)) {
      throw new ApiError(400, `Dish line ${n}: trays must be a whole number.`);
    }
    if (trayCount > MAX_TRAYS_PER_LINE) {
      throw new ApiError(400, `Dish line ${n}: trays must be ${MAX_TRAYS_PER_LINE} or fewer.`);
    }
    if (seen.has(dishId)) {
      throw new ApiError(400, `Dish line ${n}: this dish is already in the event. Increase its trays instead.`);
    }
    seen.add(dishId);
    const dish = db.prepare('SELECT code, name FROM Dishes WHERE id = ?').get(dishId);
    if (!dish) throw new ApiError(400, `Dish line ${n}: the selected dish no longer exists.`);
    return { dish_id: dishId, tray_count: trayCount };
  });
  return {
    event_name: requireText(body.event_name, 'Event name', 120),
    client_name: requireText(body.client_name, 'Client name', 120),
    event_date: eventDate,
    dishes,
  };
}

/* ------------------------------------------------------------------ */
/* Serializers                                                         */
/* ------------------------------------------------------------------ */

function serializeMaterial(row) {
  return {
    id: Number(row.id),
    item_code: row.item_code,
    name: row.name,
    category: row.category,
    base_uom: row.base_uom,
    unit_price_aed: Number(row.unit_price_aed),
    edible_yield_pct: Number(row.edible_yield_pct),
    purchase_pack_size: Number(row.purchase_pack_size),
    stock_on_hand: Number(row.stock_on_hand),
    reserved_stock: Number(row.reserved_stock),
    min_stock_keep: Number(row.min_stock_keep),
    storage_location: row.storage_location,
    nearest_expiry_date: row.nearest_expiry_date ?? null,
    is_active: Boolean(row.is_active),
  };
}

function listMaterials(db) {
  return db.prepare('SELECT * FROM Raw_Materials ORDER BY item_code').all().map(serializeMaterial);
}

function getMaterial(db, id) {
  const row = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(id);
  if (!row) throw new ApiError(404, 'Raw material not found.');
  return serializeMaterial(row);
}

function listSubRecipes(db) {
  const subs = db.prepare('SELECT * FROM Sub_Recipes ORDER BY code').all();
  const items = db.prepare(
    'SELECT id, sub_recipe_id, raw_material_id, net_qty, input_uom FROM Sub_Recipe_Items ORDER BY id',
  ).all();
  const bySub = new Map();
  for (const item of items) {
    const key = Number(item.sub_recipe_id);
    if (!bySub.has(key)) bySub.set(key, []);
    bySub.get(key).push({
      id: Number(item.id),
      raw_material_id: Number(item.raw_material_id),
      net_qty: Number(item.net_qty),
      input_uom: item.input_uom,
    });
  }
  return subs.map((sub) => ({
    id: Number(sub.id),
    code: sub.code,
    name: sub.name,
    output_qty: Number(sub.output_qty),
    output_uom: sub.output_uom,
    notes: sub.notes ?? null,
    items: bySub.get(Number(sub.id)) ?? [],
  }));
}

function getSubRecipe(db, id) {
  const sub = listSubRecipes(db).find((s) => s.id === id);
  if (!sub) throw new ApiError(404, 'Sub-recipe not found.');
  return sub;
}

function listDishes(db) {
  const dishes = db.prepare('SELECT * FROM Dishes ORDER BY code').all();
  const items = db.prepare(
    'SELECT id, dish_id, raw_material_id, sub_recipe_id, net_qty_per_tray, input_uom FROM Recipe_Items ORDER BY id',
  ).all();
  const byDish = new Map();
  for (const item of items) {
    const key = Number(item.dish_id);
    if (!byDish.has(key)) byDish.set(key, []);
    byDish.get(key).push({
      id: Number(item.id),
      raw_material_id: item.raw_material_id === null ? null : Number(item.raw_material_id),
      sub_recipe_id: item.sub_recipe_id === null ? null : Number(item.sub_recipe_id),
      net_qty_per_tray: Number(item.net_qty_per_tray),
      input_uom: item.input_uom,
    });
  }
  return dishes.map((dish) => ({
    id: Number(dish.id),
    code: dish.code,
    name: dish.name,
    category: dish.category,
    target_food_cost_pct: Number(dish.target_food_cost_pct),
    selling_price_per_tray_aed: Number(dish.selling_price_per_tray_aed),
    items: byDish.get(Number(dish.id)) ?? [],
  }));
}

function getDish(db, id) {
  const dish = listDishes(db).find((d) => d.id === id);
  if (!dish) throw new ApiError(404, 'Dish not found.');
  return dish;
}

function serializeEvent(db, event, lines) {
  return {
    id: Number(event.id),
    event_name: event.event_name,
    client_name: event.client_name,
    event_date: event.event_date,
    status: event.status,
    locked_total_cost_aed: event.locked_total_cost_aed === null || event.locked_total_cost_aed === undefined
      ? null
      : Number(event.locked_total_cost_aed),
    locked_snapshot_json: event.locked_snapshot_json ?? null,
    created_at: event.created_at,
    dishes: (lines ?? db.prepare('SELECT id, dish_id, tray_count FROM Event_Dishes WHERE event_id = ? ORDER BY id').all(event.id)).map((line) => ({
      id: Number(line.id),
      dish_id: Number(line.dish_id),
      tray_count: Number(line.tray_count),
    })),
  };
}

function listEvents(db) {
  const events = db.prepare(`
    SELECT * FROM Events
    ORDER BY CASE WHEN status = 'Completed' THEN 1 ELSE 0 END, event_date, id DESC
  `).all();
  const lines = db.prepare('SELECT id, event_id, dish_id, tray_count FROM Event_Dishes ORDER BY id').all();
  const byEvent = new Map();
  for (const line of lines) {
    const key = Number(line.event_id);
    if (!byEvent.has(key)) byEvent.set(key, []);
    byEvent.get(key).push(line);
  }
  return events.map((event) => serializeEvent(db, event, byEvent.get(Number(event.id)) ?? []));
}

function getEvent(db, id) {
  const event = db.prepare('SELECT * FROM Events WHERE id = ?').get(id);
  if (!event) throw new ApiError(404, 'Event not found.');
  return serializeEvent(db, event);
}

function listTransactions(db, limit = 300) {
  const rows = db.prepare(`
    SELECT t.id, t.raw_material_id, t.event_id, t.transaction_type, t.qty_delta, t.notes, t.created_at,
           m.item_code, m.name AS material_name, m.base_uom, e.event_name
    FROM Inventory_Transactions t
    JOIN Raw_Materials m ON m.id = t.raw_material_id
    LEFT JOIN Events e ON e.id = t.event_id
    ORDER BY t.id DESC
    LIMIT ?
  `).all(limit);
  return rows.map((row) => ({
    id: Number(row.id),
    raw_material_id: Number(row.raw_material_id),
    item_code: row.item_code,
    material_name: row.material_name,
    base_uom: row.base_uom,
    event_id: row.event_id === null ? null : Number(row.event_id),
    event_name: row.event_name ?? null,
    transaction_type: row.transaction_type,
    qty_delta: Number(row.qty_delta),
    notes: row.notes ?? null,
    created_at: row.created_at,
  }));
}

function parseSnapshot(event) {
  if (!event.locked_snapshot_json) return null;
  try {
    const snapshot = JSON.parse(event.locked_snapshot_json);
    if (!snapshot || !Array.isArray(snapshot.materials) || !snapshot.totals) return null;
    return snapshot;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Domain operations                                                   */
/* ------------------------------------------------------------------ */

function runInTransaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function assertUniqueCode(db, table, column, code, excludeId = null) {
  const row = excludeId === null
    ? db.prepare(`SELECT id FROM ${table} WHERE ${column} = ?`).get(code)
    : db.prepare(`SELECT id FROM ${table} WHERE ${column} = ? AND id <> ?`).get(code, excludeId);
  if (row) throw new ApiError(409, `Code ${code} is already in use. Choose a different code.`);
}

function createMaterial(db, body, actor) {
  const data = parseMaterialPayload(body);
  assertUniqueCode(db, 'Raw_Materials', 'item_code', data.item_code);
  return runInTransaction(db, () => {
    const result = db.prepare(`
      INSERT INTO Raw_Materials
        (item_code, name, category, base_uom, unit_price_aed, edible_yield_pct, purchase_pack_size,
         stock_on_hand, reserved_stock, min_stock_keep, storage_location, nearest_expiry_date, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.item_code, data.name, data.category, data.base_uom, data.unit_price_aed, data.edible_yield_pct,
      data.purchase_pack_size, data.stock_on_hand, data.reserved_stock, data.min_stock_keep,
      data.storage_location, data.nearest_expiry_date, data.is_active ? 1 : 0,
    );
    const created = getMaterial(db, Number(result.lastInsertRowid));
    logAudit(db, actor, {
      entity: 'Raw_Material',
      entityLabel: `${created.item_code} ${created.name}`,
      fieldChanged: '(new record)',
      oldValue: null,
      newValue: materialSummary(created),
    });
    return created;
  });
}

function updateMaterial(db, id, body, actor) {
  const before = getMaterial(db, id);
  const data = parseMaterialPayload(body);
  assertUniqueCode(db, 'Raw_Materials', 'item_code', data.item_code, id);
  return runInTransaction(db, () => {
    db.prepare(`
      UPDATE Raw_Materials SET
        item_code = ?, name = ?, category = ?, base_uom = ?, unit_price_aed = ?, edible_yield_pct = ?,
        purchase_pack_size = ?, stock_on_hand = ?, reserved_stock = ?, min_stock_keep = ?,
        storage_location = ?, nearest_expiry_date = ?, is_active = ?
      WHERE id = ?
    `).run(
      data.item_code, data.name, data.category, data.base_uom, data.unit_price_aed, data.edible_yield_pct,
      data.purchase_pack_size, data.stock_on_hand, data.reserved_stock, data.min_stock_keep,
      data.storage_location, data.nearest_expiry_date, data.is_active ? 1 : 0, id,
    );
    const after = getMaterial(db, id);
    logChanges(db, actor, {
      entity: 'Raw_Material',
      entityLabel: `${after.item_code} ${after.name}`,
      changes: diffRecords(before, after, MATERIAL_AUDIT_FIELDS),
    });
    return after;
  });
}

function deleteMaterial(db, id, actor) {
  const material = getMaterial(db, id);
  const subRefs = Number(db.prepare('SELECT COUNT(*) AS c FROM Sub_Recipe_Items WHERE raw_material_id = ?').get(id).c);
  const dishRefs = Number(db.prepare('SELECT COUNT(*) AS c FROM Recipe_Items WHERE raw_material_id = ?').get(id).c);
  if (subRefs + dishRefs > 0) {
    const parts = [];
    if (dishRefs > 0) parts.push(`${dishRefs} dish ${dishRefs === 1 ? 'line' : 'lines'}`);
    if (subRefs > 0) parts.push(`${subRefs} sub-recipe ${subRefs === 1 ? 'line' : 'lines'}`);
    throw new ApiError(
      409,
      `${material.item_code} ${material.name} is used in ${parts.join(' and ')}. Remove it from those recipes first, or mark it inactive.`,
    );
  }
  const txCount = Number(db.prepare('SELECT COUNT(*) AS c FROM Inventory_Transactions WHERE raw_material_id = ?').get(id).c);
  if (txCount > 0) {
    throw new ApiError(
      409,
      `${material.item_code} ${material.name} has ${txCount} stock ${txCount === 1 ? 'transaction' : 'transactions'} in the stock ledger and cannot be removed. Mark it inactive instead.`,
    );
  }
  runInTransaction(db, () => {
    db.prepare('DELETE FROM Raw_Materials WHERE id = ?').run(id);
    logAudit(db, actor, {
      entity: 'Raw_Material',
      entityLabel: `${material.item_code} ${material.name}`,
      fieldChanged: '(deleted)',
      oldValue: materialSummary(material),
      newValue: null,
    });
  });
}

function createSubRecipe(db, body, actor) {
  const data = parseSubRecipePayload(db, body);
  assertUniqueCode(db, 'Sub_Recipes', 'code', data.code);
  return runInTransaction(db, () => {
    const result = db.prepare(
      'INSERT INTO Sub_Recipes (code, name, output_qty, output_uom, notes) VALUES (?, ?, ?, ?, ?)',
    ).run(data.code, data.name, data.output_qty, data.output_uom, data.notes);
    const subId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(
      'INSERT INTO Sub_Recipe_Items (sub_recipe_id, raw_material_id, net_qty, input_uom) VALUES (?, ?, ?, ?)',
    );
    for (const item of data.items) {
      insertItem.run(subId, item.raw_material_id, item.net_qty, item.input_uom);
    }
    const created = getSubRecipe(db, subId);
    const { materialsById } = mapsFor(db);
    logAudit(db, actor, {
      entity: 'Sub_Recipe',
      entityLabel: `${created.code} ${created.name}`,
      fieldChanged: '(new record)',
      oldValue: null,
      newValue: subRecipeSummary(created, materialsById),
    });
    return created;
  });
}

function updateSubRecipe(db, id, body, actor) {
  const before = getSubRecipe(db, id);
  const data = parseSubRecipePayload(db, body, before);
  assertUniqueCode(db, 'Sub_Recipes', 'code', data.code, id);
  return runInTransaction(db, () => {
    db.prepare(
      'UPDATE Sub_Recipes SET code = ?, name = ?, output_qty = ?, output_uom = ?, notes = ? WHERE id = ?',
    ).run(data.code, data.name, data.output_qty, data.output_uom, data.notes, id);
    db.prepare('DELETE FROM Sub_Recipe_Items WHERE sub_recipe_id = ?').run(id);
    const insertItem = db.prepare(
      'INSERT INTO Sub_Recipe_Items (sub_recipe_id, raw_material_id, net_qty, input_uom) VALUES (?, ?, ?, ?)',
    );
    for (const item of data.items) {
      insertItem.run(id, item.raw_material_id, item.net_qty, item.input_uom);
    }
    const after = getSubRecipe(db, id);
    const { materialsById } = mapsFor(db);
    const changes = diffRecords(before, after, SUB_AUDIT_FIELDS.filter(([key]) => key !== 'items'));
    if (recipeLinesKey(before.items) !== recipeLinesKey(after.items)) {
      changes.push({
        field: 'Ingredient Lines',
        old: describeRecipeLines(before.items, materialsById, new Map()),
        new: describeRecipeLines(after.items, materialsById, new Map()),
      });
    }
    logChanges(db, actor, {
      entity: 'Sub_Recipe',
      entityLabel: `${after.code} ${after.name}`,
      changes,
    });
    return after;
  });
}

function deleteSubRecipe(db, id, actor) {
  const sub = getSubRecipe(db, id);
  const refs = db.prepare(`
    SELECT DISTINCT d.code AS dish_code, d.name AS dish_name
    FROM Recipe_Items ri JOIN Dishes d ON d.id = ri.dish_id
    WHERE ri.sub_recipe_id = ?
    ORDER BY d.code
  `).all(id);
  if (refs.length > 0) {
    const names = refs.map((r) => `${r.dish_code} ${r.dish_name}`).join(', ');
    throw new ApiError(409, `${sub.code} ${sub.name} is used in ${names}. Remove it from those dishes first.`);
  }
  runInTransaction(db, () => {
    db.prepare('DELETE FROM Sub_Recipes WHERE id = ?').run(id);
    const { materialsById } = mapsFor(db);
    logAudit(db, actor, {
      entity: 'Sub_Recipe',
      entityLabel: `${sub.code} ${sub.name}`,
      fieldChanged: '(deleted)',
      oldValue: subRecipeSummary(sub, materialsById),
      newValue: null,
    });
  });
}

function createDish(db, body, actor) {
  const data = parseDishPayload(db, body);
  assertUniqueCode(db, 'Dishes', 'code', data.code);
  return runInTransaction(db, () => {
    const result = db.prepare(`
      INSERT INTO Dishes (code, name, category, target_food_cost_pct, selling_price_per_tray_aed)
      VALUES (?, ?, ?, ?, ?)
    `).run(data.code, data.name, data.category, data.target_food_cost_pct, data.selling_price_per_tray_aed);
    const dishId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO Recipe_Items (dish_id, raw_material_id, sub_recipe_id, net_qty_per_tray, input_uom)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const item of data.items) {
      insertItem.run(dishId, item.raw_material_id, item.sub_recipe_id, item.net_qty_per_tray, item.input_uom);
    }
    const created = getDish(db, dishId);
    const { materialsById, subsById } = mapsFor(db);
    logAudit(db, actor, {
      entity: 'Dish',
      entityLabel: `${created.code} ${created.name}`,
      fieldChanged: '(new record)',
      oldValue: null,
      newValue: dishSummary(created, materialsById, subsById),
    });
    return created;
  });
}

function updateDish(db, id, body, actor) {
  const before = getDish(db, id);
  const data = parseDishPayload(db, body);
  assertUniqueCode(db, 'Dishes', 'code', data.code, id);
  return runInTransaction(db, () => {
    db.prepare(`
      UPDATE Dishes SET code = ?, name = ?, category = ?, target_food_cost_pct = ?, selling_price_per_tray_aed = ?
      WHERE id = ?
    `).run(data.code, data.name, data.category, data.target_food_cost_pct, data.selling_price_per_tray_aed, id);
    db.prepare('DELETE FROM Recipe_Items WHERE dish_id = ?').run(id);
    const insertItem = db.prepare(`
      INSERT INTO Recipe_Items (dish_id, raw_material_id, sub_recipe_id, net_qty_per_tray, input_uom)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const item of data.items) {
      insertItem.run(id, item.raw_material_id, item.sub_recipe_id, item.net_qty_per_tray, item.input_uom);
    }
    const after = getDish(db, id);
    const { materialsById, subsById } = mapsFor(db);
    const changes = diffRecords(before, after, DISH_AUDIT_FIELDS.filter(([key]) => key !== 'items'));
    if (recipeLinesKey(before.items) !== recipeLinesKey(after.items)) {
      changes.push({
        field: 'Recipe Lines',
        old: describeRecipeLines(before.items, materialsById, subsById),
        new: describeRecipeLines(after.items, materialsById, subsById),
      });
    }
    logChanges(db, actor, {
      entity: 'Dish',
      entityLabel: `${after.code} ${after.name}`,
      changes,
    });
    return after;
  });
}

function deleteDish(db, id, actor) {
  const dish = getDish(db, id);
  const events = db.prepare(`
    SELECT DISTINCT e.event_name, e.status
    FROM Event_Dishes ed JOIN Events e ON e.id = ed.event_id
    WHERE ed.dish_id = ?
    ORDER BY e.event_date, e.id
  `).all(id);
  if (events.length > 0) {
    const names = events.map((e) => `${e.event_name} (${STATUS_LABELS[e.status] ?? e.status})`).join(', ');
    throw new ApiError(409, `${dish.code} ${dish.name} is on ${names}. Remove it from those events first.`);
  }
  runInTransaction(db, () => {
    db.prepare('DELETE FROM Dishes WHERE id = ?').run(id);
    const { materialsById, subsById } = mapsFor(db);
    logAudit(db, actor, {
      entity: 'Dish',
      entityLabel: `${dish.code} ${dish.name}`,
      fieldChanged: '(deleted)',
      oldValue: dishSummary(dish, materialsById, subsById),
      newValue: null,
    });
  });
}

/* ------------------------------------------------------------------ */
/* Events, stock reservation and issuing                               */
/* ------------------------------------------------------------------ */

function getRawEvent(db, id) {
  const row = db.prepare('SELECT * FROM Events WHERE id = ?').get(id);
  if (!row) throw new ApiError(404, 'Event not found.');
  return row;
}

function statusSentence(status) {
  return STATUS_LABELS[status] ?? status;
}

function buildSnapshot(db, eventRow, lines) {
  return computeEventSnapshot({
    eventId: Number(eventRow.id),
    eventName: eventRow.event_name,
    clientName: eventRow.client_name,
    eventDate: eventRow.event_date,
    eventDishes: lines.map((line) => ({ dish_id: Number(line.dish_id), tray_count: Number(line.tray_count) })),
    dishes: listDishes(db),
    subRecipes: listSubRecipes(db),
    materials: listMaterials(db),
    lockedAt: new Date().toISOString(),
  });
}

function createEvent(db, body, actor) {
  const data = parseEventPayload(db, body);
  return runInTransaction(db, () => {
    const result = db.prepare(`
      INSERT INTO Events (event_name, client_name, event_date, status) VALUES (?, ?, ?, 'Draft')
    `).run(data.event_name, data.client_name, data.event_date);
    const eventId = Number(result.lastInsertRowid);
    const insertLine = db.prepare('INSERT INTO Event_Dishes (event_id, dish_id, tray_count) VALUES (?, ?, ?)');
    for (const line of data.dishes) insertLine.run(eventId, line.dish_id, line.tray_count);
    const created = getEvent(db, eventId);
    logAudit(db, actor, {
      entity: 'Event',
      entityLabel: created.event_name,
      fieldChanged: '(new record)',
      oldValue: null,
      newValue: eventSummary(db, created),
    });
    return created;
  });
}

function updateEvent(db, id, body, actor) {
  const event = getRawEvent(db, id);
  if (event.status !== 'Draft') {
    throw new ApiError(409, `This event is ${statusSentence(event.status)}. Only Draft events can be edited.`);
  }
  const data = parseEventPayload(db, body);
  return runInTransaction(db, () => {
    const before = getEvent(db, id);
    db.prepare('UPDATE Events SET event_name = ?, client_name = ?, event_date = ? WHERE id = ?')
      .run(data.event_name, data.client_name, data.event_date, id);
    db.prepare('DELETE FROM Event_Dishes WHERE event_id = ?').run(id);
    const insertLine = db.prepare('INSERT INTO Event_Dishes (event_id, dish_id, tray_count) VALUES (?, ?, ?)');
    for (const line of data.dishes) insertLine.run(id, line.dish_id, line.tray_count);
    const after = getEvent(db, id);
    const changes = diffRecords(before, after, EVENT_AUDIT_FIELDS.filter(([key]) => key !== 'dishes'));
    if (recipeLinesKey(before.dishes.map((d) => ({ raw_material_id: d.dish_id, net_qty_per_tray: d.tray_count, input_uom: 'tray' }))) !==
        recipeLinesKey(after.dishes.map((d) => ({ raw_material_id: d.dish_id, net_qty_per_tray: d.tray_count, input_uom: 'tray' })))) {
      changes.push({
        field: 'Event Dishes',
        old: eventDishLabels(db, before.dishes),
        new: eventDishLabels(db, after.dishes),
      });
    }
    logChanges(db, actor, {
      entity: 'Event',
      entityLabel: after.event_name,
      changes,
    });
    return after;
  });
}

function deleteEvent(db, id, actor) {
  const event = getRawEvent(db, id);
  if (event.status !== 'Draft') {
    throw new ApiError(
      409,
      `This event is ${statusSentence(event.status)} and cannot be deleted. ${event.status === 'Confirmed' ? 'Release the reservation first.' : 'Its stock history must be kept.'}`,
    );
  }
  const before = getEvent(db, id);
  runInTransaction(db, () => {
    db.prepare('DELETE FROM Events WHERE id = ?').run(id);
    logAudit(db, actor, {
      entity: 'Event',
      entityLabel: before.event_name,
      fieldChanged: '(deleted)',
      oldValue: eventSummary(db, before),
      newValue: null,
    });
  });
}

function confirmEvent(db, id, actor) {
  const event = getRawEvent(db, id);
  if (event.status === 'Confirmed') {
    throw new ApiError(409, 'This event is already confirmed and its stock is reserved.');
  }
  if (event.status !== 'Draft') {
    throw new ApiError(409, `This event is ${statusSentence(event.status)}. Only Draft events can be confirmed.`);
  }
  runInTransaction(db, () => {
    const fresh = getRawEvent(db, id);
    if (fresh.status !== 'Draft') {
      throw new ApiError(409, `This event is ${statusSentence(fresh.status)}. Only Draft events can be confirmed.`);
    }
    const lines = db.prepare('SELECT dish_id, tray_count FROM Event_Dishes WHERE event_id = ? ORDER BY id').all(id);
    const snapshot = buildSnapshot(db, fresh, lines);
    const lockedJson = JSON.stringify(snapshot);
    const checkStock = db.prepare('SELECT item_code, name, base_uom, stock_on_hand, reserved_stock FROM Raw_Materials WHERE id = ?');
    const stockBlocked = [];
    for (const material of snapshot.materials) {
      if (material.gross_qty <= EPSILON) continue;
      const row = checkStock.get(Number(material.raw_material_id));
      const free = row ? Math.max(0, Number(row.stock_on_hand) - Number(row.reserved_stock)) : 0;
      if (!row || free + EPSILON < Number(material.gross_qty)) {
        const code = row ? row.item_code : material.item_code;
        const name = row ? row.name : material.name;
        const uom = row ? row.base_uom : material.base_uom;
        const short = Math.max(0, Number(material.gross_qty) - free);
        stockBlocked.push(`${code} ${name}: short by ${fmtQty(short)} ${uom}`);
      }
    }
    if (stockBlocked.length > 0) {
      throw new ApiError(
        409,
        `Reservation blocked. Free available stock is too low for: ${stockBlocked.join('; ')}. Receive stock or release the other reservation, then confirm again.`,
      );
    }
    const updateStock = db.prepare('UPDATE Raw_Materials SET reserved_stock = reserved_stock + ? WHERE id = ?');
    const insertTx = db.prepare(`
      INSERT INTO Inventory_Transactions (raw_material_id, event_id, transaction_type, qty_delta, notes)
      VALUES (?, ?, 'Reserve', ?, ?)
    `);
    const readReserved = db.prepare('SELECT reserved_stock FROM Raw_Materials WHERE id = ?');
    for (const material of snapshot.materials) {
      if (material.gross_qty <= EPSILON) continue;
      const currentRow = readReserved.get(material.raw_material_id);
      updateStock.run(material.gross_qty, material.raw_material_id);
      insertTx.run(
        material.raw_material_id,
        id,
        material.gross_qty,
        `Reserved for ${event.event_name} on ${event.event_date}`,
      );
      logAudit(db, actor, {
        source: 'Stock Movement',
        entity: 'Raw_Material',
        entityLabel: `${material.item_code} ${material.name}`,
        fieldChanged: 'Reserved Stock',
        oldValue: `${fmtQty(Number(currentRow?.reserved_stock ?? 0))} ${material.base_uom}`,
        newValue: `${fmtQty(Number(currentRow?.reserved_stock ?? 0) + Number(material.gross_qty))} ${material.base_uom}`,
      });
    }
    db.prepare(`
      UPDATE Events SET status = 'Confirmed', locked_total_cost_aed = ?, locked_snapshot_json = ? WHERE id = ?
    `).run(snapshot.totals.cost_aed, lockedJson, id);
  });
  return getEvent(db, id);
}

function releaseEvent(db, id, actor) {
  const event = getRawEvent(db, id);
  if (event.status !== 'Confirmed') {
    throw new ApiError(
      409,
      `This event is ${statusSentence(event.status)}. Only Confirmed events hold a reservation to release.`,
    );
  }
  const snapshot = parseSnapshot(event);
  if (!snapshot) {
    throw new ApiError(409, 'This event has no valid locked snapshot to release. Its reservation was not changed.');
  }
  runInTransaction(db, () => {
    const releaseStock = db.prepare('UPDATE Raw_Materials SET reserved_stock = MAX(0, reserved_stock - ?) WHERE id = ?');
    const insertTx = db.prepare(`
      INSERT INTO Inventory_Transactions (raw_material_id, event_id, transaction_type, qty_delta, notes)
      VALUES (?, ?, 'Release_Reserve', ?, ?)
    `);
    const readReserved = db.prepare('SELECT reserved_stock FROM Raw_Materials WHERE id = ?');
    for (const material of snapshot.materials) {
      if (material.gross_qty <= EPSILON) continue;
      const currentRow = readReserved.get(material.raw_material_id);
      releaseStock.run(material.gross_qty, material.raw_material_id);
      insertTx.run(
        material.raw_material_id,
        id,
        -material.gross_qty,
        `Reservation released for ${event.event_name}`,
      );
      logAudit(db, actor, {
        source: 'Stock Movement',
        entity: 'Raw_Material',
        entityLabel: `${material.item_code} ${material.name}`,
        fieldChanged: 'Reserved Stock',
        oldValue: `${fmtQty(Number(currentRow?.reserved_stock ?? 0))} ${material.base_uom}`,
        newValue: `${fmtQty(Math.max(0, Number(currentRow?.reserved_stock ?? 0) - Number(material.gross_qty)))} ${material.base_uom}`,
      });
    }
    db.prepare(`
      UPDATE Events SET status = 'Draft', locked_total_cost_aed = NULL, locked_snapshot_json = NULL WHERE id = ?
    `).run(id);
  });
  return getEvent(db, id);
}

function issueEvent(db, id, actor) {
  const event = getRawEvent(db, id);
  if (event.status === 'Draft') {
    throw new ApiError(409, 'Confirm and reserve stock for this event before you issue it to the kitchen.');
  }
  if (event.status !== 'Confirmed') {
    throw new ApiError(409, `This event is ${statusSentence(event.status)}. Only Confirmed events can be issued to the kitchen.`);
  }
  const snapshot = parseSnapshot(event);
  if (!snapshot) {
    throw new ApiError(409, 'This event has no valid locked snapshot. Release the reservation and confirm the event again.');
  }
  const snapshotIds = snapshot.materials.map((m) => Number(m.raw_material_id));
  runInTransaction(db, () => {
    const current = new Map(
      db.prepare('SELECT id, item_code, name, base_uom, stock_on_hand, reserved_stock FROM Raw_Materials').all()
        .map((row) => [Number(row.id), row]),
    );
    const shortages = [];
    for (const material of snapshot.materials) {
      if (material.gross_qty <= EPSILON) continue;
      const row = current.get(Number(material.raw_material_id));
      if (!row) {
        shortages.push(`${material.item_code} ${material.name} is no longer in stock records`);
        continue;
      }
      const ownQty = Number(material.gross_qty);
      const onHand = Number(row.stock_on_hand);
      const otherReserved = Math.max(0, Number(row.reserved_stock) - ownQty);
      const free = Math.max(0, onHand - otherReserved);
      if (ownQty > onHand + EPSILON) {
        shortages.push(
          `${row.item_code} ${row.name}: kitchen issue of ${fmtQty(ownQty)} ${row.base_uom} exceeds stock on hand of ${fmtQty(onHand)} ${row.base_uom}`,
        );
      } else if (free < ownQty - EPSILON) {
        const deficit = ownQty - free;
        shortages.push(`${row.item_code} ${row.name}: short by ${fmtQty(deficit)} ${row.base_uom}`);
      }
    }
    if (shortages.length > 0) {
      throw new ApiError(
        409,
        `Kitchen issue is blocked. The stock on hand or free stock is too low for: ${shortages.join('; ')}. Receive stock or release the reservation first.`,
      );
    }
    const deduct = db.prepare(`
      UPDATE Raw_Materials
      SET stock_on_hand = MAX(0, stock_on_hand - ?), reserved_stock = MAX(0, reserved_stock - ?)
      WHERE id = ?
    `);
    const insertTx = db.prepare(`
      INSERT INTO Inventory_Transactions (raw_material_id, event_id, transaction_type, qty_delta, notes)
      VALUES (?, ?, 'Kitchen_Issue', ?, ?)
    `);
    for (const material of snapshot.materials) {
      if (material.gross_qty <= EPSILON) continue;
      const row = current.get(Number(material.raw_material_id));
      deduct.run(material.gross_qty, material.gross_qty, material.raw_material_id);
      insertTx.run(
        material.raw_material_id,
        id,
        -material.gross_qty,
        `Issued to kitchen for ${event.event_name}`,
      );
      logAudit(db, actor, {
        source: 'Stock Movement',
        entity: 'Raw_Material',
        entityLabel: `${material.item_code} ${material.name}`,
        fieldChanged: 'Stock On Hand',
        oldValue: `${fmtQty(Number(row.stock_on_hand))} ${material.base_uom}`,
        newValue: `${fmtQty(Math.max(0, Number(row.stock_on_hand) - Number(material.gross_qty)))} ${material.base_uom}`,
      });
      logAudit(db, actor, {
        source: 'Stock Movement',
        entity: 'Raw_Material',
        entityLabel: `${material.item_code} ${material.name}`,
        fieldChanged: 'Reserved Stock',
        oldValue: `${fmtQty(Number(row.reserved_stock))} ${material.base_uom}`,
        newValue: `${fmtQty(Math.max(0, Number(row.reserved_stock) - Number(material.gross_qty)))} ${material.base_uom}`,
      });
    }
    db.prepare(`UPDATE Events SET status = 'Issued_to_Kitchen' WHERE id = ?`).run(id);
  });
  return getEvent(db, id);
}

function completeEvent(db, id, actor) {
  const event = getRawEvent(db, id);
  if (event.status !== 'Issued_to_Kitchen') {
    throw new ApiError(
      409,
      `This event is ${statusSentence(event.status)}. Only events issued to the kitchen can be marked as completed.`,
    );
  }
  return runInTransaction(db, () => {
    db.prepare(`UPDATE Events SET status = 'Completed' WHERE id = ?`).run(id);
    logAudit(db, actor, {
      source: 'UI',
      entity: 'Event',
      entityLabel: `${event.event_name} (${event.event_date})`,
      fieldChanged: 'Status',
      oldValue: 'Issued to Kitchen',
      newValue: 'Completed',
    });
    return getEvent(db, id);
  });
}

/* ------------------------------------------------------------------ */
/* Quick stock receive                                                 */
/* ------------------------------------------------------------------ */

function parseReceivePayload(body) {
  requireObject(body);
  const qty = requireNumber(body.qty, 'Received quantity', { min: 0, exclusiveMin: true, max: 1_000_000 });
  const expiry = normalizeDate(body.expiry_date, 'Expiry date');
  const notes = optionalText(body.notes, 'Notes', 300) ?? 'Supplier delivery received';
  return { qty, expiry, notes };
}

function receiveMaterial(db, id, body, actor) {
  const material = getMaterial(db, id);
  const data = parseReceivePayload(body);
  return runInTransaction(db, () => {
    const nextOnHand = material.stock_on_hand + data.qty;
    const currentExpiry = material.nearest_expiry_date;
    const nextExpiry = data.expiry && (currentExpiry === null || data.expiry < currentExpiry)
      ? data.expiry
      : currentExpiry;
    db.prepare('UPDATE Raw_Materials SET stock_on_hand = ?, nearest_expiry_date = ? WHERE id = ?')
      .run(nextOnHand, nextExpiry, id);
    db.prepare(`
      INSERT INTO Inventory_Transactions (raw_material_id, event_id, transaction_type, qty_delta, notes)
      VALUES (?, NULL, 'Receive', ?, ?)
    `).run(id, data.qty, data.notes);
    const after = getMaterial(db, id);
    const changes = diffRecords(material, after, MATERIAL_AUDIT_FIELDS.filter(([key]) => key === 'stock_on_hand' || key === 'nearest_expiry_date'));
    logChanges(db, actor, {
      source: 'Stock Movement',
      entity: 'Raw_Material',
      entityLabel: `${after.item_code} ${after.name}`,
      changes,
    });
    return after;
  });
}

function getBootstrap(db) {
  return {
    materials: listMaterials(db),
    subRecipes: listSubRecipes(db),
    dishes: listDishes(db),
    events: listEvents(db),
    transactions: listTransactions(db),
  };
}

/* ------------------------------------------------------------------ */
/* Excel / CSV import engine                                           */
/* ------------------------------------------------------------------ */

const MATERIAL_FIELD_ORDER = [
  ['Name', 'name'],
  ['Category', 'category'],
  ['Base_UOM', 'base_uom'],
  ['Unit_Price_AED', 'unit_price_aed'],
  ['Edible_Yield_Pct', 'edible_yield_pct'],
  ['Purchase_Pack_Size', 'purchase_pack_size'],
  ['Stock_On_Hand', 'stock_on_hand'],
  ['Min_Stock_Keep', 'min_stock_keep'],
  ['Storage_Location', 'storage_location'],
  ['Nearest_Expiry_Date', 'nearest_expiry_date'],
];

const MATERIAL_COLUMN_LABELS = {
  Item_Code: 'Item Code',
  Name: 'Name',
  Category: 'Category',
  Base_UOM: 'Base UOM',
  Unit_Price_AED: 'Unit Price (AED)',
  Edible_Yield_Pct: 'Edible Yield %',
  Purchase_Pack_Size: 'Purchase Pack Size',
  Stock_On_Hand: 'Stock On Hand',
  Min_Stock_Keep: 'Min Stock Keep',
  Storage_Location: 'Storage Location',
  Nearest_Expiry_Date: 'Nearest Expiry Date',
};

function normalizeHeader(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function importText(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function matchEnum(text, list) {
  const wanted = importText(text).toLowerCase();
  if (wanted === '') return null;
  return list.find((entry) => entry.toLowerCase() === wanted) ?? null;
}

function parseImportNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'boolean') return NaN;
  let text = String(value).trim();
  if (text === '') return null;
  text = text.replace(/^AED\s*/i, '').replace(/%$/, '').replace(/,/g, '').trim();
  if (text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : NaN;
}

function parseImportDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return undefined;
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${String(y).padStart(4, '0')}-${m}-${d}`;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    const ms = Date.UTC(1899, 11, 30) + Math.round(value * 86400000);
    return new Date(ms).toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  if (text === '') return null;
  let y; let mo; let da;
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/);
  if (m) {
    y = Number(m[1]); mo = Number(m[2]); da = Number(m[3]);
  } else {
    m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (!m) return undefined;
    da = Number(m[1]); mo = Number(m[2]); y = Number(m[3]);
  }
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || da < 1 || da > 31) return undefined;
  const d = new Date(Date.UTC(y, mo - 1, da));
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) return undefined;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
}

function normalizeImportPayload(body) {
  requireObject(body);
  const importType = typeof body.import_type === 'string' ? body.import_type.trim().toLowerCase() : '';
  if (!IMPORT_TYPES.includes(importType)) {
    throw new ApiError(400, "Import type must be 'materials' or 'recipes'.");
  }
  const mode = body.mode === undefined || body.mode === null || body.mode === '' ? 'Upsert' : body.mode;
  if (mode !== 'Upsert') throw new ApiError(400, 'Import mode must be Upsert.');
  if (!Array.isArray(body.rows)) throw new ApiError(400, 'Spreadsheet rows are required. Upload a file first.');
  if (body.rows.length === 0) throw new ApiError(400, 'The spreadsheet has no rows.');
  if (body.rows.length > 20000) {
    throw new ApiError(400, 'The spreadsheet has more than 20,000 rows. Split the file and import it in parts.');
  }
  const rawHeaderRow = Number(body.header_row);
  if (!Number.isInteger(rawHeaderRow) || rawHeaderRow < 1 || rawHeaderRow > body.rows.length) {
    throw new ApiError(400, 'Choose a header row between 1 and the number of uploaded rows.');
  }
  const fileName = typeof body.file_name === 'string' && body.file_name.trim() !== ''
    ? body.file_name.trim().slice(0, 200)
    : 'upload';
  return { importType, mode: 'Upsert', rows: body.rows, headerRow: rawHeaderRow, fileName };
}

function mapImportColumns(expectedColumns, headerCells) {
  const columns = [];
  const normalized = [];
  for (let i = 0; i < headerCells.length; i += 1) {
    const text = importText(headerCells[i]);
    columns.push(text);
    normalized.push(normalizeHeader(text));
  }
  const indexes = {};
  const missing = [];
  for (const col of expectedColumns) {
    const idx = normalized.indexOf(normalizeHeader(col));
    if (idx === -1) missing.push(col);
    else indexes[col] = idx;
  }
  return { columns, indexes, missing };
}

function extractDataRows(rows, headerRow) {
  const list = [];
  for (let r = headerRow; r < rows.length; r += 1) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const blank = row.every((cell) => cell === null || cell === undefined || String(cell).trim() === '');
    if (blank) continue;
    list.push({ rowNumber: r + 1, row });
  }
  return list;
}

function analyzeMaterials(db, ctx) {
  const { rows, headerRow, indexes } = ctx;
  const existingByCode = new Map(
    db.prepare('SELECT * FROM Raw_Materials').all().map((row) => [String(row.item_code).toUpperCase(), row]),
  );
  const usedMaterialIds = new Set();
  for (const r of db.prepare('SELECT DISTINCT raw_material_id AS id FROM Recipe_Items WHERE raw_material_id IS NOT NULL').all()) {
    usedMaterialIds.add(Number(r.id));
  }
  for (const r of db.prepare('SELECT DISTINCT raw_material_id AS id FROM Sub_Recipe_Items').all()) {
    usedMaterialIds.add(Number(r.id));
  }
  const dataRows = extractDataRows(rows, headerRow);
  const previewRows = [];
  const plan = { inserts: [], updates: [] };
  const seen = new Map();
  let inserts = 0;
  let updates = 0;
  let errors = 0;
  let warnings = 0;
  let priceAlerts = 0;

  for (const { rowNumber, row } of dataRows) {
    const get = (col) => row[indexes[col]];
    const issues = [];
    const addIssue = (field, code, severity, message) => issues.push({ row: rowNumber, field, code, severity, message });
    const codeRaw = importText(get('Item_Code')).toUpperCase();
    const nameRaw = importText(get('Name'));

    if (codeRaw === '') {
      addIssue('Item_Code', 'MISSING_VALUE', 'error', 'Item_Code is required.');
      errors += 1;
      previewRows.push({
        key: `row-${rowNumber}`, row_numbers: [rowNumber], action: 'Invalid', code: '', name: nameRaw,
        changes: [], issues,
      });
      continue;
    }
    if (seen.has(codeRaw)) {
      addIssue('Item_Code', 'DUPLICATE_CODE', 'error', `Item_Code ${codeRaw} already appears on row ${seen.get(codeRaw)}.`);
      errors += 1;
      previewRows.push({
        key: `material-${codeRaw}-${rowNumber}`, row_numbers: [rowNumber], action: 'Invalid', code: codeRaw, name: nameRaw,
        changes: [], issues,
      });
      continue;
    }
    seen.set(codeRaw, rowNumber);
    const existing = existingByCode.get(codeRaw) ?? null;

    const numberField = (column, field, label, opts = {}) => {
      const existingVal = existing ? Number(existing[field]) : null;
      const parsed = parseImportNumber(get(column));
      if (parsed === null) {
        if (existing) return existingVal;
        if (opts.insertDefault !== undefined) return opts.insertDefault;
        addIssue(column, 'MISSING_VALUE', 'error', `${label} is required for a new item.`);
        return null;
      }
      if (Number.isNaN(parsed)) {
        addIssue(column, 'INVALID_NUMBER', 'error', `${label} value "${importText(get(column))}" is not a number.`);
        return existingVal;
      }
      if (parsed < 0) {
        addIssue(column, 'NEGATIVE_VALUE', 'error', `${label} cannot be negative (${fmtQty(parsed)}).`);
        return parsed;
      }
      if (parsed === 0 && opts.positive) {
        addIssue(column, 'INVALID_VALUE', 'error', `${label} must be greater than 0.`);
        return parsed;
      }
      if (opts.exclusiveMin !== undefined && parsed <= opts.exclusiveMin) {
        addIssue(column, 'INVALID_VALUE', 'error', `${label} must be greater than ${opts.exclusiveMin}.`);
        return parsed;
      }
      if (opts.max !== undefined && parsed > opts.max) {
        addIssue(column, 'INVALID_VALUE', 'error', `${label} must be ${opts.max} or less.`);
        return parsed;
      }
      return parsed;
    };

    // Name
    let nameVal = existing ? existing.name : null;
    if (nameRaw !== '') nameVal = nameRaw;
    else if (!existing) addIssue('Name', 'MISSING_VALUE', 'error', 'Name is required for a new item.');

    // Category
    let categoryVal = existing ? existing.category : null;
    const catRaw = importText(get('Category'));
    if (catRaw !== '') {
      const matched = matchEnum(catRaw, CATEGORIES);
      if (!matched) addIssue('Category', 'INVALID_VALUE', 'error', `Category "${catRaw}" is not valid. Use one of: ${CATEGORIES.join(', ')}.`);
      else categoryVal = matched;
    } else if (!existing) {
      addIssue('Category', 'MISSING_VALUE', 'error', 'Category is required for a new item.');
    }

    // Base UOM
    let baseUomVal = existing ? existing.base_uom : null;
    const baseRaw = importText(get('Base_UOM'));
    if (baseRaw !== '') {
      const matched = matchEnum(baseRaw, BASE_UOMS);
      if (!matched) addIssue('Base_UOM', 'INVALID_UOM', 'error', `Base_UOM "${baseRaw}" is not valid. Use one of: ${BASE_UOMS.join(', ')}.`);
      else baseUomVal = matched;
    } else if (!existing) {
      addIssue('Base_UOM', 'MISSING_VALUE', 'error', 'Base_UOM is required for a new item.');
    }
    if (existing && baseUomVal !== null && baseUomVal !== existing.base_uom && usedMaterialIds.has(Number(existing.id))) {
      addIssue('Base_UOM', 'UOM_CONFLICT', 'error', `Base_UOM cannot change from ${existing.base_uom} to ${baseUomVal} because ${existing.item_code} is used in recipes.`);
    }

    // Numbers
    const unitPriceVal = numberField('Unit_Price_AED', 'unit_price_aed', 'Unit Price (AED)');
    const yieldVal = numberField('Edible_Yield_Pct', 'edible_yield_pct', 'Edible Yield (%)', { insertDefault: 100, exclusiveMin: 1, max: 100 });
    const packVal = numberField('Purchase_Pack_Size', 'purchase_pack_size', 'Purchase Pack Size', { insertDefault: 1, positive: true });
    const stockVal = numberField('Stock_On_Hand', 'stock_on_hand', 'Stock On Hand', { insertDefault: 0 });
    const minKeepVal = numberField('Min_Stock_Keep', 'min_stock_keep', 'Min Stock Keep', { insertDefault: 0 });

    // Storage location
    let storageVal = existing ? existing.storage_location : null;
    const storageRaw = importText(get('Storage_Location'));
    if (storageRaw !== '') {
      const matched = matchEnum(storageRaw, STORAGE_LOCATIONS);
      if (!matched) addIssue('Storage_Location', 'INVALID_VALUE', 'error', `Storage_Location "${storageRaw}" is not valid. Use one of: ${STORAGE_LOCATIONS.join(', ')}.`);
      else storageVal = matched;
    } else if (!existing) {
      addIssue('Storage_Location', 'MISSING_VALUE', 'error', 'Storage_Location is required for a new item.');
    }

    // Expiry date
    let expiryVal = existing ? existing.nearest_expiry_date ?? null : null;
    const expiryRaw = get('Nearest_Expiry_Date');
    if (expiryRaw !== null && expiryRaw !== undefined && String(expiryRaw).trim() !== '') {
      const parsedDate = parseImportDate(expiryRaw);
      if (parsedDate === undefined) addIssue('Nearest_Expiry_Date', 'INVALID_DATE', 'error', `Nearest_Expiry_Date "${importText(expiryRaw)}" is not a valid date. Use YYYY-MM-DD.`);
      else expiryVal = parsedDate;
    }

    // Price variance warning
    let priceAlert = false;
    const priceValid = typeof unitPriceVal === 'number' && Number.isFinite(unitPriceVal) && unitPriceVal >= 0;
    if (existing && priceValid) {
      const oldPrice = Number(existing.unit_price_aed);
      if (Math.abs(unitPriceVal - oldPrice) > EPSILON) {
        const pct = oldPrice > 0 ? ((unitPriceVal - oldPrice) / oldPrice) * 100 : 100;
        if (Math.abs(pct) > 20) {
          priceAlert = true;
          addIssue(
            'Unit_Price_AED',
            'PRICE_VARIANCE',
            'warning',
            `Unit price ${pct > 0 ? 'rises' : 'drops'} ${fmtQty(Math.abs(pct))}% from AED ${oldPrice.toFixed(2)} to AED ${unitPriceVal.toFixed(2)} (above the 20% variance threshold).`,
          );
        }
      }
    }

    const valueByKey = {
      name: nameVal,
      category: categoryVal,
      base_uom: baseUomVal,
      unit_price_aed: unitPriceVal,
      edible_yield_pct: yieldVal,
      purchase_pack_size: packVal,
      stock_on_hand: stockVal,
      min_stock_keep: minKeepVal,
      storage_location: storageVal,
      nearest_expiry_date: expiryVal,
    };

    const changes = [];
    for (const [label, key] of MATERIAL_FIELD_ORDER) {
      const value = valueByKey[key];
      if (value === null || value === undefined || value === '') continue;
      const oldVal = existing ? existing[key] : null;
      if (existing && auditEqual(oldVal, value)) continue;
      changes.push({
        field: key,
        label,
        old: auditValue(oldVal),
        new: auditValue(value),
        alert: key === 'unit_price_aed' && priceAlert,
      });
    }

    const rowErrorCount = issues.filter((i) => i.severity === 'error').length;
    errors += rowErrorCount;
    warnings += issues.filter((i) => i.severity === 'warning').length;
    if (priceAlert) priceAlerts += 1;
    const action = existing ? 'Update' : 'Insert';
    const rowAction = rowErrorCount > 0 ? 'Invalid' : action;
    previewRows.push({
      key: `material-${codeRaw}`,
      row_numbers: [rowNumber],
      action: rowAction,
      code: codeRaw,
      name: nameVal ?? '',
      changes,
      issues,
    });

    if (rowAction === 'Invalid') continue;
    const data = {
      item_code: codeRaw,
      name: nameVal,
      category: categoryVal,
      base_uom: baseUomVal,
      unit_price_aed: unitPriceVal,
      edible_yield_pct: yieldVal,
      purchase_pack_size: packVal,
      stock_on_hand: stockVal,
      min_stock_keep: minKeepVal,
      storage_location: storageVal,
      nearest_expiry_date: expiryVal,
    };
    if (action === 'Insert') {
      inserts += 1;
      plan.inserts.push({ data });
    } else {
      updates += 1;
      plan.updates.push({ id: Number(existing.id), data });
    }
  }

  const validRows = inserts + updates;
  return {
    rows: previewRows,
    summary: {
      total_rows: dataRows.length,
      valid_rows: validRows,
      updates,
      inserts,
      errors,
      warnings,
      price_alerts: priceAlerts,
    },
    can_commit: errors === 0 && validRows > 0,
    plan,
  };
}

function analyzeRecipes(db, ctx) {
  const { rows, headerRow, indexes } = ctx;
  const materialRows = db.prepare('SELECT * FROM Raw_Materials').all();
  const materialsByCode = new Map(materialRows.map((r) => [String(r.item_code).toUpperCase(), r]));
  const materialsById = new Map(materialRows.map((r) => [Number(r.id), r]));
  const subsById = new Map(listSubRecipes(db).map((sub) => [sub.id, sub]));
  const existingByCode = new Map(
    db.prepare('SELECT * FROM Dishes').all().map((d) => [String(d.code).toUpperCase(), d]),
  );
  const dataRows = extractDataRows(rows, headerRow);
  const ordered = [];
  const groups = new Map();
  let current = null;

  for (const { rowNumber, row } of dataRows) {
    const get = (col) => row[indexes[col]];
    const dishCodeRaw = importText(get('Dish_Code')).toUpperCase();
    const dishNameRaw = importText(get('Dish_Name'));
    const sellRaw = parseImportNumber(get('Selling_Price_AED'));
    const targetRaw = parseImportNumber(get('Target_Food_Cost_Pct'));
    const ingCodeRaw = importText(get('Ingredient_Code')).toUpperCase();
    const qtyRaw = parseImportNumber(get('Net_Qty_Per_Tray'));
    const uomRaw = importText(get('Input_UOM'));

    if (dishCodeRaw === '' && !current) {
      ordered.push({ type: 'orphan', rowNumber });
      continue;
    }

    if (dishCodeRaw !== '') {
      let group = groups.get(dishCodeRaw);
      if (group) {
        const differs = (dishNameRaw !== '' && group.header.name !== dishNameRaw)
          || (sellRaw !== null && !Number.isNaN(sellRaw) && Math.abs(Number(group.header.selling_price) - sellRaw) > EPSILON)
          || (targetRaw !== null && !Number.isNaN(targetRaw) && Math.abs(Number(group.header.target) - targetRaw) > EPSILON);
        if (differs) {
          group.hasConflict = true;
          group.issues.push({
            row: rowNumber,
            field: 'Dish_Code',
            code: 'CONFLICTING_VALUE',
            severity: 'error',
            message: `Dish ${dishCodeRaw} appears again on row ${rowNumber} with different header values than row ${group.headerRowNumber}.`,
          });
        }
        if (!group.rowNumbers.includes(rowNumber)) group.rowNumbers.push(rowNumber);
      } else {
        const existing = existingByCode.get(dishCodeRaw) ?? null;
        group = {
          code: dishCodeRaw,
          existing,
          headerRowNumber: rowNumber,
          rowNumbers: [rowNumber],
          header: {
            name: dishNameRaw !== '' ? dishNameRaw : existing ? existing.name : null,
            selling_price: existing ? Number(existing.selling_price_per_tray_aed) : null,
            target: existing ? Number(existing.target_food_cost_pct) : null,
          },
          issues: [],
          lines: [],
          hasConflict: false,
          priceAlert: false,
        };
        groups.set(dishCodeRaw, group);
        ordered.push({ type: 'group', group });

        const addHeaderIssue = (field, code, severity, message) => group.issues.push({ row: rowNumber, field, code, severity, message });
        if (dishNameRaw === '' && !existing) addHeaderIssue('Dish_Name', 'MISSING_VALUE', 'error', 'Dish_Name is required for a new dish.');

        if (sellRaw === null) {
          if (!existing) addHeaderIssue('Selling_Price_AED', 'MISSING_VALUE', 'error', 'Selling_Price_AED is required for a new dish.');
        } else if (Number.isNaN(sellRaw)) {
          addHeaderIssue('Selling_Price_AED', 'INVALID_NUMBER', 'error', `Selling_Price_AED "${importText(get('Selling_Price_AED'))}" is not a number.`);
        } else if (sellRaw < 0) {
          addHeaderIssue('Selling_Price_AED', 'NEGATIVE_VALUE', 'error', `Selling_Price_AED cannot be negative (${fmtQty(sellRaw)}).`);
        } else if (sellRaw === 0) {
          addHeaderIssue('Selling_Price_AED', 'INVALID_VALUE', 'error', 'Selling_Price_AED must be greater than 0.');
        } else {
          group.header.selling_price = sellRaw;
          if (existing) {
            const oldPrice = Number(existing.selling_price_per_tray_aed);
            if (Math.abs(sellRaw - oldPrice) > EPSILON) {
              const pct = oldPrice > 0 ? ((sellRaw - oldPrice) / oldPrice) * 100 : 100;
              if (Math.abs(pct) > 20) {
                group.priceAlert = true;
                addHeaderIssue(
                  'Selling_Price_AED',
                  'PRICE_VARIANCE',
                  'warning',
                  `Selling price ${pct > 0 ? 'rises' : 'drops'} ${fmtQty(Math.abs(pct))}% from AED ${oldPrice.toFixed(2)} to AED ${sellRaw.toFixed(2)} (above the 20% variance threshold).`,
                );
              }
            }
          }
        }

        if (targetRaw === null) {
          if (!existing) addHeaderIssue('Target_Food_Cost_Pct', 'MISSING_VALUE', 'error', 'Target_Food_Cost_Pct is required for a new dish.');
        } else if (Number.isNaN(targetRaw)) {
          addHeaderIssue('Target_Food_Cost_Pct', 'INVALID_NUMBER', 'error', `Target_Food_Cost_Pct "${importText(get('Target_Food_Cost_Pct'))}" is not a number.`);
        } else if (targetRaw < 0) {
          addHeaderIssue('Target_Food_Cost_Pct', 'NEGATIVE_VALUE', 'error', `Target_Food_Cost_Pct cannot be negative (${fmtQty(targetRaw)}).`);
        } else if (targetRaw === 0 || targetRaw > 100) {
          addHeaderIssue('Target_Food_Cost_Pct', 'INVALID_VALUE', 'error', 'Target_Food_Cost_Pct must be greater than 0 and 100 or less.');
        } else {
          group.header.target = targetRaw;
        }
      }
      current = group;
    } else if (!current.rowNumbers.includes(rowNumber)) {
      current.rowNumbers.push(rowNumber);
    }

    // Ingredient line
    const group = current;
    const addLineIssue = (field, code, severity, message) => group.issues.push({ row: rowNumber, field, code, severity, message });
    const material = ingCodeRaw !== '' ? materialsByCode.get(ingCodeRaw) ?? null : null;
    let lineOk = true;
    if (ingCodeRaw === '') {
      addLineIssue('Ingredient_Code', 'MISSING_VALUE', 'error', 'Ingredient_Code is required for each ingredient row.');
      lineOk = false;
    } else if (!material) {
      addLineIssue('Ingredient_Code', 'UNKNOWN_ITEM_CODE', 'error', `Ingredient_Code ${ingCodeRaw} does not match any raw material.`);
      lineOk = false;
    }
    let qty = null;
    if (qtyRaw === null) {
      addLineIssue('Net_Qty_Per_Tray', 'MISSING_VALUE', 'error', 'Net_Qty_Per_Tray is required.');
      lineOk = false;
    } else if (Number.isNaN(qtyRaw)) {
      addLineIssue('Net_Qty_Per_Tray', 'INVALID_NUMBER', 'error', `Net_Qty_Per_Tray "${importText(get('Net_Qty_Per_Tray'))}" is not a number.`);
      lineOk = false;
    } else if (qtyRaw < 0) {
      addLineIssue('Net_Qty_Per_Tray', 'NEGATIVE_VALUE', 'error', `Net_Qty_Per_Tray cannot be negative (${fmtQty(qtyRaw)}).`);
      lineOk = false;
    } else if (qtyRaw === 0) {
      addLineIssue('Net_Qty_Per_Tray', 'INVALID_VALUE', 'error', 'Net_Qty_Per_Tray must be greater than 0.');
      lineOk = false;
    } else {
      qty = qtyRaw;
    }
    let uom = null;
    if (uomRaw === '') {
      addLineIssue('Input_UOM', 'MISSING_VALUE', 'error', 'Input_UOM is required.');
      lineOk = false;
    } else {
      const matched = matchEnum(uomRaw, INPUT_UOMS);
      if (!matched) {
        addLineIssue('Input_UOM', 'INVALID_UOM', 'error', `Input_UOM "${uomRaw}" is not valid. Use one of: ${INPUT_UOMS.join(', ')}.`);
        lineOk = false;
      } else if (material && INPUT_BASE[matched] !== material.base_uom) {
        addLineIssue('Input_UOM', 'INVALID_UOM', 'error', `Input_UOM ${matched} is not compatible with ${material.base_uom} for ${material.item_code}.`);
        lineOk = false;
      } else {
        uom = matched;
      }
    }
    group.lines.push({ rowNumber, material, qty, uom, ok: lineOk });
  }

  const previewRows = [];
  const plan = { dishes: [] };
  let inserts = 0;
  let updates = 0;
  let errors = 0;
  let warnings = 0;
  let priceAlerts = 0;

  for (const entry of ordered) {
    if (entry.type === 'orphan') {
      errors += 1;
      previewRows.push({
        key: `row-${entry.rowNumber}`,
        row_numbers: [entry.rowNumber],
        action: 'Invalid',
        code: '',
        name: '',
        changes: [],
        issues: [{
          row: entry.rowNumber,
          field: 'Dish_Code',
          code: 'MISSING_VALUE',
          severity: 'error',
          message: 'Dish_Code is required on the first ingredient row.',
        }],
      });
      continue;
    }
    const g = entry.group;
    const beforeItems = g.existing
      ? db.prepare('SELECT * FROM Recipe_Items WHERE dish_id = ? ORDER BY id').all(Number(g.existing.id))
      : [];
    const newItems = g.lines
      .filter((line) => line.ok && line.material)
      .map((line) => ({ raw_material_id: Number(line.material.id), net_qty_per_tray: line.qty, input_uom: line.uom }));
    const action = g.existing ? 'Update' : 'Insert';
    const changes = [];
    const pushChange = (field, label, oldVal, newVal, alert = false) => {
      if (g.existing && auditEqual(oldVal, newVal)) return;
      changes.push({ field, label, old: auditValue(oldVal), new: auditValue(newVal), alert });
    };
    pushChange('name', 'Dish Name', g.existing ? g.existing.name : null, g.header.name);
    pushChange(
      'selling_price_per_tray_aed',
      'Selling Price (AED)',
      g.existing ? Number(g.existing.selling_price_per_tray_aed) : null,
      g.header.selling_price,
      g.priceAlert,
    );
    pushChange(
      'target_food_cost_pct',
      'Target Food Cost %',
      g.existing ? Number(g.existing.target_food_cost_pct) : null,
      g.header.target,
    );
    if (!g.existing) pushChange('category', 'Category', null, 'Uncategorised');
    const linesText = newItems.length === 0
      ? 'none'
      : newItems
        .map((it) => {
          const mat = materialsById.get(it.raw_material_id);
          return `${mat ? `${mat.item_code} ${mat.name}` : `Material #${it.raw_material_id}`}: ${fmtQty(it.net_qty_per_tray)} ${it.input_uom}`;
        })
        .join('; ');
    if (!g.existing) {
      changes.push({ field: 'items', label: 'Recipe Lines', old: null, new: linesText, alert: false });
    } else if (recipeLinesKey(beforeItems) !== recipeLinesKey(newItems)) {
      changes.push({
        field: 'items',
        label: 'Recipe Lines',
        old: describeRecipeLines(beforeItems, materialsById, subsById),
        new: linesText,
        alert: false,
      });
    }

    const groupErrorCount = g.issues.filter((i) => i.severity === 'error').length;
    errors += groupErrorCount;
    warnings += g.issues.filter((i) => i.severity === 'warning').length;
    if (g.priceAlert) priceAlerts += 1;
    const valid = groupErrorCount === 0 && !g.hasConflict;
    previewRows.push({
      key: `dish-${g.code}`,
      row_numbers: g.rowNumbers,
      action: valid ? action : 'Invalid',
      code: g.code,
      name: g.header.name ?? g.code,
      changes,
      issues: g.issues,
    });
    if (!valid) continue;
    if (action === 'Insert') inserts += 1;
    else updates += 1;
    plan.dishes.push({
      action,
      id: g.existing ? Number(g.existing.id) : null,
      code: g.code,
      name: g.header.name,
      category: g.existing ? g.existing.category : 'Uncategorised',
      selling_price_per_tray_aed: g.header.selling_price,
      target_food_cost_pct: g.header.target,
      items: newItems,
    });
  }

  const validRows = inserts + updates;
  return {
    rows: previewRows,
    summary: {
      total_rows: dataRows.length,
      valid_rows: validRows,
      updates,
      inserts,
      errors,
      warnings,
      price_alerts: priceAlerts,
    },
    can_commit: errors === 0 && validRows > 0,
    plan,
  };
}

function analyzeImport(db, body) {
  const ctx = normalizeImportPayload(body);
  const expected = IMPORT_COLUMNS[ctx.importType];
  const headerCells = Array.isArray(ctx.rows[ctx.headerRow - 1]) ? ctx.rows[ctx.headerRow - 1] : [];
  const { columns, indexes, missing } = mapImportColumns(expected, headerCells);
  const base = {
    import_type: ctx.importType,
    file_name: ctx.fileName,
    header_row: ctx.headerRow,
    mode: 'Upsert',
    expected_columns: expected,
    missing_columns: missing,
    columns,
  };
  if (missing.length > 0) {
    return {
      ctx,
      plan: ctx.importType === 'materials' ? { inserts: [], updates: [] } : { dishes: [] },
      preview: {
        ...base,
        summary: { total_rows: 0, valid_rows: 0, updates: 0, inserts: 0, errors: 0, warnings: 0, price_alerts: 0 },
        can_commit: false,
        rows: [],
      },
    };
  }
  const result = ctx.importType === 'materials'
    ? analyzeMaterials(db, { ...ctx, columns, indexes })
    : analyzeRecipes(db, { ...ctx, columns, indexes });
  return {
    ctx,
    plan: result.plan,
    preview: { ...base, summary: result.summary, can_commit: result.can_commit, rows: result.rows },
  };
}

function applyMaterialPlan(db, plan, batchId, fileName, actor) {
  const state = {
    materials: [],
    dishes: [],
    dish_items: {},
    inserted_materials: [],
    inserted_dishes: [],
    adjustment_tx_ids: [],
    rows: [],
    prior_tx_max_id: Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM Inventory_Transactions').get()?.m ?? 0),
  };
  let appliedInserts = 0;
  let appliedUpdates = 0;
  let stockAdjusted = 0;

  for (const item of plan.updates) {
    const before = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(item.id);
    if (!before) continue;
    state.materials.push(before);
    const d = item.data;
    db.prepare(`
      UPDATE Raw_Materials SET
        name = ?, category = ?, base_uom = ?, unit_price_aed = ?, edible_yield_pct = ?, purchase_pack_size = ?,
        stock_on_hand = ?, min_stock_keep = ?, storage_location = ?, nearest_expiry_date = ?
      WHERE id = ?
    `).run(
      d.name, d.category, d.base_uom, d.unit_price_aed, d.edible_yield_pct, d.purchase_pack_size,
      d.stock_on_hand, d.min_stock_keep, d.storage_location, d.nearest_expiry_date, item.id,
    );
    const after = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(item.id);
    state.rows.push({
      table: 'Raw_Materials',
      id: Number(after.id),
      label: `${after.item_code} ${after.name}`,
      before,
      after,
    });
    logChanges(db, actor, {
      source: 'Excel Import',
      entity: 'Raw_Material',
      entityLabel: `${after.item_code} ${after.name}`,
      changes: diffRecords(before, after, MATERIAL_AUDIT_FIELDS),
      importBatchId: batchId,
    });
    const delta = Number(after.stock_on_hand) - Number(before.stock_on_hand);
    if (Math.abs(delta) > EPSILON) {
      const tx = db.prepare(`
        INSERT INTO Inventory_Transactions (raw_material_id, event_id, transaction_type, qty_delta, notes)
        VALUES (?, NULL, 'Adjustment', ?, ?)
      `).run(after.id, delta, `Excel import adjustment (batch #${batchId}, file ${fileName})`);
      state.adjustment_tx_ids.push(Number(tx.lastInsertRowid));
      stockAdjusted += 1;
    }
    appliedUpdates += 1;
  }

  for (const item of plan.inserts) {
    const d = item.data;
    const res = db.prepare(`
      INSERT INTO Raw_Materials
        (item_code, name, category, base_uom, unit_price_aed, edible_yield_pct, purchase_pack_size,
         stock_on_hand, reserved_stock, min_stock_keep, storage_location, nearest_expiry_date, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1)
    `).run(
      d.item_code, d.name, d.category, d.base_uom, d.unit_price_aed, d.edible_yield_pct, d.purchase_pack_size,
      d.stock_on_hand, d.min_stock_keep, d.storage_location, d.nearest_expiry_date,
    );
    const created = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(Number(res.lastInsertRowid));
    state.inserted_materials.push({ id: Number(created.id), item_code: created.item_code, name: created.name });
    state.rows.push({
      table: 'Raw_Materials',
      id: Number(created.id),
      label: `${created.item_code} ${created.name}`,
      before: null,
      after: created,
    });
    logAudit(db, actor, {
      source: 'Excel Import',
      entity: 'Raw_Material',
      entityLabel: `${created.item_code} ${created.name}`,
      fieldChanged: '(new record)',
      oldValue: null,
      newValue: materialSummary(serializeMaterial(created)),
      importBatchId: batchId,
    });
    appliedInserts += 1;
  }

  return { state, stats: { inserted: appliedInserts, updated: appliedUpdates, stock_adjustments: stockAdjusted } };
}

function applyRecipePlan(db, plan, batchId, actor) {
  const { materialsById, subsById } = mapsFor(db);
  const state = {
    materials: [],
    dishes: [],
    dish_items: {},
    inserted_materials: [],
    inserted_dishes: [],
    adjustment_tx_ids: [],
    rows: [],
    prior_tx_max_id: Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM Inventory_Transactions').get()?.m ?? 0),
  };
  let appliedInserts = 0;
  let appliedUpdates = 0;
  const insertItem = db.prepare(
    'INSERT INTO Recipe_Items (dish_id, raw_material_id, sub_recipe_id, net_qty_per_tray, input_uom) VALUES (?, ?, NULL, ?, ?)',
  );

  for (const dish of plan.dishes) {
    if (dish.action === 'Update') {
      const beforeRow = db.prepare('SELECT * FROM Dishes WHERE id = ?').get(dish.id);
      if (!beforeRow) continue;
      const beforeItems = db.prepare('SELECT * FROM Recipe_Items WHERE dish_id = ? ORDER BY id').all(dish.id);
      state.dishes.push(beforeRow);
      state.dish_items[String(dish.id)] = beforeItems;
      db.prepare(
        'UPDATE Dishes SET name = ?, category = ?, target_food_cost_pct = ?, selling_price_per_tray_aed = ? WHERE id = ?',
      ).run(dish.name, dish.category, dish.target_food_cost_pct, dish.selling_price_per_tray_aed, dish.id);
      db.prepare('DELETE FROM Recipe_Items WHERE dish_id = ?').run(dish.id);
      for (const line of dish.items) insertItem.run(dish.id, line.raw_material_id, line.net_qty_per_tray, line.input_uom);
      const afterRow = db.prepare('SELECT * FROM Dishes WHERE id = ?').get(dish.id);
      const afterItems = db.prepare('SELECT * FROM Recipe_Items WHERE dish_id = ? ORDER BY id').all(dish.id);
      state.rows.push({
        table: 'Dishes',
        id: Number(dish.id),
        label: `${afterRow.code} ${afterRow.name}`,
        before: { ...beforeRow, items: beforeItems },
        after: { ...afterRow, items: afterItems },
      });
      const changes = diffRecords(beforeRow, afterRow, DISH_AUDIT_FIELDS.filter(([key]) => key !== 'items'));
      if (recipeLinesKey(beforeItems) !== recipeLinesKey(afterItems)) {
        changes.push({
          field: 'Recipe Lines',
          old: describeRecipeLines(beforeItems, materialsById, subsById),
          new: describeRecipeLines(afterItems, materialsById, subsById),
        });
      }
      logChanges(db, actor, {
        source: 'Excel Import',
        entity: 'Dish',
        entityLabel: `${afterRow.code} ${afterRow.name}`,
        changes,
        importBatchId: batchId,
      });
      appliedUpdates += 1;
    } else {
      const res = db.prepare(`
        INSERT INTO Dishes (code, name, category, target_food_cost_pct, selling_price_per_tray_aed)
        VALUES (?, ?, ?, ?, ?)
      `).run(dish.code, dish.name, dish.category, dish.target_food_cost_pct, dish.selling_price_per_tray_aed);
      const dishId = Number(res.lastInsertRowid);
      for (const line of dish.items) insertItem.run(dishId, line.raw_material_id, line.net_qty_per_tray, line.input_uom);
      const created = getDish(db, dishId);
      state.inserted_dishes.push({ id: dishId, code: created.code, name: created.name });
      const createdRow = db.prepare('SELECT * FROM Dishes WHERE id = ?').get(dishId);
      const createdItems = db.prepare('SELECT * FROM Recipe_Items WHERE dish_id = ? ORDER BY id').all(dishId);
      state.rows.push({
        table: 'Dishes',
        id: dishId,
        label: `${created.code} ${created.name}`,
        before: null,
        after: { ...createdRow, items: createdItems },
      });
      logAudit(db, actor, {
        source: 'Excel Import',
        entity: 'Dish',
        entityLabel: `${created.code} ${created.name}`,
        fieldChanged: '(new record)',
        oldValue: null,
        newValue: dishSummary(created, materialsById, subsById),
        importBatchId: batchId,
      });
      appliedInserts += 1;
    }
  }

  return { state, stats: { inserted: appliedInserts, updated: appliedUpdates, stock_adjustments: 0 } };
}

function serializeImportBatch(row) {
  let summary = {};
  try {
    summary = row.summary_json ? JSON.parse(row.summary_json) : {};
  } catch {
    summary = {};
  }
  return {
    id: Number(row.id),
    import_type: row.import_type,
    file_name: row.file_name,
    header_row: Number(row.header_row),
    mode: row.mode,
    status: row.status,
    summary,
    user_name: row.user_name,
    role: row.role,
    created_at: row.created_at,
    reverted_at: row.reverted_at ?? null,
  };
}

function getImportBatch(db, id) {
  const row = db.prepare('SELECT * FROM Import_Batches WHERE id = ?').get(id);
  if (!row) throw new ApiError(404, 'Import batch not found.');
  return row;
}

function listImports(db) {
  return db.prepare(`
    SELECT id, import_type, file_name, header_row, mode, status, summary_json, user_name, role, created_at, reverted_at
    FROM Import_Batches ORDER BY id DESC
  `).all().map(serializeImportBatch);
}

function commitImport(db, body, actor) {
  const { preview, plan, ctx } = analyzeImport(db, body);
  if (preview.missing_columns.length > 0) {
    throw new ApiError(409, `The header row is missing required columns: ${preview.missing_columns.join(', ')}. Nothing was imported.`);
  }
  if (preview.summary.errors > 0) {
    throw new ApiError(409, `The file has ${preview.summary.errors} validation error(s). Fix the file and preview it again. Nothing was imported.`);
  }
  if (preview.summary.valid_rows === 0) {
    throw new ApiError(409, 'The file has no valid rows to import. Nothing was imported.');
  }

  return runInTransaction(db, () => {
    const batchRes = db.prepare(`
      INSERT INTO Import_Batches (import_type, file_name, header_row, mode, status, summary_json, previous_state_json, row_snapshots_json, user_name, role)
      VALUES (?, ?, ?, 'Upsert', 'Applied', '{}', '{}', '[]', ?, ?)
    `).run(ctx.importType, ctx.fileName, ctx.headerRow, actor.user_name, actor.role);
    const batchId = Number(batchRes.lastInsertRowid);
    const applied = ctx.importType === 'materials'
      ? applyMaterialPlan(db, plan, batchId, ctx.fileName, actor)
      : applyRecipePlan(db, plan, batchId, actor);
    const summary = { ...preview.summary, applied: applied.stats };
    const snapshots = { prior_tx_max_id: applied.state.prior_tx_max_id ?? 0, rows: applied.state.rows ?? [] };
    db.prepare('UPDATE Import_Batches SET summary_json = ?, previous_state_json = ?, row_snapshots_json = ? WHERE id = ?')
      .run(JSON.stringify(summary), JSON.stringify(applied.state), JSON.stringify(snapshots), batchId);
    return serializeImportBatch(getImportBatch(db, batchId));
  });
}

function revertImport(db, batchId, actor, options = {}) {
  const opts = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
  const reason = typeof opts.reason === 'string' ? opts.reason.trim() : '';
  const force = opts.force === true;
  const varianceConfirmed = opts.confirm_variance === true;
  if (reason.length < 3) {
    throw new ApiError(
      400,
      `Enter a reason note (at least 3 characters) before reverting import batch #${batchId}. The note is saved in the audit log.`,
    );
  }

  return runInTransaction(db, () => {
    const batch = db.prepare('SELECT * FROM Import_Batches WHERE id = ?').get(batchId);
    if (!batch) throw new ApiError(404, 'Import batch not found.');
    if (batch.status !== 'Applied') {
      throw new ApiError(409, `Import batch #${batchId} (${batch.file_name}) is already Reverted.`);
    }
    let state;
    try {
      state = JSON.parse(batch.previous_state_json);
    } catch {
      state = null;
    }
    if (!state || typeof state !== 'object') {
      throw new ApiError(409, 'This batch has no saved snapshot, so it cannot be reverted.');
    }
    const safeState = {
      materials: Array.isArray(state.materials) ? state.materials : [],
      dishes: Array.isArray(state.dishes) ? state.dishes : [],
      dish_items: state.dish_items && typeof state.dish_items === 'object' ? state.dish_items : {},
      inserted_materials: Array.isArray(state.inserted_materials) ? state.inserted_materials : [],
      inserted_dishes: Array.isArray(state.inserted_dishes) ? state.inserted_dishes : [],
      adjustment_tx_ids: Array.isArray(state.adjustment_tx_ids) ? state.adjustment_tx_ids : [],
    };

    let snapshot = null;
    try {
      snapshot = batch.row_snapshots_json ? JSON.parse(batch.row_snapshots_json) : null;
    } catch {
      snapshot = null;
    }
    const snapRows = snapshot && Array.isArray(snapshot.rows) ? snapshot.rows : null;
    const priorTxMaxId = snapshot && Number.isFinite(Number(snapshot.prior_tx_max_id))
      ? Number(snapshot.prior_tx_max_id)
      : null;
    const snapMaterialById = new Map();
    if (snapRows) {
      for (const row of snapRows) {
        if (row && row.table === 'Raw_Materials' && row.before && row.after) {
          snapMaterialById.set(Number(row.id), row);
        }
      }
    }
    const adjustmentIds = new Set(safeState.adjustment_tx_ids.map((v) => Number(v)));

    const laterTransactions = (materialId) => {
      const rows = priorTxMaxId !== null
        ? db.prepare('SELECT id, transaction_type, qty_delta FROM Inventory_Transactions WHERE raw_material_id = ? AND id > ?').all(materialId, priorTxMaxId)
        : db.prepare('SELECT id, transaction_type, qty_delta FROM Inventory_Transactions WHERE raw_material_id = ? AND created_at > ?').all(materialId, batch.created_at);
      return rows.filter((t) => !adjustmentIds.has(Number(t.id)));
    };

    const hardBlockers = [];
    const forceBlockers = [];
    const varianceBlockers = [];
    const forcedKeepInserted = new Set();
    const compensatedUpdated = new Map();

    // Inserted materials: recipe use is a hard block; later stock movements need a forced, audited deactivation.
    for (const m of safeState.inserted_materials) {
      const material = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(Number(m.id));
      if (!material) continue;
      const recipeUse = db.prepare('SELECT COUNT(*) AS c FROM Recipe_Items WHERE raw_material_id = ?').get(Number(m.id));
      const subUse = db.prepare('SELECT COUNT(*) AS c FROM Sub_Recipe_Items WHERE raw_material_id = ?').get(Number(m.id));
      if (Number(recipeUse.c) + Number(subUse.c) > 0) {
        hardBlockers.push(`${material.item_code} ${material.name} was added by this import and is now used in a recipe`);
        continue;
      }
      if (laterTransactions(Number(m.id)).length > 0) {
        if (Number(material.reserved_stock) > EPSILON) {
          hardBlockers.push(`${material.item_code} ${material.name} was added by this import and is reserved on a confirmed event`);
        } else if (!force) {
          forceBlockers.push(`${material.item_code} ${material.name} was added by this import and now has stock transactions`);
        } else {
          forcedKeepInserted.add(Number(m.id));
        }
      }
    }
    for (const d of safeState.inserted_dishes) {
      const dish = db.prepare('SELECT * FROM Dishes WHERE id = ?').get(Number(d.id));
      if (!dish) continue;
      const evUse = db.prepare('SELECT COUNT(*) AS c FROM Event_Dishes WHERE dish_id = ?').get(Number(d.id));
      if (Number(evUse.c) > 0) {
        hardBlockers.push(`${dish.code} ${dish.name} was added by this import and is now on an event`);
      }
    }

    // Updated materials: detect stock activity after the import.
    for (const raw of safeState.materials) {
      const id = Number(raw.id);
      const current = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(id);
      if (!current) continue;
      const later = laterTransactions(id);
      const snap = snapMaterialById.get(id);
      if (!snap) {
        if (later.length > 0 && !force) {
          forceBlockers.push(
            `${current.item_code} ${current.name} has stock movements after this import (${later.length} transaction${later.length === 1 ? '' : 's'}). Reverting would change stock that later issues depend on`,
          );
        }
        continue;
      }
      const importDelta = Number(snap.after.stock_on_hand) - Number(snap.before.stock_on_hand);
      const stockMoved = Math.abs(Number(current.stock_on_hand) - Number(snap.after.stock_on_hand)) > EPSILON;
      if (later.length === 0 && !stockMoved) continue;
      if (later.length > 0 && !force) {
        forceBlockers.push(
          `${current.item_code} ${current.name} has stock movements after this import (${later.length} transaction${later.length === 1 ? '' : 's'}). Reverting would change stock that later issues depend on`,
        );
        continue;
      }
      const rawTarget = Number(current.stock_on_hand) - importDelta;
      if (rawTarget < -EPSILON) {
        if (!force || !varianceConfirmed) {
          varianceBlockers.push(
            `${current.item_code} ${current.name}: reversing the import would push stock to ${fmtQty(rawTarget)} ${current.base_uom}`,
          );
          continue;
        }
        compensatedUpdated.set(id, { target: 0, clamped: true, importDelta });
      } else {
        compensatedUpdated.set(id, { target: rawTarget, clamped: false, importDelta });
      }
    }

    if (hardBlockers.length > 0) {
      throw new ApiError(409, `This import cannot be reverted because: ${hardBlockers.join('; ')}. Remove those links first.`);
    }
    if (forceBlockers.length > 0) {
      throw new ApiError(
        409,
        `Revert blocked because later stock activity depends on this import: ${forceBlockers.join('; ')}. An Admin can force the revert with a reason note to post an audited compensating stock adjustment.`,
      );
    }
    if (varianceBlockers.length > 0) {
      throw new ApiError(
        409,
        `Variance confirmation required. Reverting this import would push stock below zero for: ${varianceBlockers.join('; ')}. An Admin must confirm the variance adjustment to continue; stock is clamped to 0 and the change is audited.`,
      );
    }

    const stats = {
      restored_materials: 0,
      restored_dishes: 0,
      deleted_materials: 0,
      deactivated_materials: 0,
      deleted_dishes: 0,
      removed_transactions: 0,
      compensating_adjustments: 0,
    };
    const keepAdjustmentFor = new Set([...forcedKeepInserted, ...compensatedUpdated.keys()]);
    for (const txId of safeState.adjustment_tx_ids) {
      const tx = db.prepare('SELECT raw_material_id FROM Inventory_Transactions WHERE id = ?').get(Number(txId));
      if (!tx) continue;
      if (keepAdjustmentFor.has(Number(tx.raw_material_id))) continue;
      const res = db.prepare('DELETE FROM Inventory_Transactions WHERE id = ?').run(Number(txId));
      if (Number(res.changes) > 0) stats.removed_transactions += 1;
    }

    const insertAdjustment = db.prepare(`
      INSERT INTO Inventory_Transactions (raw_material_id, event_id, transaction_type, qty_delta, notes)
      VALUES (?, NULL, 'Adjustment', ?, ?)
    `);

    for (const raw of safeState.materials) {
      const id = Number(raw.id);
      const current = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(id);
      if (!current) continue;
      const comp = compensatedUpdated.get(id) ?? null;
      const targetStock = comp ? comp.target : Number(raw.stock_on_hand);
      db.prepare(`
        UPDATE Raw_Materials SET
          item_code = ?, name = ?, category = ?, base_uom = ?, unit_price_aed = ?, edible_yield_pct = ?,
          purchase_pack_size = ?, stock_on_hand = ?, min_stock_keep = ?, storage_location = ?,
          nearest_expiry_date = ?, is_active = ?
        WHERE id = ?
      `).run(
        raw.item_code, raw.name, raw.category, raw.base_uom, raw.unit_price_aed, raw.edible_yield_pct,
        raw.purchase_pack_size, targetStock, raw.min_stock_keep, raw.storage_location,
        raw.nearest_expiry_date, raw.is_active, id,
      );
      const restored = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(id);
      logChanges(db, actor, {
        source: 'Import Revert',
        entity: 'Raw_Material',
        entityLabel: `${restored.item_code} ${restored.name}`,
        changes: diffRecords(current, restored, MATERIAL_AUDIT_FIELDS),
        importBatchId: batchId,
      });
      if (comp) {
        if (Math.abs(targetStock - Number(current.stock_on_hand)) > EPSILON) {
          insertAdjustment.run(
            id,
            targetStock - Number(current.stock_on_hand),
            `Import revert compensating adjustment (batch #${batchId}, reason: ${reason})`,
          );
          stats.compensating_adjustments += 1;
        }
        logAudit(db, actor, {
          source: 'Import Revert',
          entity: 'Import_Batch',
          entityLabel: `Batch #${batchId} ${batch.file_name}`,
          fieldChanged: 'Forced Compensatory Adjustment',
          oldValue: `${restored.item_code} ${restored.name}: ${fmtQty(Number(current.stock_on_hand))} ${restored.base_uom}`,
          newValue: `${fmtQty(targetStock)} ${restored.base_uom}${comp.clamped ? ' (clamped to 0 after variance confirmation)' : ''} — ${reason}`,
          importBatchId: batchId,
        });
      }
      stats.restored_materials += 1;
    }

    const { materialsById, subsById } = mapsFor(db);
    for (const raw of safeState.dishes) {
      const current = db.prepare('SELECT * FROM Dishes WHERE id = ?').get(Number(raw.id));
      if (!current) continue;
      const beforeItems = db.prepare('SELECT * FROM Recipe_Items WHERE dish_id = ? ORDER BY id').all(Number(raw.id));
      db.prepare('UPDATE Dishes SET code = ?, name = ?, category = ?, target_food_cost_pct = ?, selling_price_per_tray_aed = ? WHERE id = ?')
        .run(raw.code, raw.name, raw.category, raw.target_food_cost_pct, raw.selling_price_per_tray_aed, Number(raw.id));
      const rawItems = safeState.dish_items[String(raw.id)] ?? [];
      db.prepare('DELETE FROM Recipe_Items WHERE dish_id = ?').run(Number(raw.id));
      const insertItem = db.prepare(
        'INSERT INTO Recipe_Items (dish_id, raw_material_id, sub_recipe_id, net_qty_per_tray, input_uom) VALUES (?, ?, ?, ?, ?)',
      );
      for (const it of rawItems) {
        insertItem.run(Number(raw.id), it.raw_material_id ?? null, it.sub_recipe_id ?? null, it.net_qty_per_tray, it.input_uom);
      }
      const restored = db.prepare('SELECT * FROM Dishes WHERE id = ?').get(Number(raw.id));
      const afterItems = db.prepare('SELECT * FROM Recipe_Items WHERE dish_id = ? ORDER BY id').all(Number(raw.id));
      const changes = diffRecords(current, restored, DISH_AUDIT_FIELDS.filter(([key]) => key !== 'items'));
      if (recipeLinesKey(beforeItems) !== recipeLinesKey(afterItems)) {
        changes.push({
          field: 'Recipe Lines',
          old: describeRecipeLines(beforeItems, materialsById, subsById),
          new: describeRecipeLines(afterItems, materialsById, subsById),
        });
      }
      logChanges(db, actor, {
        source: 'Import Revert',
        entity: 'Dish',
        entityLabel: `${restored.code} ${restored.name}`,
        changes,
        importBatchId: batchId,
      });
      stats.restored_dishes += 1;
    }

    for (const d of safeState.inserted_dishes) {
      const current = db.prepare('SELECT * FROM Dishes WHERE id = ?').get(Number(d.id));
      if (!current) continue;
      const items = db.prepare('SELECT * FROM Recipe_Items WHERE dish_id = ? ORDER BY id').all(Number(d.id));
      const full = { ...serializeDishRow(current), items };
      db.prepare('DELETE FROM Recipe_Items WHERE dish_id = ?').run(Number(d.id));
      db.prepare('DELETE FROM Dishes WHERE id = ?').run(Number(d.id));
      logAudit(db, actor, {
        source: 'Import Revert',
        entity: 'Dish',
        entityLabel: `${current.code} ${current.name}`,
        fieldChanged: '(deleted)',
        oldValue: dishSummary(full, materialsById, subsById),
        newValue: null,
        importBatchId: batchId,
      });
      stats.deleted_dishes += 1;
    }

    for (const m of safeState.inserted_materials) {
      const id = Number(m.id);
      const current = db.prepare('SELECT * FROM Raw_Materials WHERE id = ?').get(id);
      if (!current) continue;
      if (forcedKeepInserted.has(id)) {
        db.prepare('UPDATE Raw_Materials SET is_active = 0, stock_on_hand = 0, reserved_stock = 0 WHERE id = ?').run(id);
        if (Number(current.stock_on_hand) > EPSILON) {
          insertAdjustment.run(
            id,
            -Number(current.stock_on_hand),
            `Import revert forced deactivation (batch #${batchId}, reason: ${reason})`,
          );
          stats.compensating_adjustments += 1;
        }
        logAudit(db, actor, {
          source: 'Import Revert',
          entity: 'Raw_Material',
          entityLabel: `${current.item_code} ${current.name}`,
          fieldChanged: '(deactivated by forced revert)',
          oldValue: materialSummary(serializeMaterial(current)),
          newValue: `Inactive, stock zeroed with audited adjustment — ${reason}`,
          importBatchId: batchId,
        });
        stats.deactivated_materials += 1;
        continue;
      }
      db.prepare('DELETE FROM Raw_Materials WHERE id = ?').run(id);
      logAudit(db, actor, {
        source: 'Import Revert',
        entity: 'Raw_Material',
        entityLabel: `${current.item_code} ${current.name}`,
        fieldChanged: '(deleted)',
        oldValue: materialSummary(serializeMaterial(current)),
        newValue: null,
        importBatchId: batchId,
      });
      stats.deleted_materials += 1;
    }

    db.prepare("UPDATE Import_Batches SET status = 'Reverted', reverted_at = datetime('now') WHERE id = ?").run(batchId);
    const revertedAt = db.prepare('SELECT reverted_at FROM Import_Batches WHERE id = ?').get(batchId).reverted_at;
    let summary = {};
    try {
      summary = JSON.parse(batch.summary_json) ?? {};
    } catch {
      summary = {};
    }
    summary.revert = {
      reverted_at: revertedAt,
      reverted_by: actor.user_name,
      reverted_by_role: actor.role,
      reason,
      forced: force,
      variance_confirmed: varianceConfirmed,
      ...stats,
    };
    db.prepare('UPDATE Import_Batches SET summary_json = ? WHERE id = ?').run(JSON.stringify(summary), batchId);
    const updated = db.prepare('SELECT * FROM Import_Batches WHERE id = ?').get(batchId);
    logAudit(db, actor, {
      source: 'Import Revert',
      entity: 'Import_Batch',
      entityLabel: `Batch #${batchId} ${batch.file_name}`,
      fieldChanged: 'Status',
      oldValue: 'Applied',
      newValue: 'Reverted',
      importBatchId: batchId,
    });
    logAudit(db, actor, {
      source: 'Import Revert',
      entity: 'Import_Batch',
      entityLabel: `Batch #${batchId} ${batch.file_name}`,
      fieldChanged: 'Revert Reason',
      oldValue: null,
      newValue: reason,
      importBatchId: batchId,
    });
    if (force) {
      logAudit(db, actor, {
        source: 'Import Revert',
        entity: 'Import_Batch',
        entityLabel: `Batch #${batchId} ${batch.file_name}`,
        fieldChanged: 'Forced Revert',
        oldValue: 'No',
        newValue: varianceConfirmed ? 'Yes (variance confirmed)' : 'Yes',
        importBatchId: batchId,
      });
    }
    return serializeImportBatch(updated);
  });
}

function revertLastImport(db, actor, options = {}) {
  const latest = db.prepare("SELECT id FROM Import_Batches WHERE status = 'Applied' ORDER BY id DESC LIMIT 1").get();
  if (!latest) throw new ApiError(409, 'There is no applied import batch to revert.');
  return revertImport(db, Number(latest.id), actor, options);
}

function listAuditLog(db, searchParams) {
  const where = [];
  const params = [];
  const q = (searchParams.get('q') ?? '').trim();
  if (q !== '') {
    const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    where.push(
      "(user_name LIKE ? ESCAPE '\\' OR role LIKE ? ESCAPE '\\' OR action_source LIKE ? ESCAPE '\\' OR entity LIKE ? ESCAPE '\\' OR entity_label LIKE ? ESCAPE '\\' OR field_changed LIKE ? ESCAPE '\\' OR COALESCE(old_value, '') LIKE ? ESCAPE '\\' OR COALESCE(new_value, '') LIKE ? ESCAPE '\\' OR CAST(COALESCE(import_batch_id, '') AS TEXT) LIKE ? ESCAPE '\\')",
    );
    for (let i = 0; i < 9; i += 1) params.push(like);
  }
  const filters = [['source', 'action_source'], ['entity', 'entity'], ['role', 'role']];
  for (const [param, column] of filters) {
    const value = (searchParams.get(param) ?? '').trim();
    if (value !== '') {
      where.push(`${column} = ?`);
      params.push(value);
    }
  }
  const batch = (searchParams.get('batch') ?? '').trim();
  if (batch !== '') {
    const n = Number(batch);
    if (!Number.isInteger(n)) throw new ApiError(400, 'Batch filter must be a whole number.');
    where.push('import_batch_id = ?');
    params.push(n);
  }
  const rawLimit = Number(searchParams.get('limit') ?? 500);
  const limit = Number.isInteger(rawLimit) ? Math.min(2000, Math.max(1, rawLimit)) : 500;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM Audit_Log ${whereSql}`).get(...params).c);
  const rows = db.prepare(`
    SELECT id, timestamp, user_name, role, action_source, entity, entity_label, field_changed, old_value, new_value, import_batch_id
    FROM Audit_Log ${whereSql} ORDER BY id DESC LIMIT ?
  `).all(...params, limit);
  return {
    rows: rows.map((r) => ({
      id: Number(r.id),
      timestamp: r.timestamp,
      user_name: r.user_name,
      role: r.role,
      action_source: r.action_source,
      entity: r.entity,
      entity_label: r.entity_label,
      field_changed: r.field_changed,
      old_value: r.old_value ?? null,
      new_value: r.new_value ?? null,
      import_batch_id: r.import_batch_id === null || r.import_batch_id === undefined ? null : Number(r.import_batch_id),
    })),
    total,
    limit,
  };
}

/* ------------------------------------------------------------------ */
/* HTTP plumbing                                                       */
/* ------------------------------------------------------------------ */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function readJsonBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(new ApiError(413, 'Request body is too large.'));
        return;
      }
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ApiError(400, 'Request body is not valid JSON.'));
      }
    });
    req.on('error', (error) => reject(error));
  });
}

async function route(db, req, res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname.replace(/^\/api(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  const method = (req.method ?? 'GET').toUpperCase();

  if (pathname === '/health' && method === 'GET') {
    sendJson(res, 200, { ok: true });
    return;
  }

  const actor = resolveActor(req);

  if (pathname === '/bootstrap') {
    if (method !== 'GET') throw new ApiError(405, 'Method not allowed.');
    sendJson(res, 200, getBootstrap(db));
    return;
  }

  if (pathname === '/audit-log') {
    if (method !== 'GET') throw new ApiError(405, 'Method not allowed.');
    ensurePermission(actor, 'audit.view');
    sendJson(res, 200, listAuditLog(db, url.searchParams));
    return;
  }

  if (pathname === '/imports/preview' || pathname === '/imports/commit') {
    if (method !== 'POST') throw new ApiError(405, 'Method not allowed.');
    ensurePermission(actor, 'imports.manage');
    const body = await readJsonBody(req, IMPORT_BODY_LIMIT);
    if (pathname === '/imports/preview') {
      sendJson(res, 200, analyzeImport(db, body).preview);
      return;
    }
    sendJson(res, 201, commitImport(db, body, actor));
    return;
  }

  if (pathname === '/imports/revert-last') {
    if (method !== 'POST') throw new ApiError(405, 'Method not allowed.');
    ensurePermission(actor, 'imports.manage');
    sendJson(res, 200, revertLastImport(db, actor, await readJsonBody(req)));
    return;
  }

  if (pathname === '/imports') {
    if (method !== 'GET') throw new ApiError(405, 'Method not allowed.');
    ensurePermission(actor, 'imports.manage');
    sendJson(res, 200, listImports(db));
    return;
  }

  let match = pathname.match(/^\/imports\/(\d+)\/revert$/);
  if (match) {
    if (method !== 'POST') throw new ApiError(405, 'Method not allowed.');
    ensurePermission(actor, 'imports.manage');
    sendJson(res, 200, revertImport(db, Number(match[1]), actor, await readJsonBody(req)));
    return;
  }

  match = pathname.match(/^\/materials\/(\d+)\/receive$/);
  if (match) {
    if (method !== 'POST') throw new ApiError(405, 'Method not allowed.');
    ensurePermission(actor, 'stock.receive');
    sendJson(res, 200, receiveMaterial(db, Number(match[1]), await readJsonBody(req), actor));
    return;
  }

  match = pathname.match(/^\/materials(?:\/(\d+))?$/);
  if (match) {
    const id = match[1] === undefined ? null : Number(match[1]);
    if (id === null) {
      if (method === 'GET') return sendJson(res, 200, listMaterials(db));
      if (method === 'POST') {
        ensurePermission(actor, 'materials.manage');
        return sendJson(res, 201, createMaterial(db, await readJsonBody(req), actor));
      }
    } else {
      if (method === 'GET') return sendJson(res, 200, getMaterial(db, id));
      if (method === 'PUT') {
        ensurePermission(actor, 'materials.manage');
        return sendJson(res, 200, updateMaterial(db, id, await readJsonBody(req), actor));
      }
      if (method === 'DELETE') {
        ensurePermission(actor, 'materials.manage');
        deleteMaterial(db, id, actor);
        return sendJson(res, 200, { ok: true, id });
      }
    }
    throw new ApiError(405, 'Method not allowed.');
  }

  match = pathname.match(/^\/sub-recipes(?:\/(\d+))?$/);
  if (match) {
    const id = match[1] === undefined ? null : Number(match[1]);
    if (id === null) {
      if (method === 'GET') return sendJson(res, 200, listSubRecipes(db));
      if (method === 'POST') {
        ensurePermission(actor, 'recipes.manage');
        return sendJson(res, 201, createSubRecipe(db, await readJsonBody(req), actor));
      }
    } else {
      if (method === 'GET') return sendJson(res, 200, getSubRecipe(db, id));
      if (method === 'PUT') {
        ensurePermission(actor, 'recipes.manage');
        return sendJson(res, 200, updateSubRecipe(db, id, await readJsonBody(req), actor));
      }
      if (method === 'DELETE') {
        ensurePermission(actor, 'recipes.manage');
        deleteSubRecipe(db, id, actor);
        return sendJson(res, 200, { ok: true, id });
      }
    }
    throw new ApiError(405, 'Method not allowed.');
  }

  match = pathname.match(/^\/dishes(?:\/(\d+))?$/);
  if (match) {
    const id = match[1] === undefined ? null : Number(match[1]);
    if (id === null) {
      if (method === 'GET') return sendJson(res, 200, listDishes(db));
      if (method === 'POST') {
        ensurePermission(actor, 'recipes.manage');
        return sendJson(res, 201, createDish(db, await readJsonBody(req), actor));
      }
    } else {
      if (method === 'GET') return sendJson(res, 200, getDish(db, id));
      if (method === 'PUT') {
        ensurePermission(actor, 'recipes.manage');
        return sendJson(res, 200, updateDish(db, id, await readJsonBody(req), actor));
      }
      if (method === 'DELETE') {
        ensurePermission(actor, 'recipes.manage');
        deleteDish(db, id, actor);
        return sendJson(res, 200, { ok: true, id });
      }
    }
    throw new ApiError(405, 'Method not allowed.');
  }

  if (pathname === '/transactions') {
    if (method !== 'GET') throw new ApiError(405, 'Method not allowed.');
    const rawLimit = Number(url.searchParams.get('limit') ?? 300);
    const limit = Number.isInteger(rawLimit) ? Math.min(1000, Math.max(1, rawLimit)) : 300;
    sendJson(res, 200, listTransactions(db, limit));
    return;
  }

  match = pathname.match(/^\/events(?:\/(\d+))?(?:\/(confirm|issue|release|complete))?$/);
  if (match) {
    const id = match[1] === undefined ? null : Number(match[1]);
    const action = match[2] ?? null;
    if (id === null) {
      if (action !== null) throw new ApiError(404, 'Not found.');
      if (method === 'GET') return sendJson(res, 200, listEvents(db));
      if (method === 'POST') {
        ensurePermission(actor, 'events.draft');
        return sendJson(res, 201, createEvent(db, await readJsonBody(req), actor));
      }
    } else if (action === null) {
      if (method === 'GET') return sendJson(res, 200, getEvent(db, id));
      if (method === 'PUT') {
        ensurePermission(actor, 'events.draft');
        return sendJson(res, 200, updateEvent(db, id, await readJsonBody(req), actor));
      }
      if (method === 'DELETE') {
        ensurePermission(actor, 'events.draft');
        deleteEvent(db, id, actor);
        return sendJson(res, 200, { ok: true, id });
      }
    } else {
      if (method !== 'POST') throw new ApiError(405, 'Method not allowed.');
      if (action === 'confirm') {
        ensurePermission(actor, 'events.confirm');
        await readJsonBody(req);
        return sendJson(res, 200, confirmEvent(db, id, actor));
      }
      if (action === 'issue') {
        ensurePermission(actor, 'stock.issue');
        await readJsonBody(req);
        return sendJson(res, 200, issueEvent(db, id, actor));
      }
      if (action === 'release') {
        ensurePermission(actor, 'events.release');
        await readJsonBody(req);
        return sendJson(res, 200, releaseEvent(db, id, actor));
      }
      if (action === 'complete') {
        ensurePermission(actor, 'events.complete');
        await readJsonBody(req);
        return sendJson(res, 200, completeEvent(db, id, actor));
      }
    }
    throw new ApiError(405, 'Method not allowed.');
  }

  throw new ApiError(404, 'Not found.');
}

/**
 * Create a connect-style request handler for the KitchenMRP JSON API.
 * Mounted at /api by Vite (dev + preview), or at any prefix of your choice.
 */
export function createApiHandler({ dbPath = DEFAULT_DB_PATH, database } = {}) {
  const db = database ?? openDatabase(dbPath);

  return async function handleApi(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-KitchenMRP-Role');
    res.setHeader('Access-Control-Max-Age', '86400');
    if ((req.method ?? '').toUpperCase() === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    try {
      await route(db, req, res);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof ApiError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('UNIQUE constraint failed')) {
        sendJson(res, 409, { error: 'A record with this code already exists.' });
        return;
      }
      if (message.includes('FOREIGN KEY constraint failed')) {
        sendJson(res, 409, { error: 'This record is used by a recipe and cannot be removed.' });
        return;
      }
      if (message.includes('CHECK constraint failed')) {
        sendJson(res, 400, { error: 'A value is outside the allowed range.' });
        return;
      }
      console.error('[KitchenMRP API]', error);
      sendJson(res, 500, { error: 'Something went wrong on the server. Try again.' });
    }
  };
}
