import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

export const HOVER_HINTS_KEY = 'kitchenmrp.hoverHints';

export function readHoverHints(): boolean {
  try {
    return window.localStorage.getItem(HOVER_HINTS_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function storeHoverHints(enabled: boolean): void {
  try {
    window.localStorage.setItem(HOVER_HINTS_KEY, enabled ? 'on' : 'off');
  } catch {
    // Storage can be blocked in private windows; the toggle still works for this session.
  }
}

interface HoverHintsValue {
  enabled: boolean;
  setEnabled: (next: boolean) => void;
}

const HoverHintsContext = createContext<HoverHintsValue>({ enabled: true, setEnabled: () => {} });

export function HoverHintsProvider({
  enabled,
  setEnabled,
  children,
}: HoverHintsValue & { children: ReactNode }) {
  return <HoverHintsContext.Provider value={{ enabled, setEnabled }}>{children}</HoverHintsContext.Provider>;
}

export function useHoverHints(): HoverHintsValue {
  return useContext(HoverHintsContext);
}

interface InfoTooltipProps {
  /** Plain-language note shown in the pop-up. */
  text: string;
  /** Accessible name for a standalone info icon trigger. */
  label?: string;
  /** Wrap a control (button, input, label). When omitted, a small info icon is rendered. */
  children?: ReactNode;
  className?: string;
}

interface PopupPosition {
  left: number;
  top: number;
  width: number;
  placement: 'top' | 'bottom';
}

const POPUP_WIDTH = 264;

/**
 * Global micro-help. Opens on hover (desktop), focus (keyboard) or tap (touch).
 * Honours the global "Hover Hints" toggle: when hints are off, only the wrapped content remains.
 */
export function InfoTooltip({ text, label, children, className = '' }: InfoTooltipProps) {
  const { enabled } = useHoverHints();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopupPosition | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();

  const close = useCallback(() => setOpen(false), []);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const width = Math.min(POPUP_WIDTH, viewportW - 16);
    const rawLeft = rect.left + rect.width / 2 - width / 2;
    const left = Math.min(Math.max(8, rawLeft), Math.max(8, viewportW - width - 8));
    const placement: PopupPosition['placement'] = rect.top > 130 ? 'top' : 'bottom';
    const top = placement === 'top' ? rect.top - 8 : rect.bottom + 8;
    setCoords({ left, top, width, placement });
  }, []);

  useLayoutEffect(() => {
    if (!open || !enabled) return;
    updatePosition();
    const onScroll = () => updatePosition();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, enabled, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    const onPointerDown = (event: PointerEvent) => {
      const trigger = triggerRef.current;
      if (trigger && event.target instanceof Node && trigger.contains(event.target)) return;
      close();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, close]);

  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);

  const standalone = children === undefined || children === null;
  if (!enabled) {
    return standalone ? null : <span className={className}>{children}</span>;
  }

  // Plain-text triggers (for example table headings) become focusable so keyboard users can open the note.
  const textOnly = typeof children === 'string' || typeof children === 'number';
  const show = open && coords !== null;

  return (
    <span
      ref={triggerRef}
      tabIndex={textOnly ? 0 : undefined}
      className={`relative inline-flex items-center ${
        textOnly ? 'rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor' : ''
      } ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onPointerDown={(event) => {
        if (event.pointerType === 'mouse') return;
        setOpen((prev) => !prev);
      }}
    >
      {standalone ? (
        <button
          type="button"
          aria-label={label ?? 'More information'}
          aria-describedby={show ? tooltipId : undefined}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              setOpen((prev) => !prev);
            }
          }}
          className="inline-grid h-[15px] w-[15px] shrink-0 place-items-center rounded-full text-ink-faint transition hover:text-harbor focus-visible:text-harbor focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor"
        >
          <Info className="h-[13px] w-[13px]" strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : (
        children
      )}
      {show &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            className="pointer-events-none fixed z-[80] rounded-xl bg-pine-950 px-3 py-2 text-[11.5px] leading-snug font-medium text-white shadow-pop ring-1 ring-white/10"
            style={{
              left: coords.left,
              top: coords.top,
              width: coords.width,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : undefined,
            }}
          >
            {text}
          </div>,
          document.body,
        )}
    </span>
  );
}
