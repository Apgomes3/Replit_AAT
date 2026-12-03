import { FormEvent, ReactNode, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight, Diamond, Inbox, Pencil, Plus, Repeat, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiErrorMessage } from '../drafting/draftingApi';
import { addDays, todayIso } from '../drafting/taskTiming';
import type { WorkloadWeek } from '../drafting/planningApi';
import {
  assignedOutItems, backlogOf, BUCKET_LABELS, Commitment, CommitmentKind, CommitmentPayload, describeCommitment, groupWork, toWorkItems, useAssignees, useDeleteCommitment,
  useDeletePersonalTask, useLinkOptions, useMyProjects, useMyWork, useSaveCommitment, useSavePersonalTask, useUpdatePlanTask, WEEKDAY_SHORT,
  WorkItem,
} from './myWorkApi';
import type { Backlog, TaskPerson, TaskSpan } from './myWorkApi';
import { useAuthStore } from '../../store/authStore';
import GoogleCalendarCard from './GoogleCalendarCard';
import { MonthCalendar, WeekCalendar } from './MyWorkCalendar';
import WorkForPicker from './WorkForPicker';
import DayLoadWarning from './DayLoadWarning';

type View = 'list' | 'week' | 'month';
const VIEW_KEY = 'my-work:view';
const savedView = (): View => { try { const v = localStorage.getItem(VIEW_KEY); return v === 'week' || v === 'month' ? v : 'list'; } catch { return 'list'; } };

export const mondayOf = (iso: string) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
const fmt = (iso: string | null) => iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
const input = 'border border-stone-200 rounded-lg px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/30';

/** The signed-in person's planner: their week, every task they have (plans and their own), and standing commitments. */
export default function MyWorkPlanner() {
  const today = todayIso();
  const [from, setFrom] = useState(() => mondayOf(today));
  const work = useMyWork(from);
  const items = useMemo(() => work.data ? toWorkItems(work.data) : [], [work.data]);
  const groups = useMemo(() => groupWork(items, today), [items, today]);
  const given = useMemo(() => work.data ? groupWork(assignedOutItems(work.data), today).flatMap(g => g.items) : [], [work.data, today]);
  const [showDone, setShowDone] = useState(false);
  const [showGiven, setShowGiven] = useState(false);
  const [showAllOpen, setShowAllOpen] = useState(false);
  const [view, setViewState] = useState<View>(savedView);
  const [month, setMonth] = useState(today);
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* per-browser convenience only */ } };
  const row = (i: WorkItem) => <WorkRow key={i.key} item={i} today={today} />;

  return <section aria-labelledby="my-work-title" className="mb-10 animate-fade-in-up">
    <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
      <div>
        <h2 id="my-work-title" className="text-lg font-bold text-stone-800">My work</h2>
        <p className="text-xs text-stone-500">Everything assigned to you across all plans, your own tasks and your regular commitments.
          {work.data && <> Calendar: {work.data.calendar_name}{work.data.capacity_pct < 100 ? ` at ${work.data.capacity_pct}%` : ''}.</>}</p>
      </div>
      <div className="flex items-center gap-3">
        <div role="tablist" aria-label="How to show my work" className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5">
          {(['list', 'week', 'month'] as const).map(v => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
            className={`px-3 py-1 rounded-md text-xs font-bold capitalize ${view === v ? 'bg-blue-600 text-white' : 'text-stone-600 hover:text-blue-600'}`}>{v}</button>)}
        </div>
        <Link to="/my-work" className="text-xs font-semibold text-blue-600 hover:underline">Waiting on me →</Link>
      </div>
    </div>

    <WeekStrip weeks={work.data?.weeks ?? []} loading={work.isLoading} from={from} today={today}
      onShift={d => setFrom(addDays(from, d * 7))} onToday={() => setFrom(mondayOf(today))}
      backlog={work.data && <BacklogTile backlog={backlogOf(items, today, work.data.weeks)} linkTo="/todo" />} />

    {view !== 'list' ? <div className="mt-4 space-y-5">
      <div className="bg-white rounded-2xl border border-stone-200/70 shadow-sm">
        <QuickAdd />
        <div className="border-t border-stone-100">
          {work.isError ? <p className="p-5 text-sm text-rose-700">Your work could not be loaded. <button className="underline font-semibold" onClick={() => work.refetch()}>Try again</button></p>
            : view === 'week' ? <WeekCalendar from={from} items={items} commitments={work.data?.commitments ?? []} days={work.data?.weeks[0]?.days ?? []}
                onShift={d => setFrom(addDays(from, d * 7))} onToday={() => setFrom(mondayOf(today))} renderRow={row} />
            : <MonthCalendar month={month} items={items} onMonth={setMonth} onPickWeek={m => { setFrom(m); setView('week'); }} renderRow={row} />}
        </div>
      </div>
      <div className="grid md:grid-cols-2 gap-5">
        <Commitments list={work.data?.commitments ?? []} />
        <GoogleCalendarCard from={from} />
      </div>
    </div> :
    <div className="grid lg:grid-cols-[1fr_320px] gap-5 mt-4">
      <div className="bg-white rounded-2xl border border-stone-200/70 shadow-sm">
        <QuickAdd />
        {work.isLoading ? <div className="p-5"><div className="h-24 skeleton rounded-lg" /></div>
          : work.isError ? <p className="p-5 text-sm text-rose-700">Your work could not be loaded. <button className="underline font-semibold" onClick={() => work.refetch()}>Try again</button></p>
          : !groups.length && !given.length ? <div className="p-10 text-center text-sm text-stone-500"><Inbox className="mx-auto w-8 h-8 text-stone-300 mb-2" />Nothing assigned to you yet. Add a task above.</div>
          : <>
            {/* Streamlined: the first few open tasks, most urgent first; the rest on request. */}
            {(() => {
              const open = groups.filter(g => g.id !== 'done');
              const total = open.reduce((n, g) => n + g.items.length, 0);
              let budget = showAllOpen ? Infinity : HOME_LIMIT;
              return <>
                {open.map(g => {
                  const items = g.items.slice(0, budget);
                  budget -= items.length;
                  if (!items.length) return null;
                  return <div key={g.id} className="border-t border-stone-100">
                    <div className={`px-5 pt-3 pb-1.5 text-[11px] font-bold uppercase tracking-[.12em] ${g.id === 'overdue' ? 'text-rose-600' : 'text-stone-500'}`}>
                      {BUCKET_LABELS[g.id]} <span className="font-semibold text-stone-400">{g.items.length}</span>
                    </div>
                    <ul>{items.map(i => <WorkRow key={i.key} item={i} today={today} />)}</ul>
                  </div>;
                })}
                {!total && <p className="border-t border-stone-100 px-5 py-4 text-sm text-stone-500">Nothing open. Add a task above.</p>}
                {total > HOME_LIMIT && <button type="button" onClick={() => setShowAllOpen(v => !v)}
                  className="w-full border-t border-stone-100 px-5 py-2 text-left text-xs font-bold text-blue-600 hover:bg-stone-50">
                  {showAllOpen ? 'Show less' : `Show ${total - HOME_LIMIT} more`}
                </button>}
              </>;
            })()}
            <FoldedSection label="Done recently" items={groups.find(g => g.id === 'done')?.items ?? []} open={showDone} onToggle={() => setShowDone(v => !v)} today={today} />
            <FoldedSection label="Given to others" items={given} open={showGiven} onToggle={() => setShowGiven(v => !v)} today={today} />
            <Link to="/todo" className="block border-t border-stone-100 px-5 py-2.5 text-xs font-semibold text-stone-500 hover:text-blue-600">All your tasks in To-do →</Link>
          </>}
      </div>
      <div className="space-y-5 self-start">
        <Commitments list={work.data?.commitments ?? []} />
        <GoogleCalendarCard from={from} />
      </div>
    </div>}
  </section>;
}

