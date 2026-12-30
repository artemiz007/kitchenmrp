import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Boxes,
  CalendarRange,
  Calculator,
  ChefHat,
  ChevronDown,
  CircleHelp,
  FileSpreadsheet,
  Info,
  LogOut,
  Search,
  ScrollText,
  BookOpen,
  Building2,
} from 'lucide-react';
import type { BootstrapData, RoleKey } from '../lib/types';
import { fmtDate } from '../lib/format';
import ZoomControl from './ZoomControl';

interface TopBarProps {
  data: BootstrapData;
  role: RoleKey;
  actorName: string;
  roleLabel: string;
  hintsOn: boolean;
  onToggleHints: () => void;
  zoom: number;
  onZoomChange: (next: number) => void;
  pages: { id: string; label: string }[];
  onNavigate: (id: string) => void;
  onSwitchRole: () => void;
}

interface SearchResult {
  key: string;
  kind: 'Dish' | 'Material' | 'Event' | 'Page';
  label: string;
  meta: string;
  icon: typeof Search;
  action: () => void;
}

const ROLE_PILL: Record<RoleKey, string> = {
  admin: 'border-harbor-line bg-harbor-soft text-harbor',
  chef: 'border-leaf-line bg-leaf-soft text-leaf-dark',
  store: 'border-saffron-line bg-saffron-soft text-saffron-dark',
};

const PAGE_ICONS: Record<string, typeof Search> = {
  costing: Calculator,
  events: CalendarRange,
  materials: Boxes,
  recipes: BookOpen,
  imports: FileSpreadsheet,
  audit: ScrollText,
  help: CircleHelp,
};

