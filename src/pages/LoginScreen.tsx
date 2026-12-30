import { ArrowRight, ChefHat, ClipboardList, ShieldCheck } from 'lucide-react';
import { ACTORS, ROLE_ORDER } from '../lib/roles';
import type { RoleKey } from '../lib/types';

interface LoginScreenProps {
  onSelect: (role: RoleKey) => void;
}

const ROLE_ICONS: Record<RoleKey, typeof ShieldCheck> = {
  admin: ShieldCheck,
  chef: ChefHat,
  store: ClipboardList,
};

export default function LoginScreen({ onSelect }: LoginScreenProps) {
  return (
    <div className="min-h-[calc(100dvh/var(--pz,1))] bg-pine-900 text-white">
      <div
        className="relative"
        style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.055) 1px, transparent 1px)', backgroundSize: '22px 22px' }}
      >
        <div className="mx-auto grid min-h-[calc(100dvh/var(--pz,1))] w-full max-w-6xl items-center gap-10 px-5 py-10 sm:px-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:py-14">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-saffron text-pine-950 shadow-[0_6px_16px_-6px_rgba(224,155,18,0.8)]">
                <ChefHat className="h-5 w-5" strokeWidth={2.3} />
              </span>
              <div className="leading-none">
                <p className="font-display text-[22px] font-semibold tracking-tight text-white">
                  Kitchen<span className="text-saffron">MRP</span>
                </p>
                <p className="mt-1 text-[9px] font-bold tracking-[0.2em] text-white/45 uppercase">Intercat Hospitality</p>
              </div>
            </div>

            <p className="mt-10 text-[11px] font-bold tracking-[0.2em] text-saffron uppercase">Intercat Hospitality · Kitchen ledger</p>
            <h1 className="mt-2 text-[32px] leading-[1.1] font-semibold tracking-tight sm:text-[40px]">
              Choose your role to open the kitchen ledger.
            </h1>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/65">
              Each role sees the same live prices and stock. The role decides what you can change. Every edit, stock
              movement, Excel import and rollback is written to the audit log.
            </p>

            <ul className="mt-8 space-y-2.5 text-sm text-white/70">
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-saffron" />
                Prices, yields and stock stay in one local ledger.
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-saffron" />
                Admin and Cost Controller keep full control.
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-saffron" />
                Switch role at any time from the sidebar.
              </li>
            </ul>
          </div>

          <div className="grid gap-4">
            {ROLE_ORDER.map((key) => {
              const actor = ACTORS[key];
              const Icon = ROLE_ICONS[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelect(key)}
                  className="group relative w-full overflow-hidden rounded-2xl border border-white/12 bg-white/[0.06] p-5 text-left transition hover:border-saffron/50 hover:bg-white/[0.1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-saffron sm:p-6"
                >
                  <div className="flex items-start gap-4">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-saffron/15 text-saffron">
                      <Icon className="h-5 w-5" strokeWidth={2.1} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                        <span className="font-display text-[19px] font-semibold tracking-tight text-white">{actor.title}</span>
                        <span className="text-xs font-medium text-white/45">{actor.name}</span>
                      </div>
                      <p className="mt-1 text-[13px] leading-relaxed text-white/60">{actor.blurb}</p>
                      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                        {actor.duties.map((duty) => (
                          <li key={duty} className="flex items-start gap-2 text-[12px] leading-snug text-white/55">
                            <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-white/35" />
                            {duty}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <span className="mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-white transition group-hover:bg-saffron group-hover:text-pine-950">
                      Enter
                      <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
