import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDatabase } from './seed.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_DB_PATH = path.resolve(__dirname, '..', 'data', 'kitchenmrp.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS Raw_Materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Meat', 'Produce', 'Dry Goods', 'Dairy', 'Packaging')),
  base_uom TEXT NOT NULL CHECK (base_uom IN ('kg', 'L', 'pcs')),
  unit_price_aed REAL NOT NULL CHECK (unit_price_aed >= 0),
  edible_yield_pct REAL NOT NULL DEFAULT 100 CHECK (edible_yield_pct > 1 AND edible_yield_pct <= 100),
  purchase_pack_size REAL NOT NULL CHECK (purchase_pack_size > 0),
  stock_on_hand REAL NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
  reserved_stock REAL NOT NULL DEFAULT 0 CHECK (reserved_stock >= 0),
  min_stock_keep REAL NOT NULL DEFAULT 0 CHECK (min_stock_keep >= 0),
  storage_location TEXT NOT NULL CHECK (storage_location IN ('Chiller', 'Freezer', 'Dry Store')),
  nearest_expiry_date TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS Sub_Recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  output_qty REAL NOT NULL CHECK (output_qty > 0),
  output_uom TEXT NOT NULL CHECK (output_uom IN ('kg', 'L')),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS Sub_Recipe_Items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sub_recipe_id INTEGER NOT NULL REFERENCES Sub_Recipes(id) ON DELETE CASCADE,
  raw_material_id INTEGER NOT NULL REFERENCES Raw_Materials(id) ON DELETE RESTRICT,
  net_qty REAL NOT NULL CHECK (net_qty > 0),
  input_uom TEXT NOT NULL CHECK (input_uom IN ('g', 'kg', 'ml', 'L', 'pcs'))
);

CREATE TABLE IF NOT EXISTS Dishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  target_food_cost_pct REAL NOT NULL CHECK (target_food_cost_pct > 0 AND target_food_cost_pct <= 100),
  selling_price_per_tray_aed REAL NOT NULL CHECK (selling_price_per_tray_aed > 0)
);

CREATE TABLE IF NOT EXISTS Recipe_Items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dish_id INTEGER NOT NULL REFERENCES Dishes(id) ON DELETE CASCADE,
  raw_material_id INTEGER REFERENCES Raw_Materials(id) ON DELETE RESTRICT,
  sub_recipe_id INTEGER REFERENCES Sub_Recipes(id) ON DELETE RESTRICT,
  net_qty_per_tray REAL NOT NULL CHECK (net_qty_per_tray > 0),
  input_uom TEXT NOT NULL CHECK (input_uom IN ('g', 'kg', 'ml', 'L', 'pcs')),
  CHECK ((raw_material_id IS NOT NULL) <> (sub_recipe_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS Events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_name TEXT NOT NULL,
  client_name TEXT NOT NULL,
  event_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Confirmed', 'Issued_to_Kitchen', 'Completed')),
  locked_total_cost_aed REAL,
  locked_snapshot_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS Event_Dishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES Events(id) ON DELETE CASCADE,
  dish_id INTEGER NOT NULL REFERENCES Dishes(id) ON DELETE RESTRICT,
  tray_count INTEGER NOT NULL CHECK (tray_count > 0),
  UNIQUE (event_id, dish_id)
);

CREATE TABLE IF NOT EXISTS Inventory_Transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_material_id INTEGER NOT NULL REFERENCES Raw_Materials(id) ON DELETE RESTRICT,
  event_id INTEGER REFERENCES Events(id) ON DELETE SET NULL,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('Receive', 'Reserve', 'Release_Reserve', 'Kitchen_Issue', 'Adjustment')),
  qty_delta REAL NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS Import_Batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  import_type TEXT NOT NULL CHECK (import_type IN ('materials', 'recipes')),
  file_name TEXT NOT NULL,
  header_row INTEGER NOT NULL,
  mode TEXT NOT NULL DEFAULT 'Upsert',
  status TEXT NOT NULL DEFAULT 'Applied' CHECK (status IN ('Applied', 'Reverted')),
  summary_json TEXT NOT NULL,
  previous_state_json TEXT NOT NULL,
  row_snapshots_json TEXT,
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reverted_at TEXT
);

CREATE TABLE IF NOT EXISTS Audit_Log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL DEFAULT (datetime('now')),
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  action_source TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_label TEXT NOT NULL,
  field_changed TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  import_batch_id INTEGER REFERENCES Import_Batches(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sub_recipe_items_sub ON Sub_Recipe_Items(sub_recipe_id);
CREATE INDEX IF NOT EXISTS idx_sub_recipe_items_material ON Sub_Recipe_Items(raw_material_id);
CREATE INDEX IF NOT EXISTS idx_recipe_items_dish ON Recipe_Items(dish_id);
CREATE INDEX IF NOT EXISTS idx_recipe_items_material ON Recipe_Items(raw_material_id);
CREATE INDEX IF NOT EXISTS idx_recipe_items_sub ON Recipe_Items(sub_recipe_id);
CREATE INDEX IF NOT EXISTS idx_event_dishes_event ON Event_Dishes(event_id);
CREATE INDEX IF NOT EXISTS idx_event_dishes_dish ON Event_Dishes(dish_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_material ON Inventory_Transactions(raw_material_id);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_event ON Inventory_Transactions(event_id);
CREATE INDEX IF NOT EXISTS idx_import_batches_status ON Import_Batches(status);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON Audit_Log(entity);
CREATE INDEX IF NOT EXISTS idx_audit_log_source ON Audit_Log(action_source);
CREATE INDEX IF NOT EXISTS idx_audit_log_batch ON Audit_Log(import_batch_id);
`;

/**
 * Open (or create) the SQLite database, enable strict foreign keys,
 * apply the schema and seed demo data when the database is empty.
 */
export function openDatabase(dbPath = DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const batchColumns = db.prepare('PRAGMA table_info(Import_Batches)').all().map((c) => c.name);
  if (!batchColumns.includes('row_snapshots_json')) {
    db.exec('ALTER TABLE Import_Batches ADD COLUMN row_snapshots_json TEXT');
  }

  const row = db.prepare('SELECT COUNT(*) AS count FROM Raw_Materials').get();
  if (Number(row.count) === 0) {
    seedDatabase(db);
  }
  return db;
}