/** How many tasks a section shows on Home before "Show more". */
const HOME_LIMIT = 4;

/** A closed-by-default section on Home (done, given to others): its count, then up to four tasks, then the rest on request. */
function FoldedSection({ label, items, open, onToggle, today }: { label: string; items: WorkItem[]; open: boolean; onToggle: () => void; today: string }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return <div className="border-t border-stone-100">
    <button type="button" aria-expanded={open} onClick={onToggle}
      className="w-full flex items-center gap-2 px-5 py-2.5 text-[11px] font-bold uppercase tracking-[.12em] text-stone-500 hover:text-stone-700">
      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
      {label} <span className="font-semibold text-stone-400">{items.length}</span>
    </button>
    {open && <>
      <ul aria-label={label}>{(all ? items : items.slice(0, HOME_LIMIT)).map(i => <WorkRow key={i.key} item={i} today={today} />)}</ul>
      {items.length > HOME_LIMIT && <button type="button" onClick={() => setAll(v => !v)} className="px-5 pb-2.5 text-xs font-bold text-blue-600 hover:underline">
        {all ? 'Show less' : `Show ${items.length - HOME_LIMIT} more`}</button>}
    </>}
  </div>;
}

const hrs = (h: number) => `${Math.round(h * 10) / 10} h`;

/** Work not yet framed into the weeks: undated and overdue tasks, as estimated hours and weeks of work. */
export function BacklogTile({ backlog, linkTo }: { backlog: Backlog; linkTo?: string }) {
  const { hours, undated, overdue, plan_undated, weeks } = backlog;
  const parts = [
    undated.count ? `${undated.count} with no date (${hrs(undated.hours)})` : '',
    overdue.count ? `${overdue.count} overdue (${hrs(overdue.hours)} left)` : '',
    plan_undated ? `${plan_undated} plan task${plan_undated === 1 ? '' : 's'} with no dates (not estimated)` : '',
  ].filter(Boolean);
  const tone = overdue.count ? 'text-rose-700' : 'text-stone-500';
  const body = <>
    <div className="text-[10px] font-bold uppercase tracking-[.1em] text-stone-500">Backlog</div>
    <div className="text-sm font-bold text-stone-800 tabular-nums">{hrs(hours)}
      {weeks !== null && hours > 0 && <span className="font-normal text-stone-500"> · ≈ {weeks < 0.1 ? '<0.1' : weeks} wk</span>}</div>
    <div className={`text-[11px] truncate ${tone}`}>
      {parts.length ? [undated.count && `${undated.count} undated`, overdue.count && `${overdue.count} overdue`, plan_undated && `${plan_undated} plan`].filter(Boolean).join(' · ') : 'Nothing waiting for a date'}
    </div>
  </>;
  const title = parts.length
    ? `Not in the weeks yet: ${parts.join('; ')}. Hours are what is left after progress; give them dates to plan them.`
    : 'Every open task has a date in the plan.';
  const cls = 'block rounded-xl border border-dashed border-stone-300 bg-stone-50/60 px-3 py-2';
  return linkTo ? <Link to={linkTo} title={title} aria-label={`Backlog ${hrs(hours)}. ${title}`} className={`${cls} hover:border-blue-600/50`}>{body}</Link>
    : <div title={title} aria-label={`Backlog ${hrs(hours)}. ${title}`} className={cls}>{body}</div>;
}

