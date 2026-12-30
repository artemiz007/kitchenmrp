import type { Permission } from './roles';
import type { RoleKey } from './types';

export type HelpView = 'costing' | 'events' | 'materials' | 'recipes' | 'imports' | 'audit';

/* ------------------------------------------------------------------ */
/* Role-based quick tutorials                                          */
/* ------------------------------------------------------------------ */

export interface TutorialSection {
  title: string;
  steps: string[];
}

export interface RoleTutorial {
  role: RoleKey;
  intro: string;
  sections: TutorialSection[];
}

export const ROLE_TUTORIALS: RoleTutorial[] = [
  {
    role: 'admin',
    intro: 'You hold every permission: master data, prices, recipes, event confirmation, imports and the audit trail.',
    sections: [
      {
        title: 'Scale trays and read the reorder list',
        steps: [
          'Open Dish Costing and pick a dish from the dish picker.',
          'Type the number of serving trays (for example 1.5) in "Number of serving trays", or use the − / + buttons and Quick set chips.',
          'Read Cost Per Tray and Food Cost % vs. Target at the top. A red "Over target" badge means the cost is above the dish target.',
          'Scroll the breakdown table: Gross Required Qty is the unrounded kitchen need, Net Shortage is what free stock cannot cover, and Rounded Order Qty is the supplier order in whole packs (base units, with the pack count shown below).',
        ],
      },
      {
        title: 'Confirm an event and reserve stock',
        steps: [
          'Open Event Planner and select a Draft event, or create one with dishes and tray counts.',
          'Press "Confirm & Reserve Stock". The server re-checks free available stock at that moment. If another event already holds the stock, confirmation stops with a 409 message listing the short items.',
          'If blocked, receive stock in Stock & Materials or release another confirmed event, then confirm again.',
          'Confirmation locks the cost snapshot and adds the quantities to Reserved Stock. Use "Release reservation" only if the event returns to Draft.',
        ],
      },
      {
        title: 'Receive stock',
        steps: [
          'Open Stock & Materials and find the raw material.',
          'Press "Record Delivery", enter the received quantity in the item base unit (kg, L or pcs) and the expiry date.',
          'Save. Stock On Hand rises, a Receive transaction is logged and the audit trail records old and new values.',
        ],
      },
      {
        title: 'Import an Excel or CSV file',
        steps: [
          'Open Bulk Import and choose Raw Materials or Recipes.',
          'Pick the file and set the header row that holds the ERP column names. Preview shows every row with its diff, errors and warnings.',
          'Fix all errors first; warnings (for example price jumps) do not block the commit.',
          'Press "Import Excel" / Commit import. The batch stores before/after row snapshots, so it can be reverted later.',
        ],
      },
      {
        title: 'Revert a bad import safely',
        steps: [
          'Open Bulk Import and find the batch, then press "Revert Last Import" (or Revert on the batch).',
          'Type REVERT and write a short reason note. The reason is saved in the audit trail.',
          'A clean batch restores the old values. If later stock movements depend on the import, the revert is blocked until you tick "Force revert" as Admin.',
          'If reversing the import would push stock below zero, tick "Force revert" and the variance confirmation. Stock is clamped to 0 with an audited Adjustment transaction.',
        ],
      },
    ],
  },
  {
    role: 'chef',
    intro: 'You plan menus and scale recipes. Prices, stock counts, imports and confirmation stay with Admin and the Storekeeper.',
    sections: [
      {
        title: 'Scale trays for a service',
        steps: [
          'Open Dish Costing and pick the dish.',
          'Enter the serving tray count (decimals such as 1.5 are allowed; zero and negative numbers are rejected).',
          'Read Cost Per Tray, Total Batch Cost and the per-ingredient breakdown.',
          'Use Export to share the costing sheet with the kitchen team.',
        ],
      },
      {
        title: 'Adjust a dish or event draft',
        steps: [
          'Open Recipes to view ingredient lines, edible yields and sub-recipes. Only an Admin can save recipe changes.',
          'Open Event Planner and create a Draft event with dishes and tray counts.',
          'Edit or delete Draft events at any time. A confirmed event cannot be edited; ask an Admin to release it first.',
        ],
      },
      {
        title: 'Understand confirmation and issue',
        steps: [
          'An Admin confirms the event and reserves stock. The server checks free available stock again at that moment.',
          'After confirmation, the Storekeeper issues the event to the kitchen. Kitchen_Issue is rejected if the need exceeds Stock On Hand.',
          'Watch the event status: Draft → Confirmed → Issued to Kitchen → Completed.',
        ],
      },
    ],
  },
  {
    role: 'store',
    intro: 'You receive deliveries, issue stock to the kitchen and complete events. Master prices and imports are Admin-only.',
    sections: [
      {
        title: 'Receive a delivery',
        steps: [
          'Open Stock & Materials and find the item (use search or the storage zone filter).',
          'Press "Record Delivery" and enter the quantity in the item base unit. Grams and millilitres are not accepted here — convert to kg or L first (1000 g = 1 kg).',
          'Add the expiry date. The earliest expiry date is kept on the item so FEFO warnings stay correct.',
          'Save. Stock On Hand rises and the movement is written to the audit trail.',
        ],
      },
      {
        title: 'Confirm and issue stock',
        steps: [
          'Open Event Planner and select the confirmed event.',
          'Press "Confirm & Reserve Stock" when the event is still Draft and you have the stock permission; otherwise ask an Admin.',
          'Press "Confirm Kitchen Issue" to deduct Stock On Hand and release the event reservation. The issue stops if stock on hand or free stock is too low.',
          'After the kitchen collects the food, mark the event Completed.',
        ],
      },
      {
        title: 'Why prices and imports are locked',
        steps: [
          'Unit prices, yields, pack sizes, recipes and Excel imports are Admin / Cost Controller actions.',
          'If you try an Admin-only action, the server rejects it with 403 and the message names your role.',
          'Ask an Admin to change a price or revert an import.',
        ],
      },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Formula & glossary reference                                        */
/* ------------------------------------------------------------------ */

export interface FormulaEntry {
  id: string;
  term: string;
  short: string;
  explanation: string;
  formula: string;
  example: string;
}

export const FORMULAS: FormulaEntry[] = [
  {
    id: 'edible-yield',
    term: 'Edible Yield %',
    short: 'How much of the purchased weight survives trimming and cooking.',
    explanation:
      'A whole chicken loses bones and trim; only the edible part costs you money per usable kg. The system divides the trimmed (net) quantity by the yield to find the gross quantity you must buy or pull from stock. Yield must be greater than 1% and at most 100%.',
    formula: 'Gross Required Qty = Net Qty ÷ (Edible Yield % ÷ 100)',
    example:
      'A dish needs 2.0 kg of edible chicken and the yield is 80%. Gross Required Qty = 2.0 ÷ 0.80 = 2.5 kg. You buy 2.5 kg to plate 2.0 kg.',
  },
  {
    id: 'free-available',
    term: 'Free Available Stock',
    short: 'Stock you can actually promise to a new event.',
    explanation:
      'Free Available Stock is the physical stock left after stock already reserved for confirmed events. It is recalculated live and re-checked by the server when an event is confirmed, so two planners cannot reserve the same chiller stock.',
    formula: 'Free Available Stock = Stock On Hand − Reserved Stock (never below 0)',
    example:
      'Stock On Hand = 12 kg, Reserved Stock = 5 kg for an earlier wedding. Free Available Stock = 7 kg. A new event that needs 9 kg is blocked with a shortage of 2 kg.',
  },
  {
    id: 'par',
    term: 'Par / Min Stock to Keep',
    short: 'The safety stock that must remain after this order is cooked.',
    explanation:
      'Min Stock to Keep is the buffer the kitchen wants left on the shelf. The order calculation adds it to the gross requirement before subtracting free stock, so buying covers both the event and the par level.',
    formula: 'Net Shortage = Gross Required Qty + Min Stock to Keep − Free Available Stock',
    example:
      'Gross Required = 6 kg, Min Stock to Keep = 2 kg, Free Available Stock = 5 kg. Net Shortage = 6 + 2 − 5 = 3 kg. If the result is zero or negative, no order is needed.',
  },
  {
    id: 'packs',
    term: 'Rounded Order Packs',
    short: 'The supplier order rounded up to whole packs.',
    explanation:
      'Suppliers sell in packs (for example 5 kg bags), not loose kilos. The shortage is divided by purchase pack size and rounded up to the next whole pack. Pack size must be greater than 0; if an import leaves it blank it defaults to 1.',
    formula: 'Order Packs = ROUNDUP(Net Shortage ÷ Purchase Pack Size)',
    example:
      'Net Shortage = 3 kg, Purchase Pack Size = 5 kg. 3 ÷ 5 = 0.6, rounded up = 1 pack (5 kg). Estimated cost = 1 pack × pack price (5 kg × unit price).',
  },
  {
    id: 'locked-cost',
    term: 'Locked Cost Snapshot',
    short: 'The cost frozen when an event is confirmed.',
    explanation:
      'Confirming an event saves a locked snapshot of each dish cost, selling price and the quantities. Later price edits in Stock & Materials do not change that event. Stock, reservations and expiry dates stay live so the Storekeeper still sees current stock.',
    formula: 'Locked Total Cost = Σ (trays × cost per tray at confirmation time)',
    example:
      'You confirm 20 trays at AED 18.50 per tray. Later the chicken price rises and the live cost becomes AED 19.10 per tray. The confirmed event still shows the locked AED 370.00 (20 × 18.50) for cost and gross profit.',
  },
];

/* ------------------------------------------------------------------ */
/* Searchable FAQ & troubleshooting                                    */
/* ------------------------------------------------------------------ */

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
  tags: string[];
}

export const FAQS: FaqEntry[] = [
  {
    id: 'wrong-header-row',
    question: 'The import says the header row is missing required columns. What is wrong?',
    answer:
      'ERP exports often put a title and logo rows above the real column headings. Set "Header row" to the row number that contains the exact column names (for example Item_Code, Name, Category, Base_UOM). Preview shows the detected columns and lists any missing ones. Nothing is imported until the header matches.',
    tags: ['import', 'excel', 'header', 'erp', 'columns', 'missing'],
  },
  {
    id: 'gram-vs-kg',
    question: 'Why does the import or delivery entry reject grams or millilitres?',
    answer:
      'Stock totals are stored in each item base UOM: kg, L or pcs. Deliveries and ERP imports must use the base UOM value. Convert first: 1000 g = 1 kg and 1000 ml = 1 L. Recipe and sub-recipe lines accept g, kg, ml, L and pcs and convert automatically.',
    tags: ['grams', 'kg', 'ml', 'uom', 'units', 'delivery', 'import'],
  },
  {
    id: 'expired-batch',
    question: 'What do the red and amber expiry warnings mean?',
    answer:
      'Red "Expired" means the nearest expiry date is before today. Amber means the batch expires in 7 days or less, so the picking list tells you to use it first (FEFO). When you record a delivery, the earliest expiry date is kept on the item.',
    tags: ['expiry', 'expired', 'fefo', 'batch', 'warning'],
  },
  {
    id: 'non-admin-price',
    question: 'Why can a non-admin not edit prices, yields or pack sizes?',
    answer:
      'Prices, yields, pack sizes, recipes and imports are restricted to Admin / Cost Controller. Chef and Storekeeper roles see the data read-only. The rule is enforced on the server: an unauthorised request returns 403 with your role name, not just a hidden button.',
    tags: ['price', 'role', 'permission', '403', 'admin', 'rbac'],
  },
  {
    id: 'reservation-blocked',
    question: 'Confirm & Reserve Stock is blocked with "Free available stock is too low".',
    answer:
      'The server re-checks free stock at confirmation time. Another confirmed event may hold the same stock, or a delivery has not been recorded yet. Receive stock in Stock & Materials or release the other reservation, then confirm again. The message lists each short item and the missing quantity.',
    tags: ['confirm', 'reserve', 'stock', 'shortage', 'event', 'double-booking'],
  },
  {
    id: 'issue-exceeds',
    question: 'Kitchen issue is blocked because it exceeds stock on hand.',
    answer:
      'A confirmed event reserved stock, but later stock was removed or issued elsewhere. The issue cannot deduct more than Stock On Hand. Receive the missing stock or resolve the other event, then issue again. Negative stock is never allowed.',
    tags: ['issue', 'kitchen', 'stock on hand', 'event'],
  },
  {
    id: 'revert-blocked',
    question: 'Why can I not revert an import batch?',
    answer:
      'Rollback is blocked when an item added by that import is now used in a recipe, is reserved on an event, or the batch is already reverted. If later stock movements depend on imported items, an Admin can force the revert; it posts an audited compensating adjustment instead of deleting history. If that would make stock negative, tick "Force revert" and the variance confirmation; stock is clamped to 0 with an audit entry.',
    tags: ['revert', 'rollback', 'import', 'variance', 'force'],
  },
  {
    id: 'subrecipe-cycle',
    question: 'Can a sub-recipe include another sub-recipe or itself?',
    answer:
      'No. Sub-recipe lines can only use raw materials. The server rejects any attempt to save a sub-recipe that references itself or another sub-recipe, so circular cost loops cannot exist.',
    tags: ['sub-recipe', 'circular', 'recursion', 'recipe'],
  },
  {
    id: 'yield-pack-limits',
    question: 'What values are accepted for yield and pack size?',
    answer:
      'Edible Yield % must be greater than 1 and up to 100. Purchase Pack Size must be greater than 0; if an import omits it for a new item it defaults to 1. Tray counts must be positive, and event trays must be whole numbers.',
    tags: ['yield', 'pack', 'validation', 'zero', 'negative'],
  },
  {
    id: 'hover-hints',
    question: 'How do I turn the hover hints off?',
    answer:
      'Use the "Hover Hints: On / Off" toggle in the page header. The choice is saved in this browser. The Help tab and the tour stay available when hints are off.',
    tags: ['tooltip', 'hover', 'hints', 'toggle', 'help'],
  },
];

/* ------------------------------------------------------------------ */
/* Feature index and guided tour                                       */
/* ------------------------------------------------------------------ */

export interface FeatureLink {
  id: string;
  label: string;
  description: string;
  view: HelpView;
  target: string;
  permission?: Permission;
}

export const FEATURE_INDEX: FeatureLink[] = [
  {
    id: 'trays',
    label: 'Tray count input',
    description: 'Scale any dish by serving trays; decimals allowed.',
    view: 'costing',
    target: 'tray-count',
  },
  {
    id: 'cost-per-tray',
    label: 'Cost Per Tray & Food Cost %',
    description: 'Live cost per tray, gross profit and the target alert badge.',
    view: 'costing',
    target: 'cost-per-tray',
  },
  {
    id: 'cost-table',
    label: 'Cost & procurement breakdown',
    description: 'Yield, gross need, free stock, par, shortage and rounded packs.',
    view: 'costing',
    target: 'cost-table',
  },
  {
    id: 'recipes',
    label: 'Recipe & sub-recipe builder',
    description: 'Edit dish lines, yields and costing as Admin.',
    view: 'recipes',
    target: 'recipe-builder',
  },
  {
    id: 'confirm-reserve',
    label: 'Confirm & Reserve Stock',
    description: 'Lock the cost snapshot and reserve stock for an event.',
    view: 'events',
    target: 'confirm-reserve',
    permission: 'events.confirm',
  },
  {
    id: 'issue',
    label: 'Confirm Kitchen Issue',
    description: 'Deduct stock on hand and release the reservation.',
    view: 'events',
    target: 'confirm-issue',
    permission: 'stock.issue',
  },
  {
    id: 'delivery',
    label: 'Record Delivery',
    description: 'Receive stock and set the nearest expiry date.',
    view: 'materials',
    target: 'record-delivery',
    permission: 'stock.receive',
  },
  {
    id: 'import',
    label: 'Import Excel',
    description: 'Preview, validate and commit an ERP spreadsheet.',
    view: 'imports',
    target: 'import-excel',
    permission: 'imports.manage',
  },
  {
    id: 'revert',
    label: 'Revert Last Import',
    description: 'Roll back a batch with a typed confirmation and reason note.',
    view: 'imports',
    target: 'revert-last',
    permission: 'imports.manage',
  },
  {
    id: 'audit',
    label: 'Audit Log',
    description: 'Trace every change with user, role and old / new values.',
    view: 'audit',
    target: 'audit-table',
    permission: 'audit.view',
  },
];

export interface TourStep {
  view: HelpView;
  target: string;
  title: string;
  body: string;
  /** Role that starts this step's view. Steps the current role cannot open are skipped. */
  permission?: Permission;
}

export const TOUR_STEPS: TourStep[] = [
  {
    view: 'costing',
    target: 'tray-count',
    title: 'Scale by trays',
    body: 'Type the number of serving trays here. Every cost, yield and stock figure updates as you type. Zero or negative counts are rejected.',
  },
  {
    view: 'costing',
    target: 'cost-per-tray',
    title: 'Cost Per Tray & Food Cost %',
    body: 'See the live cost per tray and the Food Cost % alert badge. Red means the dish is over its target food cost.',
  },
  {
    view: 'costing',
    target: 'cost-table',
    title: 'The procurement breakdown',
    body: 'Each line shows Yield %, Gross Required Qty, Free Available Stock, Min Stock to Keep, Net Shortage and Rounded Order Qty. Hover any column heading for its note.',
  },
  {
    view: 'recipes',
    target: 'recipe-builder',
    title: 'Recipes and sub-recipes',
    body: 'Pick a dish or sub-recipe to view its lines and live cost. Only Admins can save changes; sub-recipes use raw materials only.',
  },
  {
    view: 'events',
    target: 'confirm-reserve',
    title: 'Confirm & Reserve Stock',
    body: 'Confirming locks the cost snapshot and reserves stock. The server re-checks free available stock at that moment, so two events cannot double-book the same stock.',
    permission: 'events.confirm',
  },
  {
    view: 'events',
    target: 'confirm-issue',
    title: 'Confirm Kitchen Issue',
    body: 'Issuing deducts Stock On Hand and releases the reservation. It stops if the kitchen need exceeds Stock On Hand. Select a Confirmed event to see this button; the events list is highlighted until then.',
    permission: 'stock.issue',
  },
  {
    view: 'materials',
    target: 'record-delivery',
    title: 'Record Delivery',
    body: 'Receive stock in the item base unit (kg, L or pcs) and record the expiry date. Each delivery is written to the audit trail.',
    permission: 'stock.receive',
  },
  {
    view: 'imports',
    target: 'import-excel',
    title: 'Import Excel',
    body: 'Preview validates every row before anything is saved. Commit stores before/after snapshots for safe rollback.',
    permission: 'imports.manage',
  },
  {
    view: 'imports',
    target: 'revert-last',
    title: 'Revert Last Import',
    body: 'Reverting needs a typed confirmation and a reason note. Later stock movements block a clean revert unless an Admin forces an audited adjustment.',
    permission: 'imports.manage',
  },
  {
    view: 'audit',
    target: 'audit-table',
    title: 'Audit Log',
    body: 'Every edit, stock movement, import and revert is recorded with the user, role and old / new values.',
    permission: 'audit.view',
  },
];

export const ROLE_HELP_LABEL: Record<RoleKey, string> = {
  admin: 'Admin / Cost Controller',
  chef: 'Chef / Kitchen Manager',
  store: 'Storekeeper',
};
