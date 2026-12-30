import type {
  AuditLogFilters,
  AuditLogResponse,
  BootstrapData,
  Dish,
  DishInput,
  EventInput,
  ImportBatch,
  ImportPayload,
  ImportPreview,
  InventoryTransaction,
  KitchenEvent,
  MaterialInput,
  RawMaterial,
  ReceiveInput,
  RevertImportOptions,
  SubRecipe,
  SubRecipeInput,
} from './types';

export const ROLE_STORAGE_KEY = 'kitchenmrp.role';

// Optional API origin for static hosting (for example GitHub Pages).
// Local dev and preview leave this empty and use same-origin /api.
const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/+$/, '');

function storedRoleHeader(): Record<string, string> {
  try {
    const role = window.localStorage.getItem(ROLE_STORAGE_KEY);
    return role ? { 'X-KitchenMRP-Role': role } : {};
  } catch {
    return {};
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...storedRoleHeader(),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new Error('Cannot reach the KitchenMRP server. Check that the app is running.');
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${response.status}).`;
    throw new Error(message);
  }
  return data as T;
}

/** Turn any thrown value into a message that is safe to show in the UI. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Try again.';
}

export const api = {
  bootstrap: () => request<BootstrapData>('/bootstrap'),

  createMaterial: (input: MaterialInput) =>
    request<RawMaterial>('/materials', { method: 'POST', body: JSON.stringify(input) }),
  updateMaterial: (id: number, input: MaterialInput) =>
    request<RawMaterial>(`/materials/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteMaterial: (id: number) => request<{ ok: true }>(`/materials/${id}`, { method: 'DELETE' }),

  createSubRecipe: (input: SubRecipeInput) =>
    request<SubRecipe>('/sub-recipes', { method: 'POST', body: JSON.stringify(input) }),
  updateSubRecipe: (id: number, input: SubRecipeInput) =>
    request<SubRecipe>(`/sub-recipes/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteSubRecipe: (id: number) => request<{ ok: true }>(`/sub-recipes/${id}`, { method: 'DELETE' }),

  createDish: (input: DishInput) => request<Dish>('/dishes', { method: 'POST', body: JSON.stringify(input) }),
  updateDish: (id: number, input: DishInput) =>
    request<Dish>(`/dishes/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteDish: (id: number) => request<{ ok: true }>(`/dishes/${id}`, { method: 'DELETE' }),

  receiveStock: (id: number, input: ReceiveInput) =>
    request<RawMaterial>(`/materials/${id}/receive`, { method: 'POST', body: JSON.stringify(input) }),

  transactions: (limit = 300) => request<InventoryTransaction[]>(`/transactions?limit=${limit}`),

  createEvent: (input: EventInput) =>
    request<KitchenEvent>('/events', { method: 'POST', body: JSON.stringify(input) }),
  updateEvent: (id: number, input: EventInput) =>
    request<KitchenEvent>(`/events/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deleteEvent: (id: number) => request<{ ok: true }>(`/events/${id}`, { method: 'DELETE' }),
  confirmEvent: (id: number) => request<KitchenEvent>(`/events/${id}/confirm`, { method: 'POST' }),
  releaseEvent: (id: number) => request<KitchenEvent>(`/events/${id}/release`, { method: 'POST' }),
  issueEvent: (id: number) => request<KitchenEvent>(`/events/${id}/issue`, { method: 'POST' }),
  completeEvent: (id: number) => request<KitchenEvent>(`/events/${id}/complete`, { method: 'POST' }),

  previewImport: (payload: ImportPayload) =>
    request<ImportPreview>('/imports/preview', { method: 'POST', body: JSON.stringify(payload) }),
  commitImport: (payload: ImportPayload) =>
    request<ImportBatch>('/imports/commit', { method: 'POST', body: JSON.stringify(payload) }),
  imports: () => request<ImportBatch[]>('/imports'),
  revertLastImport: (options: RevertImportOptions) =>
    request<ImportBatch>('/imports/revert-last', { method: 'POST', body: JSON.stringify(options) }),
  revertImport: (id: number, options: RevertImportOptions) =>
    request<ImportBatch>(`/imports/${id}/revert`, { method: 'POST', body: JSON.stringify(options) }),

  auditLog: (filters: AuditLogFilters = {}) => {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.source) params.set('source', filters.source);
    if (filters.entity) params.set('entity', filters.entity);
    if (filters.role) params.set('role', filters.role);
    if (filters.batch) params.set('batch', filters.batch);
    if (filters.limit) params.set('limit', String(filters.limit));
    const query = params.toString();
    return request<AuditLogResponse>(`/audit-log${query ? `?${query}` : ''}`);
  },
};