export function WeekStrip({ weeks, loading, from, today, onShift, onToday, backlog }: {
  weeks: WorkloadWeek[]; loading: boolean; from: string; today: string; onShift: (d: number) => void; onToday: () => void;
  /** Shown as a fifth tile after the weeks. */
  backlog?: ReactNode;
}) {
  const thisMonday = mondayOf(today);
  return <div className="flex items-stretch gap-2">
    <button aria-label="Earlier weeks" onClick={() => onShift(-1)} className="px-2 rounded-xl border border-stone-200 bg-white text-stone-500 hover:text-blue-600"><ChevronLeft className="w-4 h-4" /></button>
    <div className={`flex-1 grid grid-cols-2 ${backlog ? 'md:grid-cols-5' : 'md:grid-cols-4'} gap-2`}>
      {loading ? [0, 1, 2, 3].map(i => <div key={i} className="h-16 skeleton rounded-xl" />)
        : weeks.map(w => {
            const pct = w.capacity ? w.booked / w.capacity : w.booked ? 2 : 0;
            const tone = pct > 1.0001 ? 'bg-rose-500' : pct >= 0.9 ? 'bg-amber-500' : 'bg-blue-600';
            return <div key={w.week_start} className={`rounded-xl border bg-white px-3 py-2 ${w.week_start === thisMonday ? 'border-blue-600/50' : 'border-stone-200'}`}>
              <div className="text-[10px] font-bold uppercase tracking-[.1em] text-stone-500">{w.week_start === thisMonday ? 'This week' : `Week of ${fmt(w.week_start)}`}</div>
              <div className="text-sm font-bold text-stone-800 tabular-nums">{Math.round(w.booked)} <span className="font-normal text-stone-500">/ {Math.round(w.capacity)} h</span>
                {w.leave > 0 && <span className="ml-1 text-[11px] font-normal text-amber-700">· {Math.round(w.leave)} h leave</span>}</div>
              <div className="mt-1 h-1.5 rounded-full bg-stone-100 overflow-hidden"><div className={`h-full ${tone}`} style={{ width: `${Math.min(100, Math.round(pct * 100))}%` }} /></div>
            </div>;
          })}
      {!loading && backlog}
    </div>
    <div className="flex flex-col gap-1">
      <button aria-label="Later weeks" onClick={() => onShift(1)} className="flex-1 px-2 rounded-xl border border-stone-200 bg-white text-stone-500 hover:text-blue-600"><ChevronRight className="w-4 h-4" /></button>
      {from !== thisMonday && <button onClick={onToday} className="px-2 py-1 rounded-lg border border-stone-200 bg-white text-[10px] font-bold">Today</button>}
    </div>
  </div>;
}

