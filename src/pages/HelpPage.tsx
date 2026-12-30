import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calculator,
  CircleHelp,
  Lock,
  PlayCircle,
  Search,
  Sparkles,
} from 'lucide-react';
import { InfoTooltip, useHoverHints } from '../components/InfoTooltip';
import { can } from '../lib/roles';
import type { RoleKey } from '../lib/types';
import {
  FAQS,
  FEATURE_INDEX,
  FORMULAS,
  ROLE_HELP_LABEL,
  ROLE_TUTORIALS,
  type HelpView,
} from '../lib/helpContent';

interface HelpPageProps {
  role: RoleKey;
  onNavigate: (view: HelpView, target?: string) => void;
  onStartTour: () => void;
}

export default function HelpPage({ role, onNavigate, onStartTour }: HelpPageProps) {
  const { enabled } = useHoverHints();
  const [tutorialRole, setTutorialRole] = useState<RoleKey>(role);
  const [query, setQuery] = useState('');
  const [openFaq, setOpenFaq] = useState<string | null>(null);

  const tutorial = ROLE_TUTORIALS.find((item) => item.role === tutorialRole) ?? ROLE_TUTORIALS[0];

  const filteredFaqs = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return FAQS;
    return FAQS.filter((faq) =>
      [faq.question, faq.answer, ...faq.tags].some((text) => text.toLowerCase().includes(needle)),
    );
  }, [query]);

  return (
    <div className="space-y-6">
      {/* Hero */}
      <section className="card relative overflow-hidden p-5 sm:p-6">
        <div className="pointer-events-none absolute -top-16 -right-12 h-48 w-48 rounded-full bg-saffron/15 blur-2xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-2xl">
            <p className="eyebrow inline-flex items-center gap-1.5">
              <CircleHelp className="h-3.5 w-3.5" /> Help & Tutorials
            </p>
            <h2 className="mt-1.5 text-xl font-semibold text-ink sm:text-2xl">
              Learn KitchenMRP without leaving the ledger
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
              Role-based guides, plain-language formulas, troubleshooting and a guided tour that jumps straight to the
              screen you need. Hover the small <span className="font-semibold text-ink">i</span> icons across the app for
              instant notes — or set “Hover Hints” to Off in the header. This Help tab always stays available.
            </p>
            <p className="mt-2 text-xs text-ink-soft">
              You are signed in as <span className="font-semibold text-ink">{ROLE_HELP_LABEL[role]}</span>. Hover hints are{' '}
              <span className="font-semibold text-ink">{enabled ? 'On' : 'Off'}</span>.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <button type="button" className="btn btn-primary" onClick={onStartTour}>
              <PlayCircle className="h-4 w-4" />
              Replay Tour
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => onNavigate('costing', 'tray-count')}>
              <Calculator className="h-4 w-4" />
              Start with tray scaling
            </button>
          </div>
        </div>
      </section>

      {/* Role-based quick tutorials */}
      <section className="card p-5 sm:p-6" aria-labelledby="help-tutorials">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow inline-flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5" /> Quick tutorials
            </p>
            <h2 id="help-tutorials" className="mt-1 text-lg font-semibold text-ink">
              Step-by-step guides by role
            </h2>
          </div>
          <div className="inline-flex max-w-full flex-wrap rounded-xl border border-line bg-paper p-1" role="tablist" aria-label="Choose a role">
            {ROLE_TUTORIALS.map((item) => {
              const active = item.role === tutorialRole;
              return (
                <button
                  key={item.role}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTutorialRole(item.role)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    active ? 'bg-pine-900 text-white shadow-sm' : 'text-ink-soft hover:text-ink'
                  }`}
                >
                  {ROLE_HELP_LABEL[item.role]}
                  {item.role === role && (
                    <span className={`ml-1.5 rounded px-1 py-0.5 text-[9px] font-bold uppercase ${active ? 'bg-white/15 text-saffron' : 'bg-saffron/20 text-[#8a5a00]'}`}>
                      you
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <p className="mt-3 text-sm text-ink-soft">{tutorial.intro}</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tutorial.sections.map((section, index) => (
            <article key={section.title} className="rounded-2xl border border-line bg-paper/60 p-4">
              <div className="flex items-start gap-2.5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-saffron/25 font-mono text-[11px] font-bold text-[#8a5a00]">
                  {index + 1}
                </span>
                <h3 className="text-sm font-semibold text-ink">{section.title}</h3>
              </div>
              <ol className="mt-3 space-y-2.5">
                {section.steps.map((step, stepIndex) => (
                  <li key={stepIndex} className="flex gap-2.5 text-[12.5px] leading-relaxed text-ink-soft">
                    <span className="mt-0.5 font-mono text-[10.5px] font-semibold text-ink-faint">
                      {index + 1}.{stepIndex + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </article>
          ))}
        </div>
      </section>

      {/* Formula & glossary */}
      <section className="card p-5 sm:p-6" aria-labelledby="help-formulas">
        <p className="eyebrow inline-flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5" /> Formula & glossary
        </p>
        <h2 id="help-formulas" className="mt-1 text-lg font-semibold text-ink">
          Plain-language definitions with worked examples
        </h2>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {FORMULAS.map((entry) => (
            <article key={entry.id} className="rounded-2xl border border-line bg-paper/60 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[15px] font-semibold text-ink">{entry.term}</h3>
                <InfoTooltip text={entry.short} label={`About ${entry.term}`} />
              </div>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-soft">{entry.explanation}</p>
              <div className="mt-3 rounded-xl border border-line-strong bg-white px-3 py-2 font-mono text-[12px] font-semibold text-pine-900">
                {entry.formula}
              </div>
              <div className="mt-2.5 rounded-xl bg-saffron/10 px-3 py-2 text-[12.5px] leading-relaxed text-[#6b4600]">
                <span className="font-bold">Worked example: </span>
                {entry.example}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* FAQ & troubleshooting */}
      <section className="card p-5 sm:p-6" aria-labelledby="help-faq">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow inline-flex items-center gap-1.5">
              <CircleHelp className="h-3.5 w-3.5" /> FAQ & troubleshooting
            </p>
            <h2 id="help-faq" className="mt-1 text-lg font-semibold text-ink">
              Common issues and quick fixes
            </h2>
          </div>
          <label className="relative w-full sm:w-72">
            <span className="sr-only">Search FAQ</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search: header row, grams, expiry, 403…"
              className="field-input w-full pl-9"
            />
          </label>
        </div>
        <div className="mt-4 space-y-2">
          {filteredFaqs.length === 0 && (
            <p className="rounded-xl border border-line bg-paper/60 px-4 py-5 text-center text-sm text-ink-soft">
              No FAQ matches “{query}”. Try “import”, “yield”, “stock” or “role”.
            </p>
          )}
          {filteredFaqs.map((faq) => {
            const isOpen = openFaq === faq.id;
            return (
              <div key={faq.id} className="overflow-hidden rounded-xl border border-line bg-paper/50">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : faq.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-[13px] font-semibold text-ink hover:bg-paper-deep/60"
                >
                  <span>{faq.question}</span>
                  <span className={`text-ink-faint transition ${isOpen ? 'rotate-90' : ''}`} aria-hidden="true">
                    <ArrowRight className="h-4 w-4" />
                  </span>
                </button>
                {isOpen && (
                  <p className="border-t border-line px-4 py-3 text-[12.5px] leading-relaxed text-ink-soft">{faq.answer}</p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Feature index */}
      <section className="card p-5 sm:p-6" aria-labelledby="help-index">
        <p className="eyebrow inline-flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5" /> Feature index
        </p>
        <h2 id="help-index" className="mt-1 text-lg font-semibold text-ink">
          Jump to a screen and highlight the control
        </h2>
        <p className="mt-1 text-sm text-ink-soft">
          Every link opens the screen and flashes the key control for a few seconds.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {FEATURE_INDEX.map((feature) => {
            const allowed = !feature.permission || can(role, feature.permission);
            return (
              <button
                key={feature.id}
                type="button"
                disabled={!allowed}
                onClick={() => onNavigate(feature.view as HelpView, feature.target)}
                className={`group flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition ${
                  allowed
                    ? 'border-line bg-paper/60 hover:border-saffron hover:bg-white'
                    : 'cursor-not-allowed border-line bg-paper/30 opacity-60'
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-ink">{feature.label}</span>
                  <span className="mt-0.5 block text-[11.5px] leading-snug text-ink-soft">{feature.description}</span>
                  {!allowed && (
                    <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-paper-deep px-1.5 py-0.5 text-[10px] font-semibold text-ink-soft">
                      <Lock className="h-3 w-3" /> Restricted for your role
                    </span>
                  )}
                </span>
                {allowed && (
                  <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint transition group-hover:translate-x-0.5 group-hover:text-ink" />
                )}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
