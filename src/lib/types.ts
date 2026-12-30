export const CATEGORIES = ['Meat', 'Produce', 'Dry Goods', 'Dairy', 'Packaging'] as const;
export type Category = (typeof CATEGORIES)[number];

export const BASE_UOMS = ['kg', 'L', 'pcs'] as const;
export type BaseUom = (typeof BASE_UOMS)[number];

export const INPUT_UOMS = ['g', 'kg', 'ml', 'L', 'pcs'] as const;
export type InputUom = (typeof INPUT_UOMS)[number];

export const STORAGE_LOCATIONS = ['Chiller', 'Freezer', 'Dry Store'] as const;
export type StorageLocation = (typeof STORAGE_LOCATIONS)[number];

export const SUB_OUTPUT_UOMS = ['kg', 'L'] as const;
export type SubOutputUom = (typeof SUB_OUTPUT_UOMS)[number];

export const DISH_CATEGORY_SUGGESTIONS = [
  'Rice & Biryani',
  'Indian Curries',
  'Bakes & Pastas',
  'Grills & Kebabs',
  'Buffet Salads',
  'Desserts',
] as const;

/** Raw_Materials */
export interface RawMaterial {
  id: number;
  item_code: string;
  name: string;
  category: Category;
  base_uom: BaseUom;
  unit_price_aed: number;
  edible_yield_pct: number;
  purchase_pack_size: number;
  stock_on_hand: number;
  reserved_stock: number;
  min_stock_keep: number;
  storage_location: StorageLocation;
  nearest_expiry_date: string | null;
  is_active: boolean;
}

/** Raw_Materials without the database id (API create/update payload). */
export type MaterialInput = Omit<RawMaterial, 'id'>;

/** Sub_Recipe_Items joined into a sub-recipe. */
export interface SubRecipeItem {
  id?: number;
  raw_material_id: number;
  net_qty: number;
  input_uom: InputUom;
}

/** Sub_Recipes */
export interface SubRecipe {
  id: number;
  code: string;
  name: string;
  output_qty: number;
  output_uom: SubOutputUom;
  notes: string | null;
  items: SubRecipeItem[];
}

export interface SubRecipeInput {
  code: string;
  name: string;
  output_qty: number;
  output_uom: SubOutputUom;
  notes: string | null;
  items: SubRecipeItem[];
}

/** Recipe_Items joined into a dish. */
export interface RecipeItem {
  id?: number;
  raw_material_id: number | null;
  sub_recipe_id: number | null;
  net_qty_per_tray: number;
  input_uom: InputUom;
}

/** Dishes */
export interface Dish {
  id: number;
  code: string;
  name: string;
  category: string;
  target_food_cost_pct: number;
  selling_price_per_tray_aed: number;
  items: RecipeItem[];
}

export interface DishInput {
  code: string;
  name: string;
  category: string;
  target_food_cost_pct: number;
  selling_price_per_tray_aed: number;
  items: RecipeItem[];
}