function ProjectSelect({ value, onChange, label = 'Project' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const projects = useMyProjects();
  return <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} className={`${input} max-w-[200px]`}>
    <option value="">No project</option>
    {(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
  </select>;
}

const workForValue = (item: Pick<WorkItem, 'project' | 'initiative' | 'enquiry' | 'design_book'>) =>
  item.initiative ? `i:${item.initiative.id}` : item.enquiry ? `e:${item.enquiry.id}` : item.design_book ? `d:${item.design_book.id}`
    : item.project ? `p:${item.project.id}` : '';
const workForBody = (v: string) => {
  const [kind, id] = v.includes(':') ? v.split(':') : ['', ''];
  return {
    project_id: kind === 'p' ? id : null, initiative_id: kind === 'i' ? id : null,
    enquiry_id: kind === 'e' ? id : null, design_book_id: kind === 'd' ? id : null,
  };
};

/** The people a task is for as ids, lead first; [] means just me. */
const isJustMe = (ids: string[], myId: string | undefined) => !ids.length || (ids.length === 1 && ids[0] === myId);

/**
 * Who a task is for: any number of people I manage, and/or me, as chips (the first leads). Type a
 * name and the matches pop up; Enter adds the first. Hidden when there is no one else to choose.
 * value [] = just me. `known` names people already on the task who are not in my list.
 */
function PeopleSelect({ value, onChange, known = [] }: { value: string[]; onChange: (ids: string[]) => void; known?: TaskPerson[] }) {
  const people = useAssignees();
  const list = people.data ?? [];
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const myId = list.find(p => p.is_me)?.id;
  if (list.length < 2 && isJustMe(value, myId)) return null;
  const chosen = value.length ? value : myId ? [myId] : [];
  const nameOf = (id: string) => id === myId ? 'Me' : list.find(p => p.id === id)?.name ?? known.find(p => p.id === id)?.name ?? 'Someone';
  const words = (text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const matches = list.filter(p => !chosen.includes(p.id) && words.every(w => (p.is_me ? `me ${p.name}` : p.name).toLowerCase().includes(w))).slice(0, 8);
  // Adding someone to a task that is just mine gives it to them; anyone after that joins them.
  // To stay on it too, add Me back from the list.
  const add = (p: typeof list[number]) => { onChange(isJustMe(chosen, myId) && !p.is_me ? [p.id] : [...chosen, p.id]); setText(''); setActive(0); };
  const remove = (id: string) => onChange(chosen.filter(x => x !== id));

  return <div className="relative flex flex-wrap items-center gap-1" role="group" aria-label="People on this task">
    {chosen.map((id, i) => <span key={id} title={i === 0 && chosen.length > 1 ? 'Leads the task' : undefined}
      className={`inline-flex items-center gap-1 rounded-full pl-2 pr-1 py-0.5 text-xs font-semibold ${id === myId ? 'bg-stone-100 text-stone-700' : 'bg-violet-50 text-violet-700'}`}>
      {nameOf(id)}
      {chosen.length > 1 && <button type="button" aria-label={`Remove ${nameOf(id)}`} onClick={() => remove(id)} className="rounded-full p-0.5 hover:bg-white/80"><X className="w-3 h-3" /></button>}
    </span>)}
    <input role="combobox" aria-label="Add a person" aria-expanded={text !== null} aria-controls={listId} title="Add someone to the task"
      value={text ?? ''} placeholder="+ person"
      onFocus={() => { setText(''); setActive(0); }}
      onChange={e => { setText(e.target.value); setActive(0); }}
      onBlur={() => setText(null)}
      onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, matches.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
        else if (e.key === 'Enter' && text !== null) { e.preventDefault(); if (matches[active]) add(matches[active]); }
        else if (e.key === 'Backspace' && !text && chosen.length > 1) remove(chosen[chosen.length - 1]!);
        else if (e.key === 'Escape') { setText(null); (e.target as HTMLInputElement).blur(); }
      }}
      className={`${input} w-24`} />
    {text !== null && <ul id={listId} role="listbox" className="absolute left-0 top-full z-20 mt-1 w-56 max-h-64 overflow-y-auto rounded-lg border border-stone-200 bg-white shadow-lg py-1">
      {matches.map((p, i) => <li key={p.id} role="option" aria-selected={i === active}
        // mousedown, not click: picking happens before the input loses focus and closes the list.
        onMouseDown={e => { e.preventDefault(); add(p); }} onMouseEnter={() => setActive(i)}
        className={`px-3 py-1.5 text-sm cursor-pointer ${i === active ? 'bg-blue-50 text-blue-800' : 'text-stone-700'}`}>
        {p.is_me ? <><span className="font-semibold">Me</span> <span className="text-stone-400">({p.name})</span></> : p.name}
      </li>)}
      {!matches.length && <li className="px-3 py-1.5 text-xs text-stone-400">{list.length < 2 ? 'There is no one else you can add.' : 'No one else you manage matches.'}</li>}
    </ul>}
  </div>;
}

/** "Given to Alex" / "Given to Alex and Sam" / "Shared with Alex" for a toast. */
function givenToast(ids: string[], myId: string | undefined, nameOf: (id: string) => string): string | null {
  const others = ids.filter(id => id !== myId).map(nameOf);
  if (!others.length) return null;
  const names = others.length === 1 ? others[0] : `${others.slice(0, -1).join(', ')} and ${others[others.length - 1]}`;
  return ids.includes(myId ?? '') ? `Shared with ${names}` : `Given to ${names}`;
}

/** A day-load warning for each person on the task. */
function PeopleDayLoad({ ids, myId, nameOf, task, replacingFor, replacing, className }: {
  ids: string[]; myId: string | undefined; nameOf: (id: string) => string; task: TaskSpan;
  /** People the task already books, so its saved hours are not counted twice for them. */
  replacingFor?: string[]; replacing?: TaskSpan; className: string;
}) {
  const list = ids.length ? ids : [myId ?? ''];
  return <>{list.map(id => <DayLoadWarning key={id || 'me'} className={className}
    userId={id === myId ? '' : id} who={id && id !== myId ? nameOf(id) : undefined} task={task}
    replacing={replacingFor?.includes(id) || (!id && replacingFor?.includes(myId ?? '')) ? replacing : undefined} />)}</>;
}

export function QuickAdd() {
  const save = useSavePersonalTask();
  const people = useAssignees();
  const myId = people.data?.find(p => p.is_me)?.id;
  const nameOf = (id: string) => people.data?.find(p => p.id === id)?.name ?? 'them';
  const blank = { title: '', work_for: '', start_date: '', due_date: '', planned_hours: '1', start_time: '', all_day: false, user_ids: [] as string[] };
  const [f, setF] = useState(blank);
  const [more, setMore] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return;
    if (f.start_date && f.due_date && f.due_date < f.start_date) return toast.error('The due date cannot be before the start date');
    try {
      await save.mutateAsync({ body: {
        title: f.title.trim(), ...workForBody(f.work_for), start_date: f.start_date || null, due_date: f.due_date || null,
        planned_hours: !f.all_day && f.planned_hours ? Number(f.planned_hours) : null, start_time: !f.all_day && f.start_time ? f.start_time : null, all_day: f.all_day,
        ...(isJustMe(f.user_ids, myId) ? {} : { user_ids: f.user_ids }),
      } });
      const msg = givenToast(f.user_ids, myId, nameOf);
      if (msg) toast.success(msg);
      setF({ ...blank, work_for: f.work_for });
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not add the task')); }
  };
  return <form onSubmit={submit} className="p-4 flex flex-wrap items-center gap-2">
    <Plus className="w-4 h-4 text-blue-600" />
    <input aria-label="New task" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Add a task… (Enter to save)"
      className="flex-1 min-w-[200px] text-sm px-2 py-1.5 rounded-lg focus:outline-none focus:bg-stone-50" />
    <WorkForPicker value={f.work_for} onChange={v => setF({ ...f, work_for: v })} />
    <PeopleSelect value={f.user_ids} onChange={v => setF({ ...f, user_ids: v })} />
    <input aria-label="Due date" type="date" value={f.due_date} onChange={e => setF({ ...f, due_date: e.target.value })} className={input} />
    {!f.all_day && <label className="text-xs text-stone-500 flex items-center gap-1" title="How long it takes (1 h unless you change it)">
      <input aria-label="Planned hours" type="number" min={0.5} step={0.5} value={f.planned_hours} onChange={e => setF({ ...f, planned_hours: e.target.value })} className={`${input} w-16`} /> h</label>}
    <button type="button" onClick={() => setMore(v => !v)} className="text-xs font-semibold text-stone-500 hover:text-blue-600">{more ? 'Less' : 'More'}</button>
    <button disabled={save.isPending || !f.title.trim()} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-bold disabled:opacity-50">Add</button>
    <PeopleDayLoad className="basis-full ml-6" ids={f.user_ids} myId={myId} nameOf={nameOf}
      task={{ start_date: f.start_date || null, due_date: f.due_date || null, hours: Number(f.planned_hours) || 1, all_day: f.all_day }} />
    {more && <div className="basis-full flex flex-wrap items-center gap-2 pl-6">
      <label className="text-xs text-stone-500 flex items-center gap-1">Start<input aria-label="Start date" type="date" value={f.start_date} max={f.due_date || undefined} onChange={e => setF({ ...f, start_date: e.target.value })} className={input} /></label>
      <label className="text-xs text-stone-500 flex items-center gap-1"><input aria-label="All day" type="checkbox" checked={f.all_day} onChange={e => setF({ ...f, all_day: e.target.checked })} /> All day</label>
      {!f.all_day && <>
        <label className="text-xs text-stone-500 flex items-center gap-1">At<input aria-label="Start time" type="time" value={f.start_time} onChange={e => setF({ ...f, start_time: e.target.value })} className={input} /></label>
      </>}
      <span className="text-[11px] text-stone-400">{f.all_day
        ? 'All day books your whole working day on each day from start to due.'
        : "Every task takes 1 h unless you change it. The hours are spread over the working days from start to due and show in the week. A time puts it in order in that day's calendar list."}</span>
    </div>}
  </form>;
}

export function WorkRow({ item, today }: { item: WorkItem; today: string }) {
  const savePlan = useUpdatePlanTask();
  const saveOwn = useSavePersonalTask();
  const remove = useDeletePersonalTask();
  const [editing, setEditing] = useState(false);
  const myId = useAuthStore(s => s.user?.id);
  const done = item.status === 'done';
  const late = !done && !!item.due_date && item.due_date < today;
  /** Everyone else on a shared task of mine. */
  const withOthers = (item.people ?? []).filter(p => p.id !== myId).map(p => p.name);
  /** The others on a shared task may work on it, but only the lead or whoever added it can delete it. */
  const canDelete = !item.people?.length || item.people[0]!.id === myId || item.created_by === myId || !!item.assignee;

  const update = async (body: { status?: WorkItem['status']; progress_pct?: number }) => {
    try {
      if (item.kind === 'plan') await savePlan.mutateAsync({ id: item.id, body });
      else await saveOwn.mutateAsync({ id: item.id, body });
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not update the task')); }
  };

  if (editing && item.kind === 'task') return <li className="px-5 py-2 border-t border-stone-50"><EditOwnTask item={item} onClose={() => setEditing(false)} /></li>;

  return <li className="group flex items-center gap-3 px-5 py-2 hover:bg-stone-50/70">
    <button aria-label={done ? `Reopen ${item.title}` : `Mark ${item.title} done`} onClick={() => update({ status: done ? 'in_progress' : 'done' })}
      className={`w-5 h-5 shrink-0 rounded-full border flex items-center justify-center ${done ? 'bg-blue-600 border-blue-600 text-white' : 'border-stone-300 hover:border-blue-600'}`}>
      {done && <Check className="w-3 h-3" />}
    </button>
    <div className="flex-1 min-w-0">
      <div className={`text-sm truncate ${done ? 'line-through text-stone-400' : 'text-stone-800 font-medium'}`}>
        {item.is_milestone && <Diamond className="inline w-3 h-3 mr-1 -mt-0.5 text-blue-600" aria-label="Milestone" />}{item.title}
      </div>
      <div className="text-[11px] text-stone-500 truncate">
        {item.plan ? <Link to={`/drafting/plans/${item.plan.id}`} className="hover:text-blue-600">{item.plan.code}</Link>
          : item.assignee ? <span className="text-violet-700 font-semibold">For {item.assignee.name}</span>
          : <>
            {item.set_by ? <span className="text-blue-700 font-semibold">From {item.set_by}</span> : !withOthers.length && <span>Own task</span>}
            {withOthers.length > 0 && <>{item.set_by && ' · '}<span className="text-violet-700 font-semibold" title={item.people!.map(p => p.name).join(', ')}>With {withOthers.join(', ')}</span></>}
          </>}
        {item.project && <> · <Link to={`/projects/${item.project.id}`} className="hover:text-blue-600"><span className="font-mono">{item.project.code}</span> {item.project.name}</Link></>}
        {item.initiative && <> · <Link to={`/initiatives/${item.initiative.id}`} className="hover:text-blue-600"><span className="font-mono">{item.initiative.code}</span> {item.initiative.name}</Link></>}
        {item.enquiry && <> · <Link to={`/enquiries/${item.enquiry.id}`} className="hover:text-blue-600"><span className="font-mono">{item.enquiry.code}</span> {item.enquiry.name}</Link></>}
        {item.design_book && <> · <Link to={`/design-books/${item.design_book.id}`} className="hover:text-blue-600"><span className="font-mono">{item.design_book.code}</span> {item.design_book.name}</Link></>}
        {item.all_day ? <> · all day</> : item.start_time ? <> · {item.start_time}</> : null}
        {item.planned_hours ? <> · {item.planned_hours} h</> : null}
      </div>
    </div>
    <select aria-label={`Progress of ${item.title}`} value={Math.round(item.progress_pct / 10) * 10} disabled={done}
      onChange={e => { const v = Number(e.target.value); update(v === 100 ? { status: 'done', progress_pct: 100 } : { progress_pct: v, ...(item.status === 'not_started' && v > 0 ? { status: 'in_progress' } : {}) }); }}
      className="text-xs border border-stone-200 rounded-md px-1 py-0.5 bg-white text-stone-600 disabled:opacity-50">
      {Array.from({ length: 11 }, (_, i) => i * 10).map(v => <option key={v} value={v}>{v}%</option>)}
    </select>
    <div className={`w-28 text-right text-xs tabular-nums ${late ? 'text-rose-600 font-semibold' : 'text-stone-500'}`}>
      {item.start_date && item.due_date && item.start_date !== item.due_date ? `${fmt(item.start_date)} – ${fmt(item.due_date)}` : fmt(item.due_date ?? item.start_date) || '—'}
    </div>
    <div className="w-12 flex justify-end gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
      {item.kind === 'task' && <>
        <button aria-label={`Edit ${item.title}`} onClick={() => setEditing(true)} className="p-1 text-stone-400 hover:text-blue-600"><Pencil className="w-3.5 h-3.5" /></button>
        {canDelete && <button aria-label={`Delete ${item.title}`} onClick={() => { if (window.confirm(`Delete "${item.title}"?`)) remove.mutateAsync(item.id).catch(err => toast.error(apiErrorMessage(err, 'Could not delete'))); }}
          className="p-1 text-stone-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>}
      </>}
    </div>
  </li>;
}

function EditOwnTask({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const save = useSavePersonalTask();
  const people = useAssignees();
  const myId = useAuthStore(s => s.user?.id);
  const nameOf = (id: string) => people.data?.find(p => p.id === id)?.name ?? item.people?.find(p => p.id === id)?.name ?? 'them';
  /** Everyone on it now, lead first ([] = just me, as on older data without people). */
  const onIt = (item.people ?? []).map(p => p.id);
  const before = isJustMe(onIt, myId) ? [] : onIt;
  /** Only the lead, or whoever added it, changes who it is for; the others just see the names. */
  const mayMove = !onIt.length || onIt[0] === myId || item.created_by === myId || !!item.assignee;
  const [f, setF] = useState({
    title: item.title, notes: item.notes ?? '', work_for: workForValue(item), start_date: item.start_date ?? '',
    due_date: item.due_date ?? '', planned_hours: String(item.planned_hours ?? 1), start_time: item.start_time ?? '', all_day: !!item.all_day,
    user_ids: before,
  });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return toast.error('Title is required');
    if (f.start_date && f.due_date && f.due_date < f.start_date) return toast.error('The due date cannot be before the start date');
    const moved = f.user_ids.join() !== before.join();
    try {
      await save.mutateAsync({ id: item.id, body: {
        title: f.title.trim(), notes: f.notes.trim() || null, ...workForBody(f.work_for), start_date: f.start_date || null,
        due_date: f.due_date || null, planned_hours: !f.all_day && f.planned_hours ? Number(f.planned_hours) : null,
        start_time: !f.all_day && f.start_time ? f.start_time : null, all_day: f.all_day,
        ...(moved && myId ? { user_ids: f.user_ids.length ? f.user_ids : [myId] } : {}),
      } });
      if (moved) toast.success(givenToast(f.user_ids, myId, nameOf) ?? 'Back on your list');
      onClose();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save the task')); }
  };
  return <form onSubmit={submit} className="flex flex-wrap items-center gap-2 py-1">
    <input aria-label="Title" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} className={`${input} flex-1 min-w-[200px]`} />
    <WorkForPicker value={f.work_for} onChange={v => setF({ ...f, work_for: v })} />
    {mayMove ? <PeopleSelect value={f.user_ids} onChange={v => setF({ ...f, user_ids: v })} known={item.people} />
      : <span className="text-xs text-violet-700 font-semibold" title="Only the lead, or whoever added the task, can change who it is for">
        With {(item.people ?? []).filter(p => p.id !== myId).map(p => p.name).join(', ')}</span>}
    <input aria-label="Start date" type="date" value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value })} className={input} />
    <input aria-label="Due date" type="date" value={f.due_date} onChange={e => setF({ ...f, due_date: e.target.value })} className={input} />
    <label className="text-xs text-stone-500 flex items-center gap-1"><input aria-label="All day" type="checkbox" checked={f.all_day} onChange={e => setF({ ...f, all_day: e.target.checked })} /> All day</label>
    {!f.all_day && <>
      <input aria-label="Start time" type="time" title="Start time (optional)" value={f.start_time} onChange={e => setF({ ...f, start_time: e.target.value })} className={input} />
      <input aria-label="Planned hours" type="number" min={0.5} step={0.5} placeholder="h" value={f.planned_hours} onChange={e => setF({ ...f, planned_hours: e.target.value })} className={`${input} w-20`} />
    </>}
    <input aria-label="Notes" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} placeholder="Notes" className={`${input} basis-full`} />
    <PeopleDayLoad className="basis-full" ids={f.user_ids} myId={myId} nameOf={nameOf}
      task={{ start_date: f.start_date || null, due_date: f.due_date || null, hours: Number(f.planned_hours) || 1, all_day: f.all_day }}
      // Someone newly added has none of its hours on their days yet.
      replacingFor={onIt.length ? onIt : myId ? [myId] : []}
      replacing={{ start_date: item.start_date, due_date: item.due_date, hours: item.planned_hours ?? 1, all_day: !!item.all_day }} />
    <button disabled={save.isPending} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-bold">Save</button>
    <button type="button" onClick={onClose} className="px-2 py-1.5 text-sm text-stone-500">Cancel</button>
  </form>;
}

