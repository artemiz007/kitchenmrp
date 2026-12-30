const ZOOM_KEY = 'kitchenmrp.pageZoom';

/** Page zoom levels offered to users who need larger text. */
export const ZOOM_LEVELS = [1, 1.1, 1.25, 1.4, 1.5] as const;

export function readZoom(): number {
  try {
    const stored = Number(window.localStorage.getItem(ZOOM_KEY));
    if (ZOOM_LEVELS.includes(stored as (typeof ZOOM_LEVELS)[number])) return stored;
  } catch {
    /* storage unavailable — fall back to 100% */
  }
  return 1;
}

export function storeZoom(scale: number): void {
  try {
    window.localStorage.setItem(ZOOM_KEY, String(scale));
  } catch {
    /* storage unavailable — zoom still works for this session */
  }
}

export function applyZoom(scale: number): void {
  const root = document.documentElement;
  root.style.setProperty('zoom', String(scale));
  /* Layout helpers divide viewport units by this so full-screen panels still fit. */
  root.style.setProperty('--pz', String(scale));
}
