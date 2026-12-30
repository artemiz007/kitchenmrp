import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CircleExclamationPoint,
  CornerDownRight,
  Layers,
  LoaderCircle,
  Plus,
  RotateCcw,
  Save,
  Trash,
  TriangleExclamationPoint,
  UtensilsCrossed,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { buildSubRecipeCosts, costDish, inputUomsForBase, type DishCosting } from '../lib/costing';
import { fmtMoney, fmtPct, fmtQtyUom } from '../lib/format';
import { actorFor, can } from '../lib/roles';
import {
  DISH_CATEGORY_SUGGESTIONS,
  SUB_OUTPUT_UOMS,
  type BootstrapData,
  type Dish,
  type InputUom,
  type RoleKey,
  type SubOutputUom,
  type SubRecipe,
} from '../lib/types';
import { Modal } from '../components/ui';
import { InfoTooltip } from '../components/InfoTooltip';
import {
  defaultLineUom,
  dishToDraft,
  emptyLine,
  newDishDraft,
  newSubDraft,
  subToDraft,
  summarizeDraft,
  validateDishDraft,
  validateSubDraft,
  type DishDraft,
  type DraftSummary,
  type RecipeDraft,
  type SubDraft,
} from './recipeDrafts';

interface RecipesPageProps {
  data: BootstrapData;
  onChanged: (message: string) => Promise<void>;
  role: RoleKey;
}

type Tab = 'dishes' | 'sub';

const LINE_ROW_GRID =
  'flex flex-wrap items-center gap-2 sm:grid sm:grid-cols-[minmax(0,1fr)_92px_78px_100px_34px] sm:gap-2';
const LINE_HEAD_GRID =
  'hidden gap-2 px-3 text-[10px] font-bold tracking-[0.12em] text-ink-faint uppercase sm:grid sm:grid-cols-[minmax(0,1fr)_92px_78px_100px_34px]';

function resyncDraft(prev: RecipeDraft, data: BootstrapData): RecipeDraft {
  if (prev.kind === 'dish') {
    if (prev.id === null) return prev;
    const found = data.dishes.find((dish) => dish.id === prev.id);
    if (found) return dishToDraft(found);
    return data.dishes[0] ? dishToDraft(data.dishes[0]) : newDishDraft(data.dishes);
  }
  if (prev.id === null) return prev;
  const found = data.subRecipes.find((sub) => sub.id === prev.id);
  if (found) return subToDraft(found);
  return data.subRecipes[0] ? subToDraft(data.subRecipes[0]) : newSubDraft(data.subRecipes);
}

interface ReadoutProps {
  label: string;
  value: string;
  tone?: 'ink' | 'good' | 'bad' | 'muted';
  hint?: string;
}

function Readout({ label, value, tone = 'ink', hint }: ReadoutProps) {
  const toneClass =
    tone === 'bad' ? 'text-tomato-dark' : tone === 'good' ? 'text-leaf-dark' : tone === 'muted' ? 'text-ink-faint' : 'text-ink';
  return (
    <div className="rounded-xl border border-line bg-paper/70 px-3.5 py-2.5">
      <p className="text-[10px] font-bold tracking-[0.14em] text-ink-faint uppercase">{label}</p>
      <p className={`mt-0.5 font-display text-[19px] leading-tight font-semibold tracking-tight tabular-nums ${toneClass}`}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[11px] leading-snug text-ink-soft">{hint}</p>}
    </div>
  );
}

