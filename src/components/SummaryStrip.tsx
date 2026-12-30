import { useEffect, useRef, type ReactNode } from 'react';

export interface SummaryItem {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'default' | 'danger' | 'warn' | 'good' | 'info';
  /** Optional data-tour hook for the guided tour. */
  tour?: string;
}

const TONE_VALUE: Record<NonNullable<SummaryItem['tone']>, string> = {
  default: 'text-ink',
  danger: 'text-tomato-dark',
  warn: 'text-saffron-dark',
  good: 'text-leaf-dark',
  info: 'text-harbor',
};

const TONE_CHIP: Record<NonNullable<SummaryItem['tone']>, string> = {
  default: 'border-l-line-strong',
  danger: 'border-l-tomato',
  warn: 'border-l-saffron',
  good: 'border-l-leaf',
  info: 'border-l-harbor',
};

/**
 * Pinned cost & shortage summary strip. Docks directly below the utility bar
 * while the user scrolls the ingredients or picking tables.
 */
export default function SummaryStrip({ items, label = 'Cost and shortage summary' }: { items: SummaryItem[]; label?: string }) {
  const ref = useRef<HTMLElement | null>(null);

  /* Publish the strip height so sticky table headers sit directly below it. */
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const root = document.documentElement;
    const apply = () => root.style.setProperty('--summary-strip-h', `${Math.ceil(node.getBoundingClientRect().height)}px`);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--summary-strip-h');
    };
  }, []);

  return (
    <section
      ref={ref}
      aria-label={label}
      className="sticky top-12 z-30 -mx-4 border-y border-line bg-white/95 px-4 backdrop-blur-sm sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 py-2.5 sm:grid-cols-3 lg:grid-cols-5 lg:gap-x-0">
        {items.map((item, index) => (
          <div
            key={item.label}
            data-tour={item.tour}
            className={`min-w-0 border-l-2 pl-2.5 sm:pl-3 ${TONE_CHIP[item.tone ?? 'default']} ${
              index === 0 ? 'border-l-0 pl-0 sm:border-l-2 sm:pl-3' : ''
            } ${index === 1 ? 'border-l-0 pl-0 sm:border-l-2 sm:pl-3' : ''} ${
              items.length % 2 === 1 && index === items.length - 1 ? 'col-span-2 sm:col-span-1' : ''
            }`}
          >
            <p className="text-[10px] leading-tight font-bold tracking-[0.08em] text-ink-faint uppercase">{item.label}</p>
            <p className={`font-mono text-[13px] leading-tight font-semibold break-words tabular-nums sm:text-[15px] lg:text-base ${TONE_VALUE[item.tone ?? 'default']}`}>
              {item.value}
            </p>
            {item.sub && <p className="truncate text-[10.5px] leading-snug text-ink-soft">{item.sub}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}
