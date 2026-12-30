import { useEffect, type ReactNode } from 'react';
import {
  CircleCheck,
  Layers,
  Lock,
  OctagonX,
  Snowflake,
  Thermometer,
  TriangleExclamationPoint,
  Warehouse,
  X,
} from 'lucide-react';
import type { StockStatus } from '../lib/costing';
import type { StorageLocation } from '../lib/types';
import { InfoTooltip } from './InfoTooltip';

/* ------------------------------------------------------------------ */
/* Modal (centered dialog — confirmations and short forms)             */
/* ------------------------------------------------------------------ */

interface ModalProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
}

function useDialogChrome(onClose: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);
}

export function Modal({ title, subtitle, onClose, children, footer, widthClass = 'max-w-2xl' }: ModalProps) {
  useDialogChrome(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-pine-950/45 sm:items-center sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[calc(93dvh/var(--pz,1))] w-full ${widthClass} flex-col overflow-hidden rounded-t-xl border border-line bg-white shadow-pop sm:rounded-lg`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line bg-[#eef2f6] px-5 py-3.5 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-ink-soft">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-icon -mr-1.5 shrink-0" aria-label="Close dialog">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-paper px-5 py-3.5 sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Slide-over drawer — right sheet on desktop, bottom sheet on mobile  */
/* ------------------------------------------------------------------ */

interface DrawerProps extends ModalProps {
  /** Panel width on desktop. */
  widthClass?: string;
}

export function Drawer({ title, subtitle, onClose, children, footer, widthClass = 'sm:max-w-[540px]' }: DrawerProps) {
  useDialogChrome(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end bg-pine-950/40 sm:items-stretch"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`drawer-sheet sm:drawer-panel flex h-[calc(94dvh/var(--pz,1))] w-full flex-col overflow-hidden rounded-t-xl border border-line bg-white shadow-pop sm:h-full sm:rounded-none sm:border-t-0 sm:border-r-0 sm:border-b-0 ${widthClass}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line bg-[#eef2f6] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs leading-snug text-ink-soft">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-icon -mr-1 shrink-0" aria-label="Close drawer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">{children}</div>
        {footer && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-paper px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Status badges — muted, high-contrast semantic palette               */
/* ------------------------------------------------------------------ */

const STATUS_META: Record<StockStatus, { label: string; className: string; Icon: typeof CircleCheck }> = {
  'in-stock': {
    label: 'In Stock',
    className: 'border-leaf-line bg-leaf-soft text-leaf-dark',
    Icon: CircleCheck,
  },
  'below-par': {
    label: 'Below Par',
    className: 'border-saffron-line bg-saffron-soft text-saffron-dark',
    Icon: TriangleExclamationPoint,
  },
  'order-required': {
    label: 'Order Required',
    className: 'border-tomato-line bg-tomato-soft text-tomato-dark',
    Icon: OctagonX,
  },
};

export const STATUS_LABELS: Record<StockStatus, string> = {
  'in-stock': 'In Stock',
  'below-par': 'Below Par',
  'order-required': 'Order Required',
};

export function StatusBadge({ status, size = 'md' }: { status: StockStatus; size?: 'sm' | 'md' }) {
  const meta = STATUS_META[status];
  const Icon = meta.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border font-semibold whitespace-nowrap ${meta.className} ${
        size === 'sm' ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-2 py-0.5 text-[11px]'
      }`}
    >
      <Icon className="h-3 w-3 shrink-0" strokeWidth={2.2} />
      {meta.label}
    </span>
  );
}

export function SubRecipeBadge({ size = 'md' }: { size?: 'sm' | 'md' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border border-harbor-line bg-harbor-soft font-semibold whitespace-nowrap text-harbor ${
        size === 'sm' ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-2 py-0.5 text-[11px]'
      }`}
    >
      <Layers className="h-3 w-3 shrink-0" strokeWidth={2.2} />
      Sub-Recipe
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Storage zone                                                        */
/* ------------------------------------------------------------------ */

const ZONE_META: Record<StorageLocation, { Icon: typeof Snowflake; className: string }> = {
  Freezer: { Icon: Snowflake, className: 'bg-harbor-soft text-harbor' },
  Chiller: { Icon: Thermometer, className: 'bg-leaf-soft text-leaf-dark' },
  'Dry Store': { Icon: Warehouse, className: 'bg-saffron-soft text-saffron-dark' },
};

export function StorageZone({ zone }: { zone: StorageLocation }) {
  const meta = ZONE_META[zone] ?? ZONE_META['Dry Store'];
  const Icon = meta.Icon;
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap text-ink-soft">
      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded ${meta.className}`}>
        <Icon className="h-3 w-3" />
      </span>
      {zone}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Locked field marker — lock icon plus exact permission reason        */
/* ------------------------------------------------------------------ */

export function LockNote({ reason, label }: { reason: string; label?: string }) {
  return (
    <InfoTooltip text={reason}>
      <span className="inline-flex items-center gap-1 rounded border border-line bg-paper px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-soft">
        <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
        {label ?? 'Locked'}
      </span>
    </InfoTooltip>
  );
}

export function LockTag({ reason, text }: { reason: string; text?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-faint" title={reason}>
      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
      {text ?? reason}
    </span>
  );
}
