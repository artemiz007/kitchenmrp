import { ROLE_STORAGE_KEY } from './api';
import type { RoleKey } from './types';

export { ROLE_STORAGE_KEY };

export type Permission =
  | 'materials.manage'
  | 'stock.receive'
  | 'recipes.manage'
  | 'events.draft'
  | 'events.confirm'
  | 'events.release'
  | 'stock.issue'
  | 'events.complete'
  | 'imports.manage'
  | 'audit.view';

export interface ActorProfile {
  key: RoleKey;
  /** Name written to the audit trail for this role. */
  name: string;
  /** Role label written to the audit trail and shown in the UI. */
  role: string;
  title: string;
  blurb: string;
  duties: string[];
  /** Tailwind accent classes for the role chip. */
  chipClass: string;
}

export const ACTORS: Record<RoleKey, ActorProfile> = {
  admin: {
    key: 'admin',
    name: 'Ayesha Rahman',
    role: 'Admin / Cost Controller',
    title: 'Admin / Cost Controller',
    blurb: 'Full control of master data, pricing, events, imports and the audit trail.',
    duties: [
      'Edit materials, prices, yields and stock counts',
      'Build recipes and dishes',
      'Confirm, release and complete events',
      'Run Excel imports and revert the last import',
      'View and export the audit log',
    ],
    chipClass: 'bg-saffron/20 text-saffron border-saffron/30',
  },
  chef: {
    key: 'chef',
    name: 'Chef Vikram Nair',
    role: 'Chef / Kitchen Manager',
    title: 'Chef / Kitchen Manager',
    blurb: 'Plan draft event menus, scale trays and export kitchen requisitions.',
    duties: [
      'View dishes, recipes and live costs',
      'Scale trays on the costing dashboard',
      'Create and edit draft event menus',
      'Export requisitions and costing sheets',
      'Cannot edit master prices, stock or run imports',
    ],
    chipClass: 'bg-leaf/20 text-[#276749] border-leaf/30',
  },
  store: {
    key: 'store',
    name: 'Imran Sheikh',
    role: 'Storekeeper',
    title: 'Storekeeper',
    blurb: 'Receive deliveries, issue stock to the kitchen and export pick lists.',
    duties: [
      'View recipes, dishes and events',
      'Scale trays on the costing dashboard',
      'Record stock deliveries',
      'Issue confirmed events to the kitchen and complete them',
      'Export requisition and supplier purchase sheets',
      'Cannot change recipe formulas or prices',
    ],
    chipClass: 'bg-sky-100 text-sky-800 border-sky-200',
  },
};

export const ROLE_ORDER: RoleKey[] = ['admin', 'chef', 'store'];

const ALL_PERMISSIONS: Permission[] = [
  'materials.manage',
  'stock.receive',
  'recipes.manage',
  'events.draft',
  'events.confirm',
  'events.release',
  'stock.issue',
  'events.complete',
  'imports.manage',
  'audit.view',
];

export const ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  admin: ALL_PERMISSIONS,
  chef: ['events.draft'],
  store: ['stock.receive', 'stock.issue', 'events.complete'],
};

export function isRoleKey(value: unknown): value is RoleKey {
  return value === 'admin' || value === 'chef' || value === 'store';
}

export function actorFor(key: RoleKey): ActorProfile {
  return ACTORS[key];
}

export function can(role: RoleKey | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function readStoredRole(): RoleKey | null {
  try {
    const value = window.localStorage.getItem(ROLE_STORAGE_KEY);
    return isRoleKey(value) ? value : null;
  } catch {
    return null;
  }
}

export function storeRole(role: RoleKey | null): void {
  try {
    if (role === null) window.localStorage.removeItem(ROLE_STORAGE_KEY);
    else window.localStorage.setItem(ROLE_STORAGE_KEY, role);
  } catch {
    /* storage is unavailable; the session keeps the role in memory */
  }
}

export const ROLE_LABELS: Record<RoleKey, string> = {
  admin: 'Admin / Cost Controller',
  chef: 'Chef / Kitchen Manager',
  store: 'Storekeeper',
};

export const AUDIT_SOURCES = ['UI', 'Stock Movement', 'Excel Import', 'Import Revert'] as const;
export const AUDIT_ENTITIES = [
  'Raw_Material',
  'Dish',
  'Sub_Recipe',
  'Event',
  'Import_Batch',
] as const;