export const EVENT_STATUSES = ['Draft', 'Confirmed', 'Issued_to_Kitchen', 'Completed'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const TRANSACTION_TYPES = ['Receive', 'Reserve', 'Release_Reserve', 'Kitchen_Issue', 'Adjustment'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** Events */
export interface EventDishLine {
  id?: number;
  dish_id: number;
  tray_count: number;
}

export interface KitchenEvent {
  id: number;
  event_name: string;
  client_name: string;
  event_date: string;
  status: EventStatus;
  locked_total_cost_aed: number | null;
  locked_snapshot_json: string | null;
  created_at: string;
  dishes: EventDishLine[];
}

export interface EventInput {
  event_name: string;
  client_name: string;
  event_date: string;
  dishes: { dish_id: number; tray_count: number }[];
}

/** Inventory_Transactions joined with material and event names. */
export interface InventoryTransaction {
  id: number;
  raw_material_id: number;
  item_code: string;
  material_name: string;
  base_uom: BaseUom;
  event_id: number | null;
  event_name: string | null;
  transaction_type: TransactionType;
  qty_delta: number;
  notes: string | null;
  created_at: string;
}

/** Locked cost snapshot saved in Events.locked_snapshot_json on confirm. */
export interface SnapshotMaterial {
  raw_material_id: number;
  item_code: string;
  name: string;
  category: Category;
  base_uom: BaseUom;
  storage_location: StorageLocation;
  purchase_pack_size: number;
  unit_price_aed: number;
  gross_qty: number;
  cost_aed: number;
  used_in: string[];
}

export interface SnapshotDishMaterial {
  raw_material_id: number;
  item_code: string;
  name: string;
  base_uom: BaseUom;
  unit_price_aed: number;
  gross_qty: number;
  cost_aed: number;
}

export interface SnapshotDish {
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
  materials: SnapshotDishMaterial[];
}

export interface EventSnapshot {
  version: number;
  locked_at: string;
  event_id: number;
  event_name: string;
  client_name: string;
  event_date: string;
  dishes: SnapshotDish[];
  materials: SnapshotMaterial[];
  totals: {
    total_trays: number;
    cost_aed: number;
    selling_aed: number;
    margin_aed: number;
    food_cost_pct: number | null;
  };
}

export interface ReceiveInput {
  qty: number;
  expiry_date: string | null;
  notes: string | null;
}

export interface BootstrapData {
  materials: RawMaterial[];
  subRecipes: SubRecipe[];
  dishes: Dish[];
  events: KitchenEvent[];
  transactions: InventoryTransaction[];
}

/* ------------------------------------------------------------------ */
/* Phase 3: roles, imports and audit trail                             */
/* ------------------------------------------------------------------ */

export type RoleKey = 'admin' | 'chef' | 'store';

export type ImportType = 'materials' | 'recipes';

export interface ImportChange {
  field: string;
  label: string;
  old: string | null;
  new: string | null;
  alert: boolean;
}

export interface ImportIssue {
  row: number;
  field: string;
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

export type ImportRowAction = 'Insert' | 'Update' | 'Invalid';

export interface ImportPreviewRow {
  key: string;
  row_numbers: number[];
  action: ImportRowAction;
  code: string;
  name: string;
  changes: ImportChange[];
  issues: ImportIssue[];
}

export interface ImportPreviewSummary {
  total_rows: number;
  valid_rows: number;
  updates: number;
  inserts: number;
  errors: number;
  warnings: number;
  price_alerts: number;
}

export interface ImportPreview {
  import_type: ImportType;
  file_name: string;
  header_row: number;
  mode: 'Upsert';
  expected_columns: string[];
  missing_columns: string[];
  columns: string[];
  summary: ImportPreviewSummary;
  can_commit: boolean;
  rows: ImportPreviewRow[];
}

export interface ImportPayload {
  import_type: ImportType;
  file_name: string;
  header_row: number;
  rows: unknown[][];
  mode?: 'Upsert';
}

export interface ImportAppliedStats {
  inserted: number;
  updated: number;
  stock_adjustments: number;
}

export interface ImportRevertStats {
  reverted_at: string;
  reverted_by?: string;
  reverted_by_role?: string;
  reason?: string;
  forced?: boolean;
  variance_confirmed?: boolean;
  restored_materials: number;
  restored_dishes: number;
  deleted_materials: number;
  deactivated_materials?: number;
  deleted_dishes: number;
  removed_transactions: number;
  compensating_adjustments?: number;
}

export interface RevertImportOptions {
  reason: string;
  force?: boolean;
  confirm_variance?: boolean;
}

export interface ImportBatchSummary extends ImportPreviewSummary {
  applied?: ImportAppliedStats;
  revert?: ImportRevertStats;
}

export interface ImportBatch {
  id: number;
  import_type: ImportType;
  file_name: string;
  header_row: number;
  mode: string;
  status: 'Applied' | 'Reverted';
  summary: ImportBatchSummary;
  user_name: string;
  role: string;
  created_at: string;
  reverted_at: string | null;
}

export interface AuditLogRow {
  id: number;
  timestamp: string;
  user_name: string;
  role: string;
  action_source: string;
  entity: string;
  entity_label: string;
  field_changed: string;
  old_value: string | null;
  new_value: string | null;
  import_batch_id: number | null;
}

export interface AuditLogResponse {
  rows: AuditLogRow[];
  total: number;
  limit: number;
}

export interface AuditLogFilters {
  q?: string;
  source?: string;
  entity?: string;
  role?: string;
  batch?: string;
  limit?: number;
}