export default function RecipesPage({ data, onChanged, role }: RecipesPageProps) {
  const canManage = can(role, 'recipes.manage');
  const [tab, setTab] = useState<Tab>('dishes');
  const [draft, setDraft] = useState<RecipeDraft>(() =>
    data.dishes[0] ? dishToDraft(data.dishes[0]) : newDishDraft(data.dishes),
  );
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const materialsById = useMemo(
    () => new Map(data.materials.map((material) => [material.id, material] as const)),
    [data.materials],
  );
  const subRecipesById = useMemo(
    () => new Map(data.subRecipes.map((sub) => [sub.id, sub] as const)),
    [data.subRecipes],
  );
  const subCosts = useMemo(() => buildSubRecipeCosts(data.subRecipes, materialsById), [data.subRecipes, materialsById]);

  const dishCostings = useMemo(() => {
    const map = new Map<number, DishCosting>();
    for (const dish of data.dishes) {
      map.set(dish.id, costDish(dish, 1, materialsById, subRecipesById, subCosts));
    }
    return map;
  }, [data.dishes, materialsById, subRecipesById, subCosts]);

  const subUsageById = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const dish of data.dishes) {
      const seen = new Set<number>();
      for (const item of dish.items) {
        if (item.sub_recipe_id === null || seen.has(item.sub_recipe_id)) continue;
        seen.add(item.sub_recipe_id);
        const label = `${dish.code} ${dish.name}`;
        const list = map.get(item.sub_recipe_id);
        if (list) list.push(label);
        else map.set(item.sub_recipe_id, [label]);
      }
    }
    return map;
  }, [data.dishes]);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(DISH_CATEGORY_SUGGESTIONS);
    for (const dish of data.dishes) if (dish.category) set.add(dish.category);
    return [...set];
  }, [data.dishes]);

  const summary = useMemo(() => summarizeDraft(draft, materialsById, subCosts), [draft, materialsById, subCosts]);

  // Keep the non-dirty draft in sync with fresh server data (prices, saved records).
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    if (dirtyRef.current) return;
    setDraft((prev) => resyncDraft(prev, data));
  }, [data]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  /* ---------------------------- draft editing --------------------------- */

  const clearErrors = (...keys: string[]) => {
    setErrors((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const key of keys) {
        if (key in next) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  const updateDraft = (updater: (prev: RecipeDraft) => RecipeDraft, clearKey?: string) => {
    setDraft((prev) => updater(prev));
    setDirty(true);
    if (clearKey) clearErrors(clearKey);
    setFormError(null);
  };

  const patchDish = (
    patch: Partial<Pick<DishDraft, 'code' | 'name' | 'category' | 'targetFC' | 'sellingPrice'>>,
    clearKey: string,
  ) => {
    updateDraft((prev) => (prev.kind === 'dish' ? { ...prev, ...patch } : prev), clearKey);
  };

  const patchSub = (
    patch: Partial<Pick<SubDraft, 'code' | 'name' | 'outputQty' | 'outputUom' | 'notes'>>,
    clearKey: string,
  ) => {
    updateDraft((prev) => (prev.kind === 'sub' ? { ...prev, ...patch } : prev), clearKey);
  };

  const addLine = (kind: 'material' | 'subrecipe') => {
    updateDraft((prev) => ({ ...prev, lines: [...prev.lines, emptyLine(kind, 'g')] }));
    clearErrors('lines');
  };

  const removeLine = (key: string) => {
    updateDraft((prev) => ({ ...prev, lines: prev.lines.filter((line) => line.key !== key) }));
    clearErrors(`line-${key}`);
  };

  const changeLineIngredient = (key: string, value: string) => {
    updateDraft(
      (prev) => ({
        ...prev,
        lines: prev.lines.map((line) => {
          if (line.key !== key) return line;
          if (value === '') return { ...line, refId: null };
          const separator = value.indexOf(':');
          const prefix = value.slice(0, separator);
          const refId = Number(value.slice(separator + 1));
          if (!Number.isFinite(refId)) return { ...line, refId: null };
          if (prefix === 's') {
            const sub = subRecipesById.get(refId);
            return { ...line, kind: 'subrecipe' as const, refId, uom: defaultLineUom(sub?.output_uom ?? 'kg') };
          }
          const material = materialsById.get(refId);
          return { ...line, kind: 'material' as const, refId, uom: defaultLineUom(material?.base_uom ?? 'kg') };
        }),
      }),
      `line-${key}`,
    );
  };

  const setLineQty = (key: string, value: string) => {
    updateDraft(
      (prev) => ({ ...prev, lines: prev.lines.map((line) => (line.key === key ? { ...line, qty: value } : line)) }),
      `line-${key}`,
    );
  };

  const setLineUom = (key: string, value: InputUom) => {
    updateDraft(
      (prev) => ({ ...prev, lines: prev.lines.map((line) => (line.key === key ? { ...line, uom: value } : line)) }),
      `line-${key}`,
    );
  };

  /* ------------------------- selection & navigation --------------------- */

  const confirmDiscard = () => !dirty || window.confirm('Discard your unsaved changes to the current recipe?');

  const resetMessages = () => {
    setErrors({});
    setFormError(null);
    setDeleteError(null);
  };

  const openDish = (dish: Dish) => {
    if (draft.kind === 'dish' && draft.id === dish.id) return;
    if (!confirmDiscard()) return;
    setTab('dishes');
    setDraft(dishToDraft(dish));
    setDirty(false);
    resetMessages();
  };

  const openSub = (sub: SubRecipe) => {
    if (draft.kind === 'sub' && draft.id === sub.id) return;
    if (!confirmDiscard()) return;
    setTab('sub');
    setDraft(subToDraft(sub));
    setDirty(false);
    resetMessages();
  };

  const startNew = () => {
    if (!confirmDiscard()) return;
    setDraft(tab === 'dishes' ? newDishDraft(data.dishes) : newSubDraft(data.subRecipes));
    setDirty(false);
    resetMessages();
  };

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    if (!confirmDiscard()) return;
    setTab(next);
    setDirty(false);
    resetMessages();
    if (next === 'dishes') {
      setDraft(data.dishes[0] ? dishToDraft(data.dishes[0]) : newDishDraft(data.dishes));
    } else {
      setDraft(data.subRecipes[0] ? subToDraft(data.subRecipes[0]) : newSubDraft(data.subRecipes));
    }
  };

  const discardChanges = () => {
    if (!dirty || saving) return;
    if (!window.confirm('Discard your unsaved changes to this recipe?')) return;
    if (draft.kind === 'dish') {
      setDraft(draft.id === null ? newDishDraft(data.dishes) : resyncDraft(draft, data));
    } else {
      setDraft(draft.id === null ? newSubDraft(data.subRecipes) : resyncDraft(draft, data));
    }
    setDirty(false);
    resetMessages();
  };

  /* ------------------------------ save/delete --------------------------- */

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setFormError(null);

    if (draft.kind === 'dish') {
      const { payload, errors: nextErrors } = validateDishDraft(draft, materialsById, subRecipesById);
      setErrors(nextErrors);
      if (!payload) {
        setFormError('Check the highlighted fields and try again.');
        return;
      }
      const isNew = draft.id === null;
      setSaving(true);
      try {
        const saved = isNew ? await api.createDish(payload) : await api.updateDish(draft.id as number, payload);
        setDraft(dishToDraft(saved));
        setDirty(false);
        setErrors({});
        await onChanged(
          isNew
            ? `${saved.name} created. It is ready on the costing dashboard.`
            : `${saved.name} updated. Costs recalculated.`,
        );
      } catch (error: unknown) {
        setFormError(errorMessage(error));
      } finally {
        setSaving(false);
      }
      return;
    }

    const { payload, errors: nextErrors } = validateSubDraft(draft, materialsById);
    setErrors(nextErrors);
    if (!payload) {
      setFormError('Check the highlighted fields and try again.');
      return;
    }
    const isNew = draft.id === null;
    setSaving(true);
    try {
      const saved = isNew ? await api.createSubRecipe(payload) : await api.updateSubRecipe(draft.id as number, payload);
      setDraft(subToDraft(saved));
      setDirty(false);
      setErrors({});
      await onChanged(
        isNew
          ? `${saved.name} created. Add it to a dish to use it.`
          : `${saved.name} updated. Dishes that use it are recalculated.`,
      );
    } catch (error: unknown) {
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const subUsage = draft.kind === 'sub' && draft.id !== null ? (subUsageById.get(draft.id) ?? []) : [];
  const deleteBlocked = draft.kind === 'sub' && subUsage.length > 0;

  const requestDelete = () => {
    if (draft.id === null || deleteBlocked) return;
    setDeleteError(null);
    setDeleteOpen(true);
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteOpen(false);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (draft.id === null || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const target = draft;
    try {
      if (target.kind === 'dish') {
        await api.deleteDish(target.id as number);
        const remaining = data.dishes.filter((dish) => dish.id !== target.id);
        setDraft(remaining[0] ? dishToDraft(remaining[0]) : newDishDraft(remaining));
        setDirty(false);
        resetMessages();
        setDeleteOpen(false);
        await onChanged(`${target.name} deleted. Its recipe lines are gone from the ledger.`);
      } else {
        await api.deleteSubRecipe(target.id as number);
        const remaining = data.subRecipes.filter((sub) => sub.id !== target.id);
        setDraft(remaining[0] ? subToDraft(remaining[0]) : newSubDraft(remaining));
        setDirty(false);
        resetMessages();
        setDeleteOpen(false);
        await onChanged(`${target.name} deleted from the sub-recipe book.`);
      }
    } catch (error: unknown) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  /* ------------------------------- choices ------------------------------ */

  const selectedMaterialIds = useMemo(() => {
    const set = new Set<number>();
    for (const line of draft.lines) {
      if (line.kind === 'material' && line.refId !== null) set.add(line.refId);
    }
    return set;
  }, [draft.lines]);

  const isSubDraft = draft.kind === 'sub';
  const materialChoices = useMemo(
    () =>
      data.materials.filter(
        (material) =>
          (material.is_active || selectedMaterialIds.has(material.id)) && (!isSubDraft || material.base_uom !== 'pcs'),
      ),
    [data.materials, selectedMaterialIds, isSubDraft],
  );

  /* ------------------------------ line rows ----------------------------- */

  const renderLines = (activeDraft: RecipeDraft, activeSummary: DraftSummary) => {
    const isDish = activeDraft.kind === 'dish';
    const costLabel = isDish ? 'Cost / tray' : 'Cost / batch';
    return (
      <section className="space-y-3 border-t border-dashed border-line pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="eyebrow">{isDish ? 'Recipe lines (per tray)' : 'Batch ingredients (one full batch)'}</h3>
          <p className="text-[11px] text-ink-faint">g and ml are converted to kg and L before costing.</p>
        </div>
        {errors.lines && (
          <p className="field-error" role="alert">
            {errors.lines}
          </p>
        )}
        <div className="space-y-2">
          <div className={LINE_HEAD_GRID}>
            <span>
              <InfoTooltip text="Pick a raw material, or a sub-recipe on a dish. Sub-recipe lines can only use raw materials, so circular references cannot be saved.">
                Ingredient
              </InfoTooltip>
            </span>
            <span className="text-right">
              <InfoTooltip text={isDish ? 'Edible quantity needed for one tray. Entered in the unit on the right.' : 'Quantity needed for one full batch of this sub-recipe.'}>
                Net qty
              </InfoTooltip>
            </span>
            <span>
              <InfoTooltip text="Recipe input unit: g, kg, ml, L or pcs. g and ml are converted to kg and L before costing.">
                Unit
              </InfoTooltip>
            </span>
            <span className="text-right">
              <InfoTooltip text="Line cost = gross quantity after edible yield × unit price (sub-recipes use their batch cost).">
                {costLabel} (AED)
              </InfoTooltip>
            </span>
            <span className="sr-only">Remove</span>
          </div>
          {activeDraft.lines.map((line, index) => {
            const estimate = activeSummary.lineEstimates[index];
            const lineCost = estimate ? estimate.costAed : null;
            const lineError = errors[`line-${line.key}`];
            const base =
              line.kind === 'material'
                ? (materialsById.get(line.refId ?? -1)?.base_uom ?? 'kg')
                : (subRecipesById.get(line.refId ?? -1)?.output_uom ?? 'kg');
            const uomChoices = inputUomsForBase(base);
            const selectValue = line.refId === null ? '' : `${line.kind === 'subrecipe' ? 's' : 'm'}:${line.refId}`;
            const position = index + 1;
            return (
              <div key={line.key} className="rounded-xl border border-line bg-white px-2.5 py-2">
                <div className={LINE_ROW_GRID}>
                  <div className="w-full min-w-0 sm:w-auto">
                    <select
                      aria-label={`Ingredient for line ${position}`}
                      value={selectValue}
                      onChange={(event) => changeLineIngredient(line.key, event.target.value)}
                      className={`field-input ${lineError ? 'field-input-error' : ''}`}
                    >
                      <option value="">— Choose ingredient —</option>
                      <optgroup label="Raw materials">
                        {materialChoices.map((material) => (
                          <option key={material.id} value={`m:${material.id}`}>
                            {material.item_code} — {material.name}
                            {material.is_active ? '' : ' (inactive)'}
                          </option>
                        ))}
                      </optgroup>
                      {isDish && (
                        <optgroup label="Sub-recipes">
                          {data.subRecipes.map((sub) => (
                            <option key={sub.id} value={`s:${sub.id}`}>
                              {sub.code} — {sub.name} ({fmtMoney(subCosts.get(sub.id)?.unitCostAed ?? 0)} AED/{sub.output_uom})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>
                  <input
                    aria-label={`Quantity for line ${position}`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    value={line.qty}
                    onChange={(event) => setLineQty(line.key, event.target.value)}
                    className={`field-input w-20 text-right tabular-nums sm:w-full ${lineError ? 'field-input-error' : ''}`}
                  />
                  <select
                    aria-label={`Unit for line ${position}`}
                    value={line.uom}
                    onChange={(event) => setLineUom(line.key, event.target.value as InputUom)}
                    className="field-input w-[68px] sm:w-full"
                  >
                    {uomChoices.map((uom) => (
                      <option key={uom} value={uom}>
                        {uom}
                      </option>
                    ))}
                  </select>
                  <span
                    className={`ml-auto text-right text-xs font-semibold tabular-nums sm:ml-0 ${
                      lineCost === null ? 'text-ink-faint' : 'text-ink'
                    }`}
                  >
                    {lineCost === null ? '—' : fmtMoney(lineCost)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeLine(line.key)}
                    className="btn btn-ghost btn-icon ml-auto text-ink-faint hover:bg-tomato-soft hover:text-tomato-dark sm:ml-0"
                    aria-label={`Remove line ${position}`}
                    title="Remove line"
                  >
                    <Trash className="h-4 w-4" />
                  </button>
                </div>
                {lineError && (
                  <p className="field-error mt-1.5" role="alert">
                    {lineError}
                  </p>
                )}
              </div>
            );
          })}
          {activeDraft.lines.length === 0 && (
            <p className="rounded-xl border border-dashed border-line-strong bg-paper/50 px-4 py-5 text-center text-xs text-ink-soft">
              No lines yet. Add a raw material{isDish ? ' or a sub-recipe' : ''} below.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => addLine('material')}>
            <Plus className="h-3.5 w-3.5" />
            Add raw material
          </button>
          {isDish && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => addLine('subrecipe')}>
              <Plus className="h-3.5 w-3.5" />
              Add sub-recipe
            </button>
          )}
          <span className="ml-auto text-xs text-ink-soft">
            {isDish ? 'Ingredient cost per tray' : 'Batch cost'}:{' '}
            <span className="font-display text-sm font-semibold text-ink tabular-nums">{fmtMoney(activeSummary.totalAed)} AED</span>
          </span>
        </div>
      </section>
    );
  };

  /* -------------------------------- render ------------------------------ */

  const isDish = draft.kind === 'dish';
  const editorTitle = draft.name.trim() || (isDish ? 'Untitled dish' : 'Untitled sub-recipe');
  const editorEyebrow = !canManage
    ? isDish
      ? 'View dish'
      : 'View sub-recipe'
    : isDish
      ? draft.id === null
        ? 'New dish'
        : 'Edit dish'
      : draft.id === null
        ? 'New sub-recipe'
        : 'Edit sub-recipe';
  const saveLabel = saving
    ? 'Saving…'
    : draft.id === null
      ? isDish
        ? 'Create dish'
        : 'Create sub-recipe'
      : 'Save changes';

  return (
    <>
      {!canManage && (
        <div className="mb-5 flex items-start gap-2 rounded-xl border border-harbor-line bg-harbor-soft px-4 py-2.5 text-[12.5px] text-harbor">
          <span className="font-semibold">{actorFor(role).role}:</span>
          <span>
            Read-only view of dishes, sub-recipes, formulas and live costs. Recipe and price edits need an Admin
            / Cost Controller.
          </span>
        </div>
      )}
      <section className="grid items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Recipe book */}
        <aside className="card overflow-hidden lg:sticky lg:top-6">
          <div className="border-b border-line p-2">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-paper p-1" role="group" aria-label="Recipe type">
              <button
                type="button"
                aria-pressed={tab === 'dishes'}
                onClick={() => switchTab('dishes')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                  tab === 'dishes' ? 'bg-white text-ink shadow-card' : 'text-ink-soft hover:text-ink'
                }`}
              >
                <UtensilsCrossed className="h-3.5 w-3.5" />
                Dishes
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    tab === 'dishes' ? 'bg-paper text-ink-soft' : 'bg-white/70 text-ink-faint'
                  }`}
                >
                  {data.dishes.length}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={tab === 'sub'}
                onClick={() => switchTab('sub')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                  tab === 'sub' ? 'bg-white text-ink shadow-card' : 'text-ink-soft hover:text-ink'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Sub-recipes
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    tab === 'sub' ? 'bg-paper text-ink-soft' : 'bg-white/70 text-ink-faint'
                  }`}
                >
                  {data.subRecipes.length}
                </span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
            <p className="eyebrow">{tab === 'dishes' ? 'Dish menu' : 'Batch book'}</p>
            {canManage && (
              <button type="button" className="btn btn-primary btn-sm" onClick={startNew}>
                <Plus className="h-3.5 w-3.5" />
                {tab === 'dishes' ? 'New dish' : 'New sub-recipe'}
              </button>
            )}
          </div>

          {tab === 'dishes' ? (
            <ul className="scroll-slim max-h-[540px] space-y-1 overflow-y-auto px-2 pb-3 xl:max-h-[640px]">
              {data.dishes.map((dish) => {
                const costing = dishCostings.get(dish.id);
                const active = draft.kind === 'dish' && draft.id === dish.id;
                const foodCostPct = costing?.foodCostPct ?? null;
                return (
                  <li key={dish.id}>
                    <button
                      type="button"
                      onClick={() => openDish(dish)}
                      aria-current={active ? 'true' : undefined}
                      className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
                        active
                          ? 'border-pine-900/25 bg-pine-900/[0.05] ring-1 ring-pine-900/10'
                          : 'border-transparent hover:bg-paper'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="code-chip">{dish.code}</span>
                        {costing?.overTarget ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-tomato-soft px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-tomato-dark ring-1 ring-tomato-line">
                            <TriangleExclamationPoint className="h-3 w-3 shrink-0" strokeWidth={2.4} />
                            Over target
                          </span>
                        ) : foodCostPct !== null ? (
                          <span className="text-[11px] font-semibold whitespace-nowrap text-ink-soft tabular-nums">
                            {fmtPct(foodCostPct)} FC
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1.5 truncate text-[13px] leading-snug font-semibold text-ink">{dish.name}</p>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11.5px] text-ink-soft">
                        <span className="tabular-nums">{fmtMoney(costing?.costPerTrayAed ?? 0)} AED / tray</span>
                        <span className="whitespace-nowrap">Target {fmtPct(dish.target_food_cost_pct)}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
              {data.dishes.length === 0 && (
                <li className="px-3 py-8 text-center text-xs text-ink-soft">
                  No dishes yet. Use &ldquo;New dish&rdquo; to build the first recipe.
                </li>
              )}
            </ul>
          ) : (
            <ul className="scroll-slim max-h-[540px] space-y-1 overflow-y-auto px-2 pb-3 xl:max-h-[640px]">
              {data.subRecipes.map((sub) => {
                const unitCost = subCosts.get(sub.id)?.unitCostAed ?? 0;
                const active = draft.kind === 'sub' && draft.id === sub.id;
                const usedIn = subUsageById.get(sub.id)?.length ?? 0;
                return (
                  <li key={sub.id}>
                    <button
                      type="button"
                      onClick={() => openSub(sub)}
                      aria-current={active ? 'true' : undefined}
                      className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
                        active
                          ? 'border-pine-900/25 bg-pine-900/[0.05] ring-1 ring-pine-900/10'
                          : 'border-transparent hover:bg-paper'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="code-chip">{sub.code}</span>
                        <span className="text-[11px] whitespace-nowrap text-ink-faint tabular-nums">
                          Yield {fmtQtyUom(sub.output_qty, sub.output_uom)}
                        </span>
                      </div>
                      <p className="mt-1.5 truncate text-[13px] leading-snug font-semibold text-ink">{sub.name}</p>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11.5px] text-ink-soft">
                        <span className="tabular-nums">
                          {fmtMoney(unitCost)} AED / {sub.output_uom}
                        </span>
                        <span className="whitespace-nowrap">
                          {usedIn > 0 ? `In ${usedIn} dish${usedIn === 1 ? '' : 'es'}` : 'Not linked yet'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
              {data.subRecipes.length === 0 && (
                <li className="px-3 py-8 text-center text-xs text-ink-soft">
                  No sub-recipes yet. Use &ldquo;New sub-recipe&rdquo; to write a batch recipe.
                </li>
              )}
            </ul>
          )}
        </aside>

        {/* Editor */}
        <form className="card min-w-0 overflow-hidden" onSubmit={handleSubmit} noValidate>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <p className="eyebrow">{editorEyebrow}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-semibold text-ink">{editorTitle}</h2>
                {dirty && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-saffron-soft px-2 py-0.5 text-[10px] font-bold tracking-wide text-saffron-dark uppercase ring-1 ring-saffron-line">
                    <span className="h-1.5 w-1.5 rounded-full bg-saffron" />
                    Unsaved changes
                  </span>
                )}
              </div>
            </div>
            {canManage && (
              <div className="flex items-center gap-2">
                {draft.id !== null && (
                  <button
                    type="button"
                    className="btn btn-danger-soft btn-sm"
                    onClick={requestDelete}
                    disabled={saving || deleteBlocked}
                    title={
                      deleteBlocked
                        ? `Used in ${subUsage.join(', ')}. Remove it from those dishes before deleting.`
                        : draft.kind === 'dish'
                          ? 'Delete this dish'
                          : 'Delete this sub-recipe'
                    }
                  >
                    <Trash className="h-3.5 w-3.5" />
                    Delete
                  </button>
                )}
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                  {saving ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  {saveLabel}
                </button>
              </div>
            )}
          </div>

          <fieldset disabled={!canManage} className="m-0 min-w-0 space-y-7 border-0 p-0 px-5 py-5 sm:px-6" data-tour="recipe-builder">
            {formError && (
              <div
                className="flex items-start gap-2 rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark"
                role="alert"
              >
                <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {!isDish && deleteBlocked && (
              <div className="flex items-start gap-2 rounded-xl border border-saffron-line bg-saffron-soft px-3.5 py-2.5 text-xs leading-relaxed font-medium text-saffron-dark">
                <TriangleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Used in {subUsage.join(', ')}. Remove it from those dishes before you delete this sub-recipe.
                </span>
              </div>
            )}

            {/* Identity */}
            <section className="space-y-4">
              <h3 className="eyebrow">Identity</h3>
              <div className="grid gap-4 sm:grid-cols-[150px_minmax(0,1fr)] lg:grid-cols-[150px_minmax(0,1fr)_220px]">
                <div>
                  <label className="field-label" htmlFor="recipe-code">
                    Code
                  </label>
                  <input
                    id="recipe-code"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={draft.code}
                    onChange={(event) => {
                      const value = event.target.value.toUpperCase();
                      if (draft.kind === 'dish') patchDish({ code: value }, 'code');
                      else patchSub({ code: value }, 'code');
                    }}
                    className={`field-input font-mono ${errors.code ? 'field-input-error' : ''}`}
                    aria-invalid={Boolean(errors.code)}
                  />
                  {errors.code && (
                    <p className="field-error" role="alert">
                      {errors.code}
                    </p>
                  )}
                </div>
                <div>
                  <label className="field-label" htmlFor="recipe-name">
                    Name
                  </label>
                  <input
                    id="recipe-name"
                    type="text"
                    autoComplete="off"
                    value={draft.name}
                    onChange={(event) => {
                      if (draft.kind === 'dish') patchDish({ name: event.target.value }, 'name');
                      else patchSub({ name: event.target.value }, 'name');
                    }}
                    className={`field-input ${errors.name ? 'field-input-error' : ''}`}
                    placeholder={isDish ? 'e.g. Chicken Shawarma Platter' : 'e.g. Garlic Toum Base'}
                    aria-invalid={Boolean(errors.name)}
                  />
                  {errors.name && (
                    <p className="field-error" role="alert">
                      {errors.name}
                    </p>
                  )}
                </div>
                {draft.kind === 'dish' && (
                  <div>
                    <label className="field-label" htmlFor="recipe-category">
                      Category
                    </label>
                    <input
                      id="recipe-category"
                      type="text"
                      autoComplete="off"
                      list="recipe-category-options"
                      value={draft.category}
                      onChange={(event) => patchDish({ category: event.target.value }, 'category')}
                      className={`field-input ${errors.category ? 'field-input-error' : ''}`}
                      placeholder="e.g. Rice & Biryani"
                      aria-invalid={Boolean(errors.category)}
                    />
                    <datalist id="recipe-category-options">
                      {categoryOptions.map((option) => (
                        <option key={option} value={option} />
                      ))}
                    </datalist>
                    {errors.category && (
                      <p className="field-error" role="alert">
                        {errors.category}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Pricing / output */}
            {draft.kind === 'dish' ? (
              <section className="space-y-4 border-t border-dashed border-line pt-6">
                <h3 className="eyebrow">Pricing &amp; target</h3>
                <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
                  <div>
                    <label className="field-label" htmlFor="dish-target">
                      Target food cost %
                    </label>
                    <div className="relative">
                      <input
                        id="dish-target"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        value={draft.targetFC}
                        onChange={(event) => patchDish({ targetFC: event.target.value }, 'targetFC')}
                        className={`field-input pr-8 tabular-nums ${errors.targetFC ? 'field-input-error' : ''}`}
                        aria-invalid={Boolean(errors.targetFC)}
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-bold text-ink-faint">
                        %
                      </span>
                    </div>
                    {errors.targetFC ? (
                      <p className="field-error" role="alert">
                        {errors.targetFC}
                      </p>
                    ) : (
                      <p className="field-hint">The costing dashboard flags the dish when food cost rises above this.</p>
                    )}
                  </div>
                  <div>
                    <label className="field-label" htmlFor="dish-price">
                      Selling price per tray (AED)
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-bold text-ink-faint">
                        AED
                      </span>
                      <input
                        id="dish-price"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        value={draft.sellingPrice}
                        onChange={(event) => patchDish({ sellingPrice: event.target.value }, 'sellingPrice')}
                        className={`field-input pl-11 tabular-nums ${errors.sellingPrice ? 'field-input-error' : ''}`}
                        placeholder="0.00"
                        aria-invalid={Boolean(errors.sellingPrice)}
                      />
                    </div>
                    {errors.sellingPrice ? (
                      <p className="field-error" role="alert">
                        {errors.sellingPrice}
                      </p>
                    ) : (
                      <p className="field-hint">Menu price for one full serving tray.</p>
                    )}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Readout
                    label="Cost per tray (live)"
                    value={`AED ${fmtMoney(summary.totalAed)}`}
                    hint="Gross demand × unit price, per tray."
                  />
                  <Readout
                    label="Food cost % vs target"
                    value={summary.foodCostPct === null ? '—' : fmtPct(summary.foodCostPct)}
                    tone={summary.foodCostPct === null ? 'muted' : summary.overTarget ? 'bad' : 'good'}
                    hint={
                      summary.foodCostPct === null
                        ? 'Enter a selling price to see food cost %.'
                        : summary.targetFoodCostPct === null
                          ? 'Set a target food cost % first.'
                          : summary.overTarget
                            ? `${(summary.foodCostPct - summary.targetFoodCostPct).toFixed(1)} pts over target (${fmtPct(summary.targetFoodCostPct)})`
                            : `${(summary.targetFoodCostPct - summary.foodCostPct).toFixed(1)} pts under target (${fmtPct(summary.targetFoodCostPct)})`
                    }
                  />
                  <Readout
                    label="Margin per tray (live)"
                    value={summary.marginPerTrayAed === null ? '—' : `AED ${fmtMoney(summary.marginPerTrayAed)}`}
                    tone={summary.marginPerTrayAed === null ? 'muted' : summary.marginPerTrayAed < 0 ? 'bad' : 'ink'}
                    hint="Selling price minus ingredient cost."
                  />
                </div>
              </section>
            ) : (
              <section className="space-y-4 border-t border-dashed border-line pt-6">
                <h3 className="eyebrow">Batch output</h3>
                <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
                  <div>
                    <label className="field-label" htmlFor="sub-output-qty">
                      Output quantity
                    </label>
                    <div className="relative">
                      <input
                        id="sub-output-qty"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        value={draft.outputQty}
                        onChange={(event) => patchSub({ outputQty: event.target.value }, 'outputQty')}
                        className={`field-input pr-20 tabular-nums ${errors.outputQty ? 'field-input-error' : ''}`}
                        aria-invalid={Boolean(errors.outputQty)}
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-bold text-ink-faint">
                        {draft.outputUom}
                      </span>
                    </div>
                    {errors.outputQty ? (
                      <p className="field-error" role="alert">
                        {errors.outputQty}
                      </p>
                    ) : (
                      <p className="field-hint">Finished batch weight or volume. Cooking loss is absorbed here.</p>
                    )}
                  </div>
                  <div>
                    <label className="field-label" htmlFor="sub-output-uom">
                      Output UOM
                    </label>
                    <select
                      id="sub-output-uom"
                      value={draft.outputUom}
                      onChange={(event) => patchSub({ outputUom: event.target.value as SubOutputUom }, 'outputUom')}
                      className="field-input"
                    >
                      {SUB_OUTPUT_UOMS.map((uom) => (
                        <option key={uom} value={uom}>
                          {uom}
                        </option>
                      ))}
                    </select>
                    <p className="field-hint">Sub-recipes are measured in kg or L.</p>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Readout
                    label="Batch cost (live)"
                    value={`AED ${fmtMoney(summary.totalAed)}`}
                    hint="All batch ingredients after edible yield."
                  />
                  <Readout
                    label="Unit cost (live)"
                    value={
                      summary.outputQty === null
                        ? '—'
                        : `AED ${fmtMoney(summary.unitCostAed)} / ${draft.outputUom}`
                    }
                    tone={summary.outputQty === null ? 'muted' : 'ink'}
                    hint={`Batch cost ÷ ${draft.outputQty || '0'} ${draft.outputUom} of output.`}
                  />
                  <Readout
                    label="Batch yields"
                    value={summary.outputQty === null ? '—' : fmtQtyUom(summary.outputQty, draft.outputUom)}
                    tone={summary.outputQty === null ? 'muted' : 'ink'}
                    hint="Dishes scale this yield up or down per tray."
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="sub-notes">
                    Notes <span className="font-medium normal-case">(optional)</span>
                  </label>
                  <textarea
                    id="sub-notes"
                    rows={2}
                    maxLength={500}
                    value={draft.notes}
                    onChange={(event) => patchSub({ notes: event.target.value }, 'notes')}
                    className={`field-input resize-y ${errors.notes ? 'field-input-error' : ''}`}
                    placeholder="Cooking method, holding time, shelf life…"
                    aria-invalid={Boolean(errors.notes)}
                  />
                  {errors.notes ? (
                    <p className="field-error" role="alert">
                      {errors.notes}
                    </p>
                  ) : (
                    <p className="field-hint">Shown under the sub-recipe on the costing dashboard.</p>
                  )}
                </div>
              </section>
            )}

            {renderLines(draft, summary)}
          </fieldset>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-paper/70 px-5 py-3.5">
            <p className="flex items-center gap-1.5 text-[11.5px] text-ink-soft">
              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
              {!canManage
                ? 'Read-only view. Recipe formulas and prices need an Admin / Cost Controller.'
                : isDish
                  ? 'Saving recalculates the tray costs and stock checks on the dashboard.'
                  : 'Saving recalculates every dish that uses this sub-recipe.'}
            </p>
            {canManage && (
              <div className="flex items-center gap-2">
                {dirty && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={discardChanges} disabled={saving}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Discard changes
                  </button>
                )}
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                  {saving ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  {saveLabel}
                </button>
              </div>
            )}
          </div>
        </form>
      </section>

      {deleteOpen && draft.id !== null && (
        <Modal
          title={`Delete ${editorTitle}?`}
          onClose={closeDelete}
          widthClass="max-w-md"
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={closeDelete} disabled={deleting}>
                Keep {isDish ? 'dish' : 'sub-recipe'}
              </button>
              <button type="button" className="btn btn-danger" onClick={confirmDelete} disabled={deleting}>
                {deleting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash className="h-4 w-4" />}
                {deleting ? 'Deleting…' : isDish ? 'Delete dish' : 'Delete sub-recipe'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-ink-soft">
            <span className="code-chip">{draft.code}</span>{' '}
            {isDish
              ? `and its saved recipe lines (${
                  data.dishes.find((dish) => dish.id === draft.id)?.items.length ?? 0
                }) will be removed for good. Raw materials and sub-recipes stay in the ledger.`
              : 'and its saved batch recipe will be removed for good.'}{' '}
            You cannot undo this.
          </p>
          {deleteError && (
            <div
              className="mt-4 flex items-start gap-2 rounded-xl border border-tomato-line bg-tomato-soft px-3.5 py-3 text-sm font-medium text-tomato-dark"
              role="alert"
            >
              <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
