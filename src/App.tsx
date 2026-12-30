import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Boxes,
  Calculator,
  CalendarRange,
  ChefHat,
  CircleCheck,
  CircleExclamationPoint,
  CircleHelp,
  FileSpreadsheet,
  Info,
  LoaderCircle,
  LogOut,
  Menu,
  RefreshCw,
  ScrollText,
  X,
  ZoomIn,
} from 'lucide-react';
import { HoverHintsProvider, readHoverHints, storeHoverHints } from './components/InfoTooltip';
import Sidebar, { type SidebarGroup } from './components/Sidebar';
import TopBar from './components/TopBar';
import PrintSheet from './components/PrintSheet';
import ZoomControl from './components/ZoomControl';
import { api, errorMessage } from './lib/api';
import { TOUR_STEPS } from './lib/helpContent';
import { actorFor, can, readStoredRole, storeRole, type Permission } from './lib/roles';
import type { BootstrapData, RoleKey } from './lib/types';
import { applyZoom, readZoom, storeZoom } from './lib/zoom';
import { AuditLogPage } from './pages/AuditLogPage';
import CostingDashboard from './pages/CostingDashboard';
import EventPlannerPage from './pages/EventPlannerPage';
import HelpPage from './pages/HelpPage';
import { ImportPage } from './pages/ImportPage';
import LoginScreen from './pages/LoginScreen';
import MaterialsPage from './pages/MaterialsPage';
import RecipesPage from './pages/RecipesPage';

export type View = 'costing' | 'events' | 'materials' | 'recipes' | 'imports' | 'audit' | 'help';

type NavGroup = 'Operations' | 'Inventory' | 'Governance' | 'Help';

const NAV: {
  id: View;
  label: string;
  short: string;
  icon: typeof Calculator;
  group: NavGroup;
  phase: 1 | 2 | 3 | 4;
  title: string;
  blurb: string;
  /** When set, the item is visible only to roles with this permission. */
  permission?: Permission;
}[] = [
  {
    id: 'costing',
    label: 'Dish Costing',
    short: 'Costing',
    icon: Calculator,
    group: 'Operations',
    phase: 1,
    title: 'Dish Costing & Tray Scaling',
    blurb: 'Scale any dish by trays. Costs, yields, stock cover and reorder packs update as you type.',
  },
  {
    id: 'events',
    label: 'Event Planner',
    short: 'Events',
    icon: CalendarRange,
    group: 'Operations',
    phase: 2,
    title: 'Event / Menu Planner, Reservation & Kitchen Issue',
    blurb: 'Combine dishes into one catering order, pick consolidated stock, reserve it, and issue it to the kitchen.',
  },
  {
    id: 'materials',
    label: 'Stock & Materials',
    short: 'Inventory',
    icon: Boxes,
    group: 'Inventory',
    phase: 1,
    title: 'Raw Materials & Stock Manager',
    blurb: 'One ledger for prices, yields, par levels, expiry dates and pack sizes across the Intercat kitchens.',
  },
  {
    id: 'recipes',
    label: 'Recipes',
    short: 'Recipes',
    icon: BookOpen,
    group: 'Inventory',
    phase: 1,
    title: 'Recipe & Sub-Recipe Builder',
    blurb: 'Build dishes from raw materials and sub-recipes. Every line shows its live cost while you edit.',
  },
  {
    id: 'imports',
    label: 'Bulk Import',
    short: 'Import',
    icon: FileSpreadsheet,
    group: 'Governance',
    phase: 3,
    title: 'Excel / CSV Bulk Import & Rollback',
    blurb: 'Upload raw materials or recipe spreadsheets, pick the ERP header row, review the diff and commit. Every batch can be reverted.',
    permission: 'imports.manage',
  },
  {
    id: 'audit',
    label: 'Audit Log',
    short: 'Audit',
    icon: ScrollText,
    group: 'Governance',
    phase: 3,
    title: 'Audit Log & Change Trail',
    blurb: 'Trace every UI edit, stock movement, Excel import and import revert with user, role and old / new values.',
    permission: 'audit.view',
  },
  {
    id: 'help',
    label: 'Help & Tutorials',
    short: 'More',
    icon: CircleHelp,
    group: 'Help',
    phase: 4,
    title: 'Help & Tutorials',
    blurb: 'Role-based guides, plain-language formulas, troubleshooting and a guided tour of every key control.',
  },
];

