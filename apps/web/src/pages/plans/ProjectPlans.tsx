// The Plans tab of a project: its plans grouped by category (global, design, engineering,
// procurement, other), with plans made before categories under "Not categorised".
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Plan, PLAN_CATEGORIES, PLAN_CATEGORY_LABELS, PlanCategory } from '../drafting/draftingApi';
import GlobalPlanForm from './GlobalPlanForm';
import PlanList from './PlanList';
import { usePlannerPlans } from './plansApi';

type Section = { key: PlanCategory | 'none'; label: string; plans: Plan[] };

export function groupPlansByCategory(plans: Plan[]): Section[] {
  const sections: Section[] = PLAN_CATEGORIES.map(c => ({ key: c, label: `${PLAN_CATEGORY_LABELS[c]}s`, plans: plans.filter(p => p.category === c) }));
  const loose = plans.filter(p => !p.category);
  return loose.length ? [...sections, { key: 'none', label: 'Not categorised', plans: loose }] : sections;
}

export default function ProjectPlans({ projectId }: { projectId: string }) {
  const plans = usePlannerPlans({ project_id: projectId });
  const navigate = useNavigate();
  const [adding, setAdding] = useState<PlanCategory | null | undefined>(undefined);

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-stone-500 flex-1">The plans for this project, by kind. Each one is named by its kind; open it to plan its tasks.</p>
      <button onClick={() => setAdding(null)} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-sm font-bold">
        <Plus className="w-4 h-4" /> New plan
      </button>
    </div>
    {plans.isError ? <div className="p-6 text-sm text-rose-700">Plans could not be loaded. <button className="underline font-bold" onClick={() => plans.refetch()}>Try again</button></div>
      : plans.isLoading ? <div className="space-y-2">{[1, 2].map(i => <div key={i} className="h-12 skeleton rounded-xl" />)}</div>
      : groupPlansByCategory(plans.data ?? []).map(s => <section key={s.key} aria-label={s.label}>
          <div className="flex items-center gap-2 mb-2">
            <h4 className="text-xs font-bold uppercase tracking-[.12em] text-stone-500">{s.label}</h4>
            <span className="text-xs font-semibold text-stone-400">{s.plans.length}</span>
            {s.key !== 'none' && <button onClick={() => setAdding(s.key as PlanCategory)} aria-label={`Add a ${PLAN_CATEGORY_LABELS[s.key as PlanCategory].toLowerCase()}`}
              className="ml-auto inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:underline"><Plus className="w-3.5 h-3.5" /> Add</button>}
          </div>
          {s.plans.length
            ? <PlanList compact hideNew showLink={false} plans={s.plans} loading={false} emptyText="" defaults={{ project_id: projectId }} />
            : <p className="text-xs text-stone-400 border border-dashed border-stone-200 rounded-lg px-4 py-3">No {PLAN_CATEGORY_LABELS[s.key as PlanCategory].toLowerCase()} yet.</p>}
        </section>)}
    {adding !== undefined && <GlobalPlanForm plan={null} defaults={{ project_id: projectId, category: adding }}
      onClose={() => setAdding(undefined)} onSaved={saved => navigate(`/plans/${saved.id}`)} />}
  </div>;
}
