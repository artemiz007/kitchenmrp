import { useEffect, useState } from 'react';
import { LogOut, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import type { RoleKey } from '../lib/types';

export interface SidebarItem {
  id: string;
  label: string;
  short: string;
  icon: typeof Menu;
  count?: number;
}

export interface SidebarGroup {
  label: string;
  items: SidebarItem[];
}

interface SidebarProps {
  groups: SidebarGroup[];
  activeId: string;
  onNavigate: (id: string) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  actorName: string;
  roleLabel: string;
  role: RoleKey;
  onSwitchRole: () => void;
}

function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(() => (typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true));
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setDesktop(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return desktop;
}

export default function Sidebar({
  groups,
  activeId,
  onNavigate,
  collapsed,
  onToggleCollapsed,
  actorName,
  roleLabel,
  onSwitchRole,
}: SidebarProps) {
  const isDesktop = useIsDesktop();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const iconOnly = !isDesktop || collapsed;

  useEffect(() => {
    if (isDesktop) setOverlayOpen(false);
  }, [isDesktop]);

  useEffect(() => {
    if (!overlayOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOverlayOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [overlayOpen]);

  const handleToggle = () => {
    if (isDesktop) onToggleCollapsed();
    else setOverlayOpen(true);
  };

  const initials = actorName
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('');

  const renderList = (showLabels: boolean) => (
    <nav className="scroll-slim flex-1 overflow-y-auto px-2 py-2" aria-label="Sections">
      {groups.map((group) => (
        <div key={group.label} className={showLabels ? 'mt-3 first:mt-1' : 'mt-2 border-t border-line pt-2 first:mt-1 first:border-t-0 first:pt-0'}>
          {showLabels ? (
            <p className="px-2.5 pb-1 text-[10px] font-bold tracking-[0.12em] text-ink-faint uppercase">{group.label}</p>
          ) : (
            <p className="sr-only">{group.label}</p>
          )}
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeId === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate(item.id);
                      setOverlayOpen(false);
                    }}
                    aria-current={active ? 'page' : undefined}
                    title={showLabels ? undefined : item.label}
                    className={`relative flex w-full items-center rounded-md text-[13px] font-medium transition ${
                      showLabels ? 'gap-2.5 px-2.5 py-2' : 'h-10 justify-center px-0'
                    } ${
                      active
                        ? 'bg-harbor-soft font-semibold text-harbor'
                        : 'text-ink-soft hover:bg-paper-deep hover:text-ink'
                    }`}
                  >
                    {active && <span className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full bg-harbor" aria-hidden="true" />}
                    <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={2} />
                    {showLabels && <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>}
                    {showLabels && item.count !== undefined && item.count > 0 && (
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-soft tabular-nums">
                        {item.count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <>
      {/* Rail (desktop + tablet) */}
      <aside
        className="sticky top-12 hidden h-[calc(100dvh/var(--pz,1)_-_3rem)] shrink-0 flex-col border-r border-line bg-white md:flex"
        style={{ width: iconOnly ? 60 : 220 }}
        data-collapsed={iconOnly ? 'true' : 'false'}
      >
        <div className={`flex shrink-0 items-center border-b border-line px-2 py-2 ${iconOnly ? 'justify-center' : 'justify-between'}`}>
          {!iconOnly && <span className="pl-1 text-[10px] font-bold tracking-[0.12em] text-ink-faint uppercase">Navigation</span>}
          <button
            type="button"
            onClick={handleToggle}
            className="btn btn-ghost btn-icon"
            aria-label={isDesktop ? (collapsed ? 'Expand navigation rail' : 'Collapse navigation rail') : 'Open navigation menu'}
            title={isDesktop ? (collapsed ? 'Expand rail' : 'Collapse rail') : 'Open menu'}
          >
            {!isDesktop ? (
              <Menu className="h-4 w-4" />
            ) : collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {renderList(!iconOnly)}

        <div className="shrink-0 border-t border-line p-2">
          <div className={`flex items-center gap-2 ${iconOnly ? 'flex-col' : ''}`}>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-harbor text-[11px] font-bold text-white">
              {initials}
            </span>
            {!iconOnly && (
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[12px] font-semibold text-ink">{actorName}</p>
                <p className="truncate text-[10.5px] text-ink-faint">{roleLabel}</p>
              </div>
            )}
            <button
              type="button"
              onClick={onSwitchRole}
              className={`btn btn-ghost ${iconOnly ? 'btn-icon' : 'btn-icon shrink-0'}`}
              title="Switch role"
              aria-label="Switch role"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Tablet slide-out overlay */}
      {overlayOpen && !isDesktop && (
        <div
          className="fixed inset-0 z-50 flex bg-pine-950/40 md:flex lg:hidden"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOverlayOpen(false);
          }}
        >
          <div role="dialog" aria-modal="true" aria-label="Navigation" className="drawer-sheet flex h-full w-[240px] flex-col border-r border-line bg-white shadow-pop">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-3">
              <span className="text-[13px] font-semibold text-ink">KitchenMRP</span>
              <button type="button" onClick={() => setOverlayOpen(false)} className="btn btn-ghost btn-icon" aria-label="Close navigation">
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderList(true)}
            <div className="shrink-0 border-t border-line p-2">
              <button type="button" onClick={onSwitchRole} className="btn btn-secondary w-full justify-start">
                <LogOut className="h-4 w-4" />
                Switch role ({roleLabel})
              </button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
