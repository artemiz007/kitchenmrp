import { ZoomIn, ZoomOut } from 'lucide-react';
import { ZOOM_LEVELS } from '../lib/zoom';

interface ZoomControlProps {
  scale: number;
  onChange: (next: number) => void;
  /** Extra classes for the wrapper, e.g. to fill a menu row. */
  className?: string;
}

export default function ZoomControl({ scale, onChange, className = '' }: ZoomControlProps) {
  const index = Math.max(0, ZOOM_LEVELS.indexOf(scale as (typeof ZOOM_LEVELS)[number]));
  const percent = Math.round(scale * 100);
  const canZoomOut = index > 0;
  const canZoomIn = index < ZOOM_LEVELS.length - 1;

  return (
    <div
      role="group"
      aria-label="Page zoom"
      className={`inline-flex items-center gap-1 rounded-md border border-line bg-white px-1 py-0.5 ${className}`}
    >
      <button
        type="button"
        onClick={() => canZoomOut && onChange(ZOOM_LEVELS[index - 1])}
        disabled={!canZoomOut}
        aria-label="Zoom out"
        title="Zoom out"
        className="btn btn-ghost btn-icon h-7 w-7 px-0"
      >
        <ZoomOut className="h-4 w-4" aria-hidden="true" />
      </button>
      <span
        className="min-w-[42px] text-center font-mono text-[11px] font-semibold text-ink-soft tabular-nums"
        aria-live="polite"
        title="Page zoom level"
      >
        {percent}%
      </span>
      <button
        type="button"
        onClick={() => canZoomIn && onChange(ZOOM_LEVELS[index + 1])}
        disabled={!canZoomIn}
        aria-label="Zoom in"
        title="Zoom in"
        className="btn btn-ghost btn-icon h-7 w-7 px-0"
      >
        <ZoomIn className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