// ---------- standing commitments ----------

const KIND_LABELS: Record<CommitmentKind, string> = { meeting: 'Meeting', role: 'Role / share of time', other: 'Other' };

function Commitments({ list }: { list: Commitment[] }) {
  const remove = useDeleteCommitment();
  const [form, setForm] = useState<Commitment | 'new' | null>(null);
  return <aside className="bg-white rounded-2xl border border-stone-200/70 shadow-sm p-4 self-start">
    <div className="flex items-center justify-between">
      <h3 className="text-sm font-bold text-stone-800 flex items-center gap-1.5"><Repeat className="w-4 h-4 text-blue-600" /> Regular commitments{list.length > 0 && <span className="text-xs font-normal text-stone-400">({list.length})</span>}</h3>
      {form === null && <button onClick={() => setForm('new')} className="text-xs font-semibold text-blue-600 inline-flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Add</button>}
    </div>
    <p className="text-[11px] text-stone-500 mt-1">Meetings and roles that take part of your time every week. They count in your booked hours.</p>
    {form !== null && <CommitmentForm initial={form === 'new' ? null : form} onClose={() => setForm(null)} />}
    {/* Three rows show; the rest scroll, so the card keeps its size as the list grows. */}
    <ul aria-label="Regular commitments list" className="mt-3 space-y-2 max-h-[11.75rem] overflow-y-auto overscroll-contain pr-1">
      {list.map(c => <li key={c.id} className="group rounded-lg border border-stone-100 px-3 py-2">
        <div className="flex items-start gap-2">
          <CalendarClock className="w-4 h-4 mt-0.5 text-stone-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-stone-800 truncate">{c.title}</div>
            <div className="text-[11px] text-stone-500">{describeCommitment(c)} · {c.end_date ? `until ${fmt(c.end_date)}` : 'ongoing'}{c.project ? ` · ${c.project.code}` : ''}{c.set_by && <span className="text-blue-700 font-semibold"> · From {c.set_by}</span>}</div>
          </div>
          <div className="flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <button aria-label={`Edit ${c.title}`} onClick={() => setForm(c)} className="p-1 text-stone-400 hover:text-blue-600"><Pencil className="w-3.5 h-3.5" /></button>
            <button aria-label={`Delete ${c.title}`} onClick={() => { if (window.confirm(`Delete "${c.title}"?`)) remove.mutateAsync(c.id).catch(err => toast.error(apiErrorMessage(err, 'Could not delete'))); }}
              className="p-1 text-stone-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        </div>
      </li>)}
      {!list.length && form === null && <li className="text-xs text-stone-400">None yet. For example: weekly team meeting, Monday 1 h; or Business development, 40% of time.</li>}
    </ul>
  </aside>;
}

function CommitmentForm({ initial, onClose }: { initial: Commitment | null; onClose: () => void }) {
  const save = useSaveCommitment();
  const [f, setF] = useState({
    title: initial?.title ?? '', kind: initial?.kind ?? 'meeting' as CommitmentKind,
    byShare: !!initial?.capacity_pct, weekdays: initial?.weekdays ?? [0], hours: String(initial?.hours_per_day ?? 1),
    pct: String(initial?.capacity_pct ?? 20), start_date: initial?.start_date ?? todayIso(), end_date: initial?.end_date ?? '',
    project_id: initial?.project?.id ?? '', start_time: initial?.start_time ?? '', all_day: !!initial?.all_day,
  });
  const toggleDay = (d: number) => setF({ ...f, weekdays: f.weekdays.includes(d) ? f.weekdays.filter(x => x !== d) : [...f.weekdays, d].sort() });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return toast.error('Give it a name');
    if (!f.byShare && !f.weekdays.length) return toast.error('Pick at least one day');
    const body: CommitmentPayload = {
      title: f.title.trim(), kind: f.kind, start_date: f.start_date, end_date: f.end_date || null, project_id: f.project_id || null,
      weekdays: f.byShare ? null : f.weekdays, hours_per_day: f.byShare || f.all_day ? null : Number(f.hours), capacity_pct: f.byShare ? Number(f.pct) : null,
      start_time: f.byShare || f.all_day ? null : f.start_time || null, all_day: !f.byShare && f.all_day,
    };
    try { await save.mutateAsync({ id: initial?.id, body }); onClose(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not save')); }
  };
  return <form onSubmit={submit} className="mt-3 space-y-2 rounded-lg bg-stone-50 p-3">
    <div className="flex items-center gap-2">
      <input aria-label="Name" required value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="e.g. Weekly team meeting" className={`${input} flex-1`} />
      <button type="button" aria-label="Close" onClick={onClose} className="p-1 text-stone-400"><X className="w-4 h-4" /></button>
    </div>
    <select aria-label="Type" value={f.kind} onChange={e => { const kind = e.target.value as CommitmentKind; setF({ ...f, kind, byShare: kind === 'role' ? true : f.byShare }); }} className={`${input} w-full`}>
      {(Object.keys(KIND_LABELS) as CommitmentKind[]).map(k => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
    </select>
    <div className="flex gap-3 text-xs">
      <label className="flex items-center gap-1"><input type="radio" checked={!f.byShare} onChange={() => setF({ ...f, byShare: false })} /> Hours on set days</label>
      <label className="flex items-center gap-1"><input type="radio" checked={f.byShare} onChange={() => setF({ ...f, byShare: true })} /> Share of my time</label>
    </div>
    {f.byShare
      ? <label className="text-xs text-stone-600 flex items-center gap-1"><input aria-label="Share of time" type="number" min={1} max={100} value={f.pct} onChange={e => setF({ ...f, pct: e.target.value })} className={`${input} w-20`} /> % of my working time</label>
      : <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Days">
            {WEEKDAY_SHORT.map((d, i) => <button type="button" key={d} aria-pressed={f.weekdays.includes(i)} onClick={() => toggleDay(i)}
              className={`px-2 py-0.5 rounded-md text-xs border ${f.weekdays.includes(i) ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-stone-200 text-stone-600'}`}>{d}</button>)}
          </div>
          <label className="text-xs text-stone-600 flex items-center gap-1"><input aria-label="All day" type="checkbox" checked={f.all_day} onChange={e => setF({ ...f, all_day: e.target.checked })} /> All day <span className="text-stone-400">(books the whole working day)</span></label>
          {!f.all_day && <>
          <label className="text-xs text-stone-600 flex items-center gap-1"><input aria-label="Hours each day" type="number" min={0.25} max={24} step={0.25} value={f.hours} onChange={e => setF({ ...f, hours: e.target.value })} className={`${input} w-20`} /> hours each day</label>
          <label className="text-xs text-stone-600 flex items-center gap-1">Starts at<input aria-label="Starts at" type="time" value={f.start_time} onChange={e => setF({ ...f, start_time: e.target.value })} className={input} /> <span className="text-stone-400">(optional)</span></label>
          </>}
        </div>}
    <div className="flex items-center gap-1 text-xs text-stone-600">
      <input aria-label="From" type="date" required value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value })} className={input} />
      <span>to</span>
      <input aria-label="Until (empty = ongoing)" type="date" value={f.end_date} min={f.start_date} onChange={e => setF({ ...f, end_date: e.target.value })} className={input} />
    </div>
    <ProjectSelect value={f.project_id} onChange={v => setF({ ...f, project_id: v })} label="Project (optional)" />
    <button disabled={save.isPending} className="w-full px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-bold">{initial ? 'Save' : 'Add commitment'}</button>
  </form>;
}
