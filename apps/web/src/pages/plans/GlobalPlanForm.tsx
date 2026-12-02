// Create or edit a plan with the global planner: links (project / design book / enquiry / none),
// optional team, who can see it, and who it is shared with.
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Search, X } from 'lucide-react';
import DraftingModal, { fieldInput, fieldLabel } from '../drafting/DraftingModal';
import {
  apiErrorMessage, Plan, PLAN_CATEGORIES, PLAN_CATEGORY_LABELS, PlanCategory, PLAN_STATUSES, PLAN_STATUS_LABELS, PLAN_VISIBILITIES, PLAN_VISIBILITY_LABELS, PlanStatus, PlanVisibility,
} from '../drafting/draftingApi';
import { GlobalPlanPayload, planToPayload, usePlannerOptions, useSaveGlobalPlan } from './plansApi';

type LinkKind = 'none' | 'project' | 'design_book' | 'enquiry' | 'initiative';

const linkKindOf = (f: GlobalPlanPayload): LinkKind =>
  f.initiative_id ? 'initiative' : f.design_book_id ? 'design_book' : f.enquiry_id ? 'enquiry' : f.project_id ? 'project' : 'none';

export default function GlobalPlanForm({ plan, defaults, onClose, onSaved }: {
  plan: Plan | null;
  /** Links preset when creating from a project, design book or enquiry page. */
  defaults?: Partial<GlobalPlanPayload>;
  onClose: () => void;
  onSaved?: (plan: Plan) => void;
}) {
  const options = usePlannerOptions();
  const save = useSaveGlobalPlan();
  const [form, setForm] = useState<GlobalPlanPayload>(() => planToPayload(plan, defaults));
  const [kind, setKind] = useState<LinkKind>(() => linkKindOf(planToPayload(plan, defaults)));
  const set = (patch: Partial<GlobalPlanPayload>) => setForm(f => ({ ...f, ...patch }));
  const o = options.data;

  const changeKind = (k: LinkKind) => {
    setKind(k);
    set({ project_id: null, design_book_id: null, enquiry_id: null, initiative_id: null });
  };

  // A project plan is called by its category ("Design plan"). Plans made before categories keep
  // their own title, which can still be changed.
  const isProjectPlan = kind === 'project';
  const ownTitle = !!plan && !(Object.values(PLAN_CATEGORY_LABELS) as string[]).includes(plan.name);
  const showName = !isProjectPlan || ownTitle;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProjectPlan && !form.category) return toast.error('Choose the kind of project plan');
    const name = isProjectPlan && !ownTitle ? PLAN_CATEGORY_LABELS[form.category!] : form.name.trim();
    if (!name) return toast.error('Plan name is required');
    if (kind !== 'none' && !(form.project_id || form.design_book_id || form.enquiry_id || form.initiative_id)) return toast.error('Choose what this plan is linked to, or pick "Nothing"');
    if (form.visibility === 'team' && !form.team_id) return toast.error('Pick a team, or choose another visibility');
    if (form.start_date && form.target_date && form.target_date < form.start_date) return toast.error('Target date cannot be before start date');
    try {
      const saved = await save.mutateAsync({ id: plan?.id, body: {
        ...form, name, category: isProjectPlan ? form.category : null, description: form.description?.trim() || null,
      } });
      toast.success(plan ? 'Plan updated' : 'Plan created');
      onSaved?.(saved);
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save plan'));
    }
  };

  const [who, setWho] = useState('');
  // Every word typed must appear in the name, in any order ("jo sm" finds "John Smith").
  const words = who.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (o?.people ?? []).filter(p => words.every(w => p.name.toLowerCase().includes(w)));

  const toggleMember = (id: string) =>
    set({ member_ids: form.member_ids.includes(id) ? form.member_ids.filter(m => m !== id) : [...form.member_ids, id] });

  return <DraftingModal title={plan ? `Edit plan ${plan.plan_code}` : 'New plan'}
    subtitle="A list of tasks with dates and people. Link it to a project, design book, enquiry or initiative, or keep it standalone."
    saving={save.isPending} submitLabel={plan ? 'Save plan' : 'Create plan'} onClose={onClose} onSubmit={submit}>
    {showName && <label className={`sm:col-span-2 ${fieldLabel}`}>Plan name<input required autoFocus value={form.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Site visit preparation" className={fieldInput} /></label>}

    <label className={fieldLabel}>Linked to<select value={kind} onChange={e => changeKind(e.target.value as LinkKind)} className={fieldInput}>
      <option value="none">Nothing (standalone)</option>
      <option value="project">A project</option>
      <option value="design_book">A design book</option>
      <option value="enquiry">An enquiry</option>
      <option value="initiative">An initiative (internal work)</option>
    </select></label>
    {kind === 'project' && <label className={fieldLabel}>Project<select value={form.project_id ?? ''} onChange={e => set({ project_id: e.target.value || null })} className={fieldInput}>
      <option value="">{options.isLoading ? 'Loading…' : 'Select project'}</option>
      {o?.projects.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
    </select></label>}
    {isProjectPlan && <label className={fieldLabel}>Kind of plan<select required autoFocus={!showName} aria-label="Kind of plan" value={form.category ?? ''}
      onChange={e => set({ category: (e.target.value || null) as PlanCategory | null })} className={fieldInput}>
      <option value="">Choose…</option>
      {PLAN_CATEGORIES.map(c => <option key={c} value={c}>{PLAN_CATEGORY_LABELS[c]}</option>)}
    </select>
      {!ownTitle && <span className="block mt-1 text-[11px] font-normal text-stone-400">The plan is named by its kind and listed under it on the project's Plans tab.</span>}
    </label>}
    {isProjectPlan && <div className="hidden sm:block" />}
    {kind === 'design_book' && <label className={fieldLabel}>Design book<select value={form.design_book_id ?? ''} onChange={e => set({ design_book_id: e.target.value || null, project_id: null })} className={fieldInput}>
      <option value="">{options.isLoading ? 'Loading…' : 'Select design book'}</option>
      {o?.design_books.map(b => <option key={b.id} value={b.id}>{b.code} · {b.title}</option>)}
    </select></label>}
    {kind === 'enquiry' && <label className={fieldLabel}>Enquiry<select value={form.enquiry_id ?? ''} onChange={e => set({ enquiry_id: e.target.value || null })} className={fieldInput}>
      <option value="">{options.isLoading ? 'Loading…' : 'Select enquiry'}</option>
      {o?.enquiries.map(q => <option key={q.id} value={q.id}>{q.number} · {q.title}</option>)}
    </select></label>}
    {kind === 'initiative' && <label className={fieldLabel}>Initiative<select value={form.initiative_id ?? ''} onChange={e => set({ initiative_id: e.target.value || null })} className={fieldInput}>
      <option value="">{options.isLoading ? 'Loading…' : 'Select initiative'}</option>
      {o?.initiatives?.map(i => <option key={i.id} value={i.id}>{i.code} · {i.title}</option>)}
    </select></label>}
    {kind === 'none' && <div />}

    <label className={fieldLabel}>Team (optional)<select value={form.team_id ?? ''} onChange={e => {
      const team_id = e.target.value || null;
      set({ team_id, visibility: !team_id && form.visibility === 'team' ? 'private' : form.visibility });
    }} className={fieldInput}>
      <option value="">No team (personal plan)</option>
      {o?.teams.map(t => <option key={t.id} value={t.id}>{t.name} · {t.department}</option>)}
    </select></label>
    <label className={fieldLabel}>Who can see it<select value={form.visibility} onChange={e => set({ visibility: e.target.value as PlanVisibility })} className={fieldInput}>
      {PLAN_VISIBILITIES.map(v => <option key={v} value={v} disabled={v === 'team' && !form.team_id}>{PLAN_VISIBILITY_LABELS[v]}</option>)}
    </select></label>

    <label className={fieldLabel}>Start date<input type="date" value={form.start_date ?? ''} onChange={e => set({ start_date: e.target.value || null })} className={fieldInput} /></label>
    <label className={fieldLabel}>Target date<input type="date" value={form.target_date ?? ''} min={form.start_date ?? undefined} onChange={e => set({ target_date: e.target.value || null })} className={fieldInput} /></label>
    <label className={fieldLabel}>Status<select value={form.status} onChange={e => set({ status: e.target.value as PlanStatus })} className={fieldInput}>
      {PLAN_STATUSES.map(s => <option key={s} value={s}>{PLAN_STATUS_LABELS[s]}</option>)}
    </select></label>
    <div />

    <fieldset className="sm:col-span-2">
      <legend className="text-xs font-bold text-stone-600 mb-1">Share with (they can see and edit it)</legend>
      {form.member_ids.length > 0 && <div aria-label="Shared with" className="flex flex-wrap gap-1.5 mb-1.5">
        {form.member_ids.map(id => {
          const name = o?.people.find(p => p.id === id)?.name ?? 'Someone';
          return <span key={id} className="inline-flex items-center gap-1 rounded-full bg-blue-50 text-blue-800 px-2 py-0.5 text-xs font-semibold">
            {name}<button type="button" aria-label={`Stop sharing with ${name}`} onClick={() => toggleMember(id)} className="hover:text-rose-700"><X className="w-3 h-3" /></button>
          </span>;
        })}
      </div>}
      <div className="relative mb-1.5">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
        <input type="search" aria-label="Find a person to share with" placeholder="Type a name to find someone…" value={who}
          onChange={e => setWho(e.target.value)}
          // Enter picks the only match (or the first) instead of submitting the plan.
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (matches[0]) { toggleMember(matches[0].id); setWho(''); } } }}
          className={`${fieldInput} !mt-0 pl-8`} />
      </div>
      <div className="max-h-36 overflow-y-auto border border-stone-200 rounded-lg p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
        {matches.map(p => <label key={p.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.member_ids.includes(p.id)} onChange={() => toggleMember(p.id)} /> {p.name}
        </label>)}
        {o && !matches.length && <p className="text-xs text-stone-400 sm:col-span-2">No one matches "{who}".</p>}
      </div>
    </fieldset>
    <label className={`sm:col-span-2 ${fieldLabel}`}>Description<textarea value={form.description ?? ''} onChange={e => set({ description: e.target.value })} rows={3} className={fieldInput} /></label>
  </DraftingModal>;
}