const NAV_GROUP_ORDER: NavGroup[] = ['Operations', 'Inventory', 'Governance', 'Help'];
const RAIL_KEY = 'kitchenmrp.railCollapsed';

function readRailCollapsed(): boolean {
  try {
    return window.localStorage.getItem(RAIL_KEY) === '1';
  } catch {
    return false;
  }
}

function viewFromHash(): View {
  const hash = window.location.hash.replace(/^#\/?/, '');
  return hash === 'materials' || hash === 'recipes' || hash === 'events' || hash === 'imports' || hash === 'audit' || hash === 'help'
    ? hash
    : 'costing';
}

function todayLabel(): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date());
}

interface Toast {
  id: number;
  message: string;
  tone: 'success' | 'error';
}

export default function App() {
  const [role, setRole] = useState<RoleKey | null>(() => readStoredRole());
  const [view, setView] = useState<View>(viewFromHash);
  const [data, setData] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [toast, setToast] = useState<Toast | null>(null);
  const [auditRefreshKey, setAuditRefreshKey] = useState(0);
  const [hintsOn, setHintsOn] = useState<boolean>(() => readHoverHints());
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => readRailCollapsed());
  const [zoom, setZoom] = useState<number>(() => readZoom());
  const [moreOpen, setMoreOpen] = useState(false);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    applyZoom(zoom);
    storeZoom(zoom);
  }, [zoom]);

  const updateHoverHints = useCallback((next: boolean) => {
    setHintsOn(next);
    storeHoverHints(next);
  }, []);

  const toggleRail = useCallback(() => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(RAIL_KEY, next ? '1' : '0');
      } catch {
        /* storage unavailable — collapse still works for this session */
      }
      return next;
    });
  }, []);

  const selectRole = useCallback((next: RoleKey) => {
    storeRole(next);
    setRole(next);
  }, []);

  const switchRole = useCallback(() => {
    storeRole(null);
    setRole(null);
    setTourStep(null);
    setMoreOpen(false);
  }, []);

  useEffect(() => {
    const onHashChange = () => setView(viewFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!role) return;
    let cancelled = false;
    setLoading(true);
    api
      .bootstrap()
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retryKey, role]);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const navigate = useCallback((next: View) => {
    window.location.hash = `#/${next}`;
    setView(next);
    setMoreOpen(false);
  }, []);

  /** Flash a `[data-tour]` control after the target screen is visible. */
  const flashTarget = useCallback((target: string) => {
    let attempts = 0;
    // Some controls only exist for certain event states (for example Confirm Kitchen Issue on a Confirmed event).
    const fallbacks: Record<string, string> = {
      'confirm-issue': 'events-list',
      'confirm-reserve': 'events-list',
    };
    const visible = (key: string): HTMLElement | null => {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${key}"]`));
      return nodes.find((el) => !el.closest('.hidden')) ?? null;
    };
    const find = (): HTMLElement | null => {
      const direct = visible(target);
      if (direct) return direct;
      const fallback = fallbacks[target];
      return fallback ? visible(fallback) : null;
    };
    const tick = () => {
      const el = find();
      if (!el) {
        attempts += 1;
        if (attempts < 8) window.setTimeout(tick, 80);
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('tour-highlight');
      // Force a reflow so the highlight animation restarts on repeat visits.
      void el.offsetWidth;
      el.classList.add('tour-highlight');
      window.setTimeout(() => el.classList.remove('tour-highlight'), 3600);
    };
    window.setTimeout(tick, 90);
  }, []);

  const navigateTo = useCallback(
    (next: View, target?: string) => {
      navigate(next);
      if (target) flashTarget(target);
    },
    [navigate, flashTarget],
  );

  const notify = useCallback((message: string, tone: Toast['tone'] = 'success') => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const handleChanged = useCallback(async (message: string) => {
    try {
      const next = await api.bootstrap();
      setData(next);
      setAuditRefreshKey((key) => key + 1);
      notify(message, 'success');
    } catch (error: unknown) {
      notify(errorMessage(error), 'error');
    }
  }, [notify]);

  const startTour = useCallback(() => setTourStep(0), []);

  const visibleNav = NAV.filter((item) => !item.permission || can(role, item.permission));
  const reservedView = view === 'imports' || view === 'audit';

  // If the current view is admin-only and the role is not allowed, send the user to the dashboard.
  useEffect(() => {
    if (!role) return;
    if (reservedView && !can(role, 'imports.manage')) navigate('costing');
  }, [role, reservedView, navigate]);

  // When the guided tour advances, open the step's screen and highlight its control.
  useEffect(() => {
    if (!role || tourStep === null) return;
    const steps = TOUR_STEPS.filter((step) => !step.permission || can(role, step.permission));
    const step = steps[Math.min(tourStep, steps.length - 1)];
    if (step) navigateTo(step.view, step.target);
  }, [tourStep, role, navigateTo]);

  const sidebarGroups = useMemo<SidebarGroup[]>(() => {
    const counts: Partial<Record<View, number>> = {};
    if (data) {
      counts.costing = data.dishes.length;
      counts.events = data.events.filter((event) => event.status !== 'Completed').length;
      counts.materials = data.materials.length;
    }
    return NAV_GROUP_ORDER.map((group) => ({
      label: group,
      items: visibleNav
        .filter((item) => item.group === group)
        .map((item) => ({
          id: item.id,
          label: item.label,
          short: item.short,
          icon: item.icon,
          count: counts[item.id],
        })),
    })).filter((group) => group.items.length > 0);
  }, [data, visibleNav]);

  if (role === null) {
    return <LoginScreen onSelect={selectRole} />;
  }

  const actor = actorFor(role);
  const activeMeta = visibleNav.find((item) => item.id === view) ?? visibleNav[0];

  if (loading && !data) {
    return (
      <div className="grid min-h-[calc(100dvh/var(--pz,1))] place-items-center bg-paper px-6">
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="grid h-10 w-10 place-items-center rounded bg-pine-900 text-white">
            <ChefHat className="h-5 w-5" />
          </span>
          <p className="font-display text-lg font-bold text-ink">
            Kitchen<span className="text-harbor">MRP</span>
          </p>
          <div className="flex items-center gap-2 text-sm text-ink-soft">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            Loading the kitchen ledger…
          </div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="grid min-h-[calc(100dvh/var(--pz,1))] place-items-center bg-paper px-6">
        <div className="card w-full max-w-md p-6 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded bg-tomato-soft text-tomato">
            <CircleExclamationPoint className="h-5 w-5" />
          </span>
          <h1 className="mt-4 text-xl font-semibold">The ledger did not open</h1>
          <p className="mt-2 text-sm text-ink-soft">{loadError ?? 'The server did not return the KitchenMRP data.'}</p>
          <button type="button" className="btn btn-primary mt-5" onClick={() => setRetryKey((k) => k + 1)}>
            <RefreshCw className="h-4 w-4" />
            Try again
          </button>
        </div>
      </div>
    );
  }

  const mobileTab: 'costing' | 'events' | 'inventory' | 'more' =
    view === 'costing' ? 'costing' : view === 'events' ? 'events' : view === 'materials' || view === 'recipes' ? 'inventory' : 'more';

  return (
    <HoverHintsProvider enabled={hintsOn} setEnabled={updateHoverHints}>
      <div className="screen-only min-h-[calc(100dvh/var(--pz,1))] bg-paper">
        <TopBar
          data={data}
          role={role}
          actorName={actor.name}
          roleLabel={actor.role}
          hintsOn={hintsOn}
          onToggleHints={() => updateHoverHints(!hintsOn)}
          zoom={zoom}
          onZoomChange={setZoom}
          pages={visibleNav.map((item) => ({ id: item.id, label: item.label }))}
          onNavigate={(id) => navigate(id as View)}
          onSwitchRole={switchRole}
        />

        <div className="flex min-h-[calc(100dvh/var(--pz,1)_-_3rem)] min-w-0">
          <Sidebar
            groups={sidebarGroups}
            activeId={view}
            onNavigate={(id) => navigate(id as View)}
            collapsed={railCollapsed}
            onToggleCollapsed={toggleRail}
            actorName={actor.name}
            roleLabel={actor.role}
            role={role}
            onSwitchRole={switchRole}
          />

          <div className="min-w-0 flex-1">
            <main className="mx-auto w-full max-w-[1680px] min-w-0 px-4 pt-4 pb-28 sm:px-6 sm:pt-5 md:pb-10 lg:px-8">
              <header className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3.5">
                <div className="min-w-0">
                  <p className="eyebrow flex flex-wrap items-center gap-1.5">
                    <span>Intercat Hospitality</span>
                    <span className="text-line-strong">/</span>
                    <span>{activeMeta.group}</span>
                    <span className="text-line-strong">/</span>
                    <span>{activeMeta.label}</span>
                  </p>
                  <h1 className="mt-0.5 text-[20px] leading-tight font-semibold text-ink sm:text-[24px]">{activeMeta.title}</h1>
                  <p className="mt-1 hidden max-w-3xl text-[13px] text-ink-soft sm:block">{activeMeta.blurb}</p>
                </div>
                <div className="hidden items-center gap-2 md:flex">
                  <span className="inline-flex items-center gap-1.5 rounded border border-line bg-white px-2 py-1 text-[11px] font-medium text-ink-soft">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-leaf opacity-60" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-leaf" />
                    </span>
                    Live ledger
                  </span>
                  <span className="rounded border border-line bg-white px-2 py-1 font-mono text-[11px] font-medium text-ink-soft tabular-nums">{todayLabel()}</span>
                </div>
              </header>

              <div className={`min-w-0 ${view === 'costing' ? '' : 'hidden'}`}>
                <CostingDashboard data={data} onNavigate={navigate} role={role} actorName={actor.name} />
              </div>
              <div className={`min-w-0 ${view === 'materials' ? '' : 'hidden'}`}>
                <MaterialsPage data={data} onChanged={handleChanged} role={role} />
              </div>
              <div className={`min-w-0 ${view === 'recipes' ? '' : 'hidden'}`}>
                <RecipesPage data={data} onChanged={handleChanged} role={role} />
              </div>
              <div className={`min-w-0 ${view === 'events' ? '' : 'hidden'}`}>
                <EventPlannerPage data={data} onChanged={handleChanged} onNavigate={navigate} role={role} />
              </div>
              <div className={`min-w-0 ${view === 'imports' && can(role, 'imports.manage') ? '' : 'hidden'}`}>
                <ImportPage onChanged={handleChanged} />
              </div>
              <div className={`min-w-0 ${view === 'audit' && can(role, 'audit.view') ? '' : 'hidden'}`}>
                <AuditLogPage active={view === 'audit' && can(role, 'audit.view')} refreshKey={auditRefreshKey} notify={notify} />
              </div>
              <div className={`min-w-0 ${view === 'help' ? '' : 'hidden'}`}>
                <HelpPage role={role} onNavigate={navigateTo} onStartTour={startTour} />
              </div>
            </main>
          </div>
        </div>

        {/* Mobile bottom navigation */}
        <nav
          aria-label="Primary"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
        >
          <ul className="grid grid-cols-4">
            {(
              [
                { id: 'costing' as const, label: 'Costing', icon: Calculator, onTap: () => navigate('costing') },
                { id: 'events' as const, label: 'Events', icon: CalendarRange, onTap: () => navigate('events') },
                { id: 'inventory' as const, label: 'Inventory', icon: Boxes, onTap: () => navigate('materials') },
                { id: 'more' as const, label: 'More / Help', icon: Menu, onTap: () => setMoreOpen(true) },
              ]
            ).map((tab) => {
              const Icon = tab.icon;
              const active = mobileTab === tab.id && !(tab.id === 'more' && moreOpen);
              return (
                <li key={tab.id}>
                  <button
                    type="button"
                    onClick={tab.onTap}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[56px] w-full flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold transition ${
                      active ? 'text-harbor' : 'text-ink-faint'
                    }`}
                  >
                    <Icon className={`h-5 w-5 ${active ? '' : 'opacity-80'}`} strokeWidth={active ? 2.3 : 1.9} />
                    {tab.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Mobile "More" sheet */}
        {moreOpen && (
          <div
            className="fixed inset-0 z-50 flex items-end bg-pine-950/40 md:hidden"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setMoreOpen(false);
            }}
          >
            <div role="dialog" aria-modal="true" aria-label="More screens" className="drawer-sheet flex max-h-[calc(85dvh/var(--pz,1))] w-full flex-col rounded-t-xl border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
              <div className="flex shrink-0 items-center justify-between border-b border-line bg-[#eef2f6] px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-ink">All screens</p>
                  <p className="truncate text-[11px] text-ink-faint">
                    {actor.name} · {actor.role}
                  </p>
                </div>
                <button type="button" onClick={() => setMoreOpen(false)} className="btn btn-ghost btn-icon" aria-label="Close menu">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="scroll-slim min-h-0 flex-1 overflow-y-auto p-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {visibleNav.map((item) => {
                    const Icon = item.icon;
                    const active = view === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(item.id)}
                        className={`flex min-h-[44px] items-center gap-2 rounded-md border px-2.5 py-2 text-left text-[12.5px] font-medium ${
                          active ? 'border-harbor-line bg-harbor-soft text-harbor' : 'border-line bg-white text-ink'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 rounded-md border border-line bg-paper px-3 py-2.5">
                  <span className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
                    <ZoomIn className="h-4 w-4 text-ink-faint" />
                    Page zoom
                  </span>
                  <ZoomControl scale={zoom} onChange={setZoom} />
                </div>
                <div className="mt-2 flex items-center justify-between gap-3 rounded-md border border-line bg-paper px-3 py-2.5">
                  <span className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
                    <Info className="h-4 w-4 text-ink-faint" />
                    Hover Hints: {hintsOn ? 'On' : 'Off'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={hintsOn}
                    aria-label="Toggle Hover Hints"
                    onClick={() => updateHoverHints(!hintsOn)}
                    className="btn btn-secondary btn-sm min-h-[44px] min-w-[64px]"
                  >
                    {hintsOn ? 'Turn off' : 'Turn on'}
                  </button>
                </div>
                <button type="button" onClick={switchRole} className="btn btn-secondary mt-3 min-h-[44px] w-full">
                  <LogOut className="h-4 w-4" />
                  Switch role / sign out
                </button>
              </div>
            </div>
          </div>
        )}

        {tourStep !== null && role && (() => {
          const steps = TOUR_STEPS.filter((step) => !step.permission || can(role, step.permission));
          const index = Math.min(tourStep, steps.length - 1);
          const step = steps[index];
          if (!step) return null;
          const last = index === steps.length - 1;
          return (
            <div
              role="dialog"
              aria-label={`Guided tour step ${index + 1} of ${steps.length}: ${step.title}`}
              className="fixed inset-x-4 bottom-32 z-[65] mx-auto max-w-md md:bottom-6 md:left-auto md:right-6 md:mx-0 md:w-[380px]"
            >
              <div className="rounded-lg border border-line bg-white p-4 text-ink shadow-pop">
                <div className="flex items-center justify-between gap-3">
                  <span className="rounded border border-harbor-line bg-harbor-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-harbor">
                    Tour · Step {index + 1} of {steps.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTourStep(null)}
                    className="btn btn-ghost btn-icon h-7 w-7"
                    aria-label="Skip the tour"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-2.5 text-sm font-semibold text-ink">{step.title}</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-ink-soft">{step.body}</p>
                <div className="mt-3.5 flex items-center justify-between gap-2">
                  <button type="button" onClick={() => setTourStep(null)} className="btn btn-ghost btn-sm">
                    Skip tour
                  </button>
                  <div className="flex items-center gap-1.5">
                    {index > 0 && (
                      <button type="button" onClick={() => setTourStep(index - 1)} className="btn btn-secondary btn-sm">
                        Back
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => (last ? setTourStep(null) : setTourStep(index + 1))}
                      className="btn btn-accent btn-sm"
                    >
                      {last ? 'Finish tour' : 'Next'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {toast && (
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            className={`fixed inset-x-4 bottom-36 z-[70] mx-auto flex max-w-md items-start gap-2.5 rounded-lg border px-4 py-3 text-sm font-medium shadow-pop md:inset-x-auto md:right-6 md:bottom-6 md:mx-0 ${
              toast.tone === 'success'
                ? 'border-leaf-line bg-white text-ink'
                : 'border-tomato-line bg-tomato-soft text-tomato-dark'
            }`}
          >
            {toast.tone === 'success' ? (
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-leaf" />
            ) : (
              <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0 text-tomato" />
            )}
            <span className="min-w-0 flex-1">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="-mr-1 rounded p-0.5 text-ink-faint hover:bg-paper-deep hover:text-ink"
              aria-label="Dismiss message"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Print-only FEFO stock & par sheet (hidden on screen, shown by @media print) */}
      <PrintSheet data={data} actorName={actor.name} roleLabel={actor.role} today={todayLabel()} />
    </HoverHintsProvider>
  );
}
