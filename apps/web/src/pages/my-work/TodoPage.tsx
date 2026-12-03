// To-do: every task of yours that is not in a plan, in one place. Your own tasks and the ones your
// manager gave you ("Mine"), and, for managers, the ones you gave your people ("Given to others").
// Plan tasks stay in their plans; Home's "My work" still shows everything together.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, Inbox, Search } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { addDays, todayIso } from '../drafting/taskTiming';
import { assignedOutItems, backlogOf, BUCKET_LABELS, groupWork, toWorkItems, useAssignees, useMyWork, WorkItem } from './myWorkApi';
import { BacklogTile, mondayOf, QuickAdd, WeekStrip, WorkRow } from './MyWorkPlanner';

type Tab = 'mine' | 'given';
const LINKS = ['project', 'initiative', 'enquiry', 'design_book'] as const;
const LINK_LABELS: Record<typeof LINKS[number], string> = { project: 'Project', initiative: 'Initiative', enquiry: 'Enquiry', design_book: 'Design book' };

/** What a task is for, as a filter value ("project:<id>") and a label, or null when it is for nothing. */
const linkOf = (i: WorkItem) => {
  for (const k of LINKS) {
    const ref = i[k];
    if (ref) return { value: `${k}:${ref.id}`, label: `${LINK_LABELS[k]} · ${ref.code} ${ref.name}` };
  }
  return null;
};

export default function TodoPage() {
  const today = todayIso();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('show') === 'given' ? 'given' : 'mine';
  const [from, setFrom] = useState(() => mondayOf(today));
  const [search, setSearch] = useState('');
  const [linkFilter, setLinkFilter] = useState('');
  const [showDone, setShowDone] = useState(false);
  const work = useMyWork(from);
  const people = useAssignees();

  const mine = useMemo(() => work.data ? toWorkItems({ tasks: work.data.tasks }) : [], [work.data]);
  const given = useMemo(() => work.data ? assignedOutItems(work.data) : [], [work.data]);
  const manages = (people.data?.length ?? 0) > 1 || given.length > 0;
  const list = tab === 'given' && manages ? given : mine;

  const linkOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of list) { const l = linkOf(i); if (l) seen.set(l.value, l.label); }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list]);

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = list.filter(i => {
    if (linkFilter === 'none' ? linkOf(i) : linkFilter && linkOf(i)?.value !== linkFilter) return false;
    const text = [i.title, i.notes, i.assignee?.name, ...(i.people ?? []).map(p => p.name), i.set_by, linkOf(i)?.label].filter(Boolean).join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
  const groups = groupWork(shown, today);
  const filtered = words.length > 0 || !!linkFilter;
  const tabClass = (active: boolean) => `px-3 py-1.5 rounded-lg text-sm font-bold ${active ? 'bg-blue-600 text-white' : 'text-stone-600 hover:bg-stone-100'}`;
  const setTab = (t: Tab) => { setLinkFilter(''); setParams(t === 'given' ? { show: 'given' } : {}, { replace: true }); };

  return <div>
    <PageHeader crumbs={[{ label: 'To-do' }]} title="To-do"
      subtitle="Your tasks that are not in a plan: the ones you add yourself and the ones given to you. Each takes 1 h unless you change it, and books your week." />
    <div className="p-6 max-w-6xl mx-auto space-y-4">
      <WeekStrip weeks={work.data?.weeks ?? []} loading={work.isLoading} from={from} today={today}
        onShift={d => setFrom(addDays(from, d * 7))} onToday={() => setFrom(mondayOf(today))}
        backlog={work.data && <BacklogTile backlog={backlogOf(toWorkItems(work.data), today, work.data.weeks)} />} />

      <div className="flex flex-wrap items-center gap-2">
        {manages && <div className="flex gap-2" role="tablist" aria-label="Whose tasks">
          <button role="tab" aria-selected={tab === 'mine'} className={tabClass(tab === 'mine')} onClick={() => setTab('mine')}>
            Mine <span className="opacity-70 font-semibold">{mine.filter(i => i.status !== 'done').length}</span></button>
          <button role="tab" aria-selected={tab === 'given'} className={tabClass(tab === 'given')} onClick={() => setTab('given')}>
            Given to others <span className="opacity-70 font-semibold">{given.filter(i => i.status !== 'done').length}</span></button>
        </div>}
        <div className="relative ml-auto">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
          <input type="search" aria-label="Search tasks" placeholder={tab === 'given' ? 'Search tasks or people…' : 'Search tasks…'} value={search}
            onChange={e => setSearch(e.target.value)}
            className="border border-stone-200 rounded-lg pl-8 pr-2.5 py-1.5 text-sm bg-white w-56 focus:outline-none focus:ring-2 focus:ring-blue-600/30" />
        </div>
        <select aria-label="Filter by what the task is for" value={linkFilter} onChange={e => setLinkFilter(e.target.value)}
          className="border border-stone-200 rounded-lg px-2.5 py-1.5 text-sm bg-white max-w-[240px]">
          <option value="">For anything</option>
          {linkOptions.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          <option value="none">Not for anything</option>
        </select>
      </div>

      <div className="bg-white rounded-2xl border border-stone-200/70 shadow-sm">
        <QuickAdd />
        {work.isLoading ? <div className="p-5"><div className="h-24 skeleton rounded-lg" /></div>
          : work.isError ? <p className="p-5 text-sm text-rose-700">Your tasks could not be loaded. <button className="underline font-semibold" onClick={() => work.refetch()}>Try again</button></p>
          : !groups.length ? <div className="p-10 text-center text-sm text-stone-500 border-t border-stone-100">
              <Inbox className="mx-auto w-8 h-8 text-stone-300 mb-2" />
              {filtered ? 'No tasks match.' : tab === 'given' ? 'You have not given anyone a task yet. Pick a person in "Assign to" when you add one.' : 'Nothing to do. Add a task above.'}
            </div>
          : groups.map(g => {
              const collapsed = g.id === 'done' && !showDone;
              return <div key={g.id} className="border-t border-stone-100">
                <button type="button" onClick={() => g.id === 'done' && setShowDone(v => !v)}
                  className={`w-full flex items-center gap-2 px-5 pt-3 pb-1.5 text-[11px] font-bold uppercase tracking-[.12em] ${g.id === 'overdue' ? 'text-rose-600' : 'text-stone-500'} ${g.id === 'done' ? 'cursor-pointer' : 'cursor-default'}`}>
                  {g.id === 'done' && <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsed ? '-rotate-90' : ''}`} />}
                  {BUCKET_LABELS[g.id]} <span className="font-semibold text-stone-400">{g.items.length}</span>
                </button>
                {!collapsed && <ul>{g.items.map(i => <WorkRow key={i.key} item={i} today={today} />)}</ul>}
              </div>;
            })}
      </div>
    </div>
  </div>;
}