export default function TopBar({
  data,
  role,
  actorName,
  roleLabel,
  hintsOn,
  onToggleHints,
  zoom,
  onZoomChange,
  pages,
  onNavigate,
  onSwitchRole,
}: TopBarProps) {
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [userOpen, setUserOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const userWrapRef = useRef<HTMLDivElement>(null);

  const focusDish = (id: number) => {
    window.dispatchEvent(new CustomEvent('kitchenmrp:focus-dish', { detail: id }));
    onNavigate('costing');
    setSearchOpen(false);
    setQuery('');
    searchRef.current?.blur();
  };

  const focusEvent = (id: number) => {
    window.dispatchEvent(new CustomEvent('kitchenmrp:focus-event', { detail: id }));
    onNavigate('events');
    setSearchOpen(false);
    setQuery('');
    searchRef.current?.blur();
  };

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim().toLowerCase();
    const dishResults: SearchResult[] = data.dishes
      .filter((d) => !q || d.name.toLowerCase().includes(q) || d.code.toLowerCase().includes(q) || d.category.toLowerCase().includes(q))
      .slice(0, 5)
      .map((d) => ({
        key: `dish-${d.id}`,
        kind: 'Dish',
        label: d.name,
        meta: `${d.code} · ${d.category}`,
        icon: ChefHat,
        action: () => focusDish(d.id),
      }));
    const materialResults: SearchResult[] = data.materials
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.item_code.toLowerCase().includes(q))
      .slice(0, 5)
      .map((m) => ({
        key: `mat-${m.id}`,
        kind: 'Material',
        label: m.name,
        meta: `${m.item_code} · ${m.storage_location}`,
        icon: Boxes,
        action: () => {
          window.dispatchEvent(new CustomEvent('kitchenmrp:focus-material', { detail: m.item_code }));
          onNavigate('materials');
          setSearchOpen(false);
          setQuery('');
          searchRef.current?.blur();
        },
      }));
    const eventResults: SearchResult[] = data.events
      .filter((e) => !q || e.event_name.toLowerCase().includes(q) || e.client_name.toLowerCase().includes(q))
      .slice(0, 5)
      .map((e) => ({
        key: `evt-${e.id}`,
        kind: 'Event',
        label: e.event_name,
        meta: `${e.status.replace(/_/g, ' ')} · ${fmtDate(e.event_date)}`,
        icon: CalendarRange,
        action: () => focusEvent(e.id),
      }));
    const pageResults: SearchResult[] = pages
      .filter((p) => !q || p.label.toLowerCase().includes(q))
      .map((p) => ({
        key: `page-${p.id}`,
        kind: 'Page',
        label: p.label,
        meta: 'Open screen',
        icon: PAGE_ICONS[p.id] ?? Search,
        action: () => {
          onNavigate(p.id);
          setSearchOpen(false);
          setQuery('');
        },
      }));

    if (!q) {
      return [...pageResults.slice(0, 4), ...dishResults.slice(0, 3), ...eventResults.slice(0, 2)];
    }
    return [...pageResults, ...dishResults, ...eventResults, ...materialResults].slice(0, 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, data.dishes, data.materials, data.events, pages]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, searchOpen]);

  /* "/" focuses global search; Esc closes menus. */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
        event.preventDefault();
        searchRef.current?.focus();
        setSearchOpen(true);
      }
      if (event.key === 'Escape') {
        setSearchOpen(false);
        setUserOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const node = event.target as Node;
      if (searchWrapRef.current && !searchWrapRef.current.contains(node)) setSearchOpen(false);
      if (userWrapRef.current && !userWrapRef.current.contains(node)) setUserOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const activeEvent = useMemo(() => {
    const open = data.events.filter((e) => e.status !== 'Completed');
    return open.find((e) => e.status === 'Confirmed') ?? open.find((e) => e.status === 'Issued_to_Kitchen') ?? open[0] ?? null;
  }, [data.events]);

  const initials = actorName
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('');

  return (
    /* Container queries measure the content box (viewport minus header padding), so a viewport
       breakpoint maps to a ~20–32px smaller value here. This keeps the bar correct under page zoom,
       where the layout is narrower than the viewport. */
    <header className="@container/topbar sticky top-0 z-40 flex h-12 items-center gap-2 border-b border-line bg-white px-2.5 sm:gap-3 sm:px-4">
      {/* App mark */}
      <button
        type="button"
        onClick={() => onNavigate('costing')}
        className="flex min-w-0 shrink-0 items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-harbor/40"
        aria-label="KitchenMRP — open Dish Costing"
      >
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-pine-900 text-white">
          <ChefHat className="h-4 w-4" strokeWidth={2.2} />
        </span>
        <span className="hidden items-baseline gap-1.5 leading-none @min-[410px]/topbar:flex">
          <span className="font-display text-[15px] font-bold tracking-tight whitespace-nowrap text-ink">
            Kitchen<span className="text-harbor">MRP</span>
          </span>
          <span className="hidden text-[11px] font-medium whitespace-nowrap text-ink-faint @min-[992px]/topbar:inline">
            <span className="mr-1.5 text-line-strong">·</span>Intercat Hospitality
          </span>
        </span>
      </button>

      {/* Active plant / event context */}
      <div className="hidden min-w-0 items-center gap-1.5 border-l border-line pl-3 text-[11.5px] whitespace-nowrap text-ink-soft @min-[1360px]/topbar:flex">
        <Building2 className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
        <span className="font-medium">Intercat Central Kitchen</span>
        {activeEvent && (
          <>
            <span className="text-line-strong">/</span>
            <span className="truncate">
              <span className="text-ink-faint">Active event:</span> {activeEvent.event_name}
            </span>
          </>
        )}
      </div>

      {/* Quick Dish / Event selector — shown when the bar is too narrow for search */}
      <div className="min-w-0 flex-1 @min-[736px]/topbar:hidden">
        <select
          aria-label="Quick jump to dish or event"
          className="field-input h-9 min-w-0 truncate py-1 pr-6 pl-2 text-[13px] font-medium"
          value=""
          onChange={(event) => {
            const value = event.target.value;
            if (value.startsWith('dish:')) focusDish(Number(value.slice(5)));
            else if (value.startsWith('event:')) focusEvent(Number(value.slice(6)));
          }}
        >
          <option value="" disabled>
            Jump to dish / event…
          </option>
          <optgroup label="Dishes">
            {data.dishes.map((dish) => (
              <option key={dish.id} value={`dish:${dish.id}`}>
                {dish.name}
              </option>
            ))}
          </optgroup>
          {data.events.length > 0 && (
            <optgroup label="Events">
              {data.events.map((ev) => (
                <option key={ev.id} value={`event:${ev.id}`}>
                  {ev.event_name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>

      {/* Global search (tablet + desktop) */}
      <div ref={searchWrapRef} className="relative hidden min-w-0 flex-1 @min-[736px]/topbar:block md:max-w-[320px] lg:max-w-[360px] xl:max-w-[420px]">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden="true" />
        <input
          ref={searchRef}
          type="search"
          role="combobox"
          aria-expanded={searchOpen}
          aria-controls="global-search-results"
          aria-label="Global search"
          placeholder="Search dishes, materials, events…"
          value={query}
          onFocus={() => setSearchOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setSearchOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActiveIndex((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((i) => Math.max(i - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              const hit = results[activeIndex] ?? results[0];
              hit?.action();
            } else if (event.key === 'Escape') {
              setSearchOpen(false);
              searchRef.current?.blur();
            }
          }}
          className="field-input h-8 w-full py-1 pr-9 pl-8 text-[13px]"
        />
        <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-faint lg:block">
          /
        </kbd>

        {searchOpen && (
          <div
            id="global-search-results"
            role="listbox"
            className="scroll-slim absolute top-full right-0 left-0 z-50 mt-1.5 max-h-[calc(60dvh/var(--pz,1))] overflow-y-auto rounded-lg border border-line bg-white p-1 shadow-pop"
          >
            {results.length === 0 ? (
              <p className="px-2.5 py-3 text-xs text-ink-faint">No matches for “{query}”. Try an item code or dish name.</p>
            ) : (
              results.map((result, index) => {
                const Icon = result.icon;
                return (
                  <button
                    key={result.key}
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={result.action}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition ${
                      index === activeIndex ? 'bg-harbor-soft' : 'hover:bg-paper'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-ink">{result.label}</span>
                      <span className="block truncate font-mono text-[10.5px] text-ink-faint">{result.meta}</span>
                    </span>
                    <span className="shrink-0 rounded border border-line bg-paper px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-ink-soft uppercase">
                      {result.kind}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Right cluster */}
      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        <span className="hidden @min-[608px]/topbar:inline-flex">
          <ZoomControl scale={zoom} onChange={onZoomChange} />
        </span>

        <button
          type="button"
          role="switch"
          aria-checked={hintsOn}
          title="Show or hide the hover pop-up notes across the app. The Help tab stays available."
          onClick={onToggleHints}
          className="hidden h-8 items-center gap-1.5 rounded-md border border-line bg-white px-2 text-[11.5px] font-semibold whitespace-nowrap text-ink-soft transition hover:border-line-strong hover:text-ink @min-[900px]/topbar:inline-flex"
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
          Hover Hints
          <span
            aria-hidden="true"
            className={`relative inline-flex h-4 w-7 items-center rounded-full transition ${hintsOn ? 'bg-leaf' : 'bg-line-strong'}`}
          >
            <span className={`absolute h-3 w-3 rounded-full bg-white transition ${hintsOn ? 'left-[15px]' : 'left-[2px]'}`} />
          </span>
          <span className="sr-only">{hintsOn ? 'On' : 'Off'}</span>
        </button>

        <span
          className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2 text-[11px] font-semibold whitespace-nowrap ${ROLE_PILL[role]}`}
          title={`Active role: ${roleLabel}`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          <span className="sm:hidden">{roleLabel.slice(0, 5)}</span>
          <span className="hidden sm:inline">{roleLabel}</span>
        </span>

        {/* User menu */}
        <div ref={userWrapRef} className="relative">
          <button
            type="button"
            onClick={() => setUserOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={userOpen}
            aria-label={`User menu — ${actorName}, ${roleLabel}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-white pr-1.5 pl-1 text-left transition hover:bg-paper"
          >
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-harbor text-[10px] font-bold text-white">
              {initials}
            </span>
            <span className="hidden max-w-[110px] truncate text-[12px] font-semibold text-ink xl:inline">{actorName}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
          </button>
          {userOpen && (
            <div
              role="menu"
              aria-label="User menu"
              className="absolute top-full right-0 z-50 mt-1.5 w-60 rounded-lg border border-line bg-white p-1.5 shadow-pop"
            >
              <div className="border-b border-line px-2 pt-1 pb-2">
                <p className="truncate text-[13px] font-semibold text-ink">{actorName}</p>
                <p className="truncate text-[11px] text-ink-faint">
                  {roleLabel} · Intercat Central Kitchen
                </p>
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setUserOpen(false);
                  onSwitchRole();
                }}
                className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[12.5px] font-medium text-ink hover:bg-paper"
              >
                <LogOut className="h-3.5 w-3.5 text-ink-faint" aria-hidden="true" />
                Switch role / sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
