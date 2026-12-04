// Typed data access for My Work (mirrors apps/api/src/modules/planning/myWork.ts) and the pure
// grouping used by the planner.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import type { WorkloadWeek } from '../drafting/planningApi';
import { addDays } from '../drafting/taskTiming';

export type WorkStatus = 'not_started' | 'in_progress' | 'review' | 'done';
export type ProjectRef = { id: string; code: string; name: string } | null;

export type MyPlanTask = {
  id: string; title: string; status: WorkStatus; progress_pct: number; is_milestone: boolean; allocation_pct: number;
  start_date: string | null; due_date: string | null; plan: { id: string; code: string; name: string }; project: ProjectRef;
};
export type PersonalTask = {
  id: string; title: string; notes: string | null; status: WorkStatus; progress_pct: number;
  start_date: string | null; due_date: string | null; planned_hours: number | null; project: ProjectRef; initiative?: ProjectRef;
  enquiry?: ProjectRef; design_book?: ProjectRef;
  /** Time of day (HH:MM) it starts on its first day, or null. */
  start_time?: string | null;
  /** Takes the whole working day on each day it covers. */
  all_day?: boolean;
  /** Who added it, when that was their manager rather than themselves. */
  set_by?: string | null;
  created_by?: string | null;
  /** Everyone it is for, the lead first. */
  people?: TaskPerson[];
};
export type TaskPerson = { id: string; name: string };
export type CommitmentKind = 'meeting' | 'role' | 'other';
export type Commitment = {
  id: string; title: string; kind: CommitmentKind; weekdays: number[] | null; hours_per_day: number | null;
  capacity_pct: number | null; start_date: string; end_date: string | null; project: ProjectRef;
  /** Time of day (HH:MM) a weekday commitment starts, or null. */
  start_time?: string | null;
  /** Takes the whole working day on its weekdays. */
  all_day?: boolean;
  set_by?: string | null;
};
export type MyWork = {
  from: string; calendar_name: string; capacity_pct: number; weeks: WorkloadWeek[];
  plan_tasks: MyPlanTask[]; tasks: PersonalTask[]; commitments: Commitment[];
  /** Tasks I gave to someone else. */
  assigned_out?: Array<PersonalTask & { assignee_id: string; assignee_name: string }>;
};

export type PersonalTaskPayload = Partial<{
  /** Whose task it is: the signed-in person (default) or someone they manage. */
  user_id: string;
  /** Everyone it is for (the first leads): the signed-in person and/or people they manage. */
  user_ids: string[];
  title: string; notes: string | null; project_id: string | null; initiative_id: string | null; enquiry_id: string | null;
  design_book_id: string | null; status: WorkStatus; progress_pct: number;
  start_date: string | null; due_date: string | null; planned_hours: number | null; start_time: string | null; all_day: boolean;
}>;
export type CommitmentPayload = {
  title: string; kind: CommitmentKind; start_date: string; end_date: string | null; project_id: string | null;
  weekdays: number[] | null; hours_per_day: number | null; capacity_pct: number | null; start_time: string | null; all_day: boolean;
};

const KEY = ['my-work'] as const;

export const useMyWork = (from: string, weeks = 4) => useQuery({
  queryKey: [...KEY, from, weeks],
  queryFn: () => api.get('/my-work', { params: { from, weeks } }).then(r => r.data as MyWork),
});

export const useMyProjects = () => useQuery({
  queryKey: [...KEY, 'projects'], staleTime: 60_000,
  queryFn: () => api.get('/my-work/projects').then(r => r.data.data as Array<{ id: string; code: string; name: string }>),
});

/** Initiatives a task can be booked to: approved, running or on hold. */
export const useMyInitiatives = () => useQuery({
  queryKey: [...KEY, 'initiatives'], staleTime: 60_000,
  queryFn: () => api.get('/initiatives').then(r => (r.data.data as Array<{ id: string; code: string; title: string; stage: string }>)
    .filter(i => ['approved', 'in_progress', 'on_hold'].includes(i.stage)).map(i => ({ id: i.id, code: i.code, name: i.title }))),
  retry: false,
});

export type Assignee = { id: string; name: string; is_me: boolean };
/** Who I can give a task to: me first, then the people I manage. */
export const useAssignees = () => useQuery({
  queryKey: [...KEY, 'assignees'], staleTime: 60_000, retry: false,
  queryFn: () => api.get('/my-work/assignees').then(r => r.data.data as Assignee[]),
});

export type DayLoad = { date: string; capacity: number; booked: number; leave: number };
/** Hours booked and available per day for me ('' or my id) or someone I manage, from–to. */
export const useDayLoad = (userId: string, from: string | null, to: string | null) => useQuery({
  queryKey: [...KEY, 'day-load', userId, from, to], enabled: !!from && !!to && from <= to, staleTime: 15_000, retry: false,
  queryFn: () => api.get('/my-work/day-load', { params: { ...(userId ? { user_id: userId } : {}), from, to } }).then(r => r.data.days as DayLoad[]),
});

export type TaskSpan = { start_date: string | null; due_date: string | null; hours: number; all_day: boolean };
export type Overload = { date: string; capacity: number; total: number };

/**
 * Days a task would push over what the person can work. Its hours spread evenly over the working
 * days from start to due (as the workload books them); an all-day task takes the whole day.
 * `replacing` is the same task as saved now, so its current hours are not counted twice.
 */
export function overloadedDays(days: DayLoad[], task: TaskSpan, replacing?: TaskSpan): Overload[] {
  const share = (t: TaskSpan | undefined, day: DayLoad): number => {
    if (!t) return 0;
    const start = t.start_date ?? t.due_date;
    const due = t.due_date ?? t.start_date;
    if (!start || !due || day.date < start || day.date > due || day.capacity + day.leave <= 0) return 0;
    if (t.all_day) return day.capacity;
    const working = days.filter(d => d.date >= start && d.date <= due && d.capacity + d.leave > 0).length;
    return working ? t.hours / working : 0;
  };
  return days
    .map(d => ({ date: d.date, capacity: d.capacity, total: Math.round((d.booked - share(replacing, d) + share(task, d)) * 10) / 10, adds: share(task, d) }))
    .filter(d => d.adds > 0 && d.total > d.capacity + 0.05)
    .map(({ date, capacity, total }) => ({ date, capacity, total }));
}

export type Backlog = {
  /** Estimated hours still to do on work that is not booked in the coming weeks. */
  hours: number;
  /** Open tasks with no dates, and their remaining hours. */
  undated: { count: number; hours: number };
  /** Open tasks (own and plan) whose due date has passed: their hours sat on past days, so they are still to find room for. */
  overdue: { count: number; hours: number };
  /** Plan tasks with no dates: they have no hours of their own, so they are counted, not estimated. */
  plan_undated: number;
  /** The backlog in weeks of this person's usual capacity, or null when they have none. */
  weeks: number | null;
};

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** Working days from start to end (inclusive), on the given weekdays; capped at about two years. */
function workingDaysBetween(start: string, end: string, workdays: Set<number>): number {
  let n = 0;
  for (let d = start, i = 0; d <= end && i < 750; d = addDays(d, 1), i++) if (workdays.has(weekdayOf(d))) n += 1;
  return n;
}

/**
 * Work not framed into the week plan: tasks with no dates, and open tasks past their due date.
 * Own tasks count their hours still to do (planned hours less the progress made); an all-day task
 * counts one usual working day. An overdue plan task counts what it booked: each working day of its
 * dates at its allocation, less the progress made. Plan tasks with no dates have no hours, so they are
 * counted, not estimated. Dated tasks ahead are already booked in the weeks, so they are left out.
 */
export function backlogOf(items: WorkItem[], today: string, weeks: WorkloadWeek[] = []): Backlog {
  weeks = weeks ?? [];
  const days = weeks.flatMap(w => w.days ?? []).filter(d => d.capacity > 0);
  const dayHours = days.length ? days.reduce((s, d) => s + d.capacity, 0) / days.length : 8;
  // The weekdays this person works, from the weeks shown (Monday to Friday when there are none).
  const workdays = new Set(days.length ? days.map(d => weekdayOf(d.date)) : [1, 2, 3, 4, 5]);
  const fullWeeks = weeks.filter(w => w.capacity > 0);
  const weekHours = fullWeeks.length ? fullWeeks.reduce((s, w) => s + w.capacity, 0) / fullWeeks.length : 0;
  const share = (i: WorkItem) => 1 - Math.min(100, Math.max(0, i.progress_pct)) / 100;
  const left = (i: WorkItem) => {
    if (i.kind === 'plan') {
      const start = i.start_date ?? i.due_date!, end = i.due_date ?? i.start_date!;
      return workingDaysBetween(start, end, workdays) * dayHours * ((i.allocation_pct ?? 100) / 100) * share(i);
    }
    return (i.all_day ? dayHours : i.planned_hours ?? 1) * share(i);
  };
  const out: Backlog = { hours: 0, undated: { count: 0, hours: 0 }, overdue: { count: 0, hours: 0 }, plan_undated: 0, weeks: null };
  for (const i of items) {
    if (i.status === 'done') continue;
    const undated = !i.start_date && !i.due_date;
    // Its last booked day (due date, or start date alone) has passed.
    const end = i.due_date ?? i.start_date;
    const overdue = !!end && end < today;
    if (i.kind === 'plan' && undated) { out.plan_undated += 1; continue; }
    const bucket = undated ? out.undated : overdue ? out.overdue : null;
    if (!bucket) continue;
    bucket.count += 1;
    bucket.hours += left(i);
  }
  const round = (h: number) => Math.round(h * 10) / 10;
  out.undated.hours = round(out.undated.hours);
  out.overdue.hours = round(out.overdue.hours);
  out.hours = round(out.undated.hours + out.overdue.hours);
  out.weeks = weekHours ? Math.round((out.hours / weekHours) * 10) / 10 : null;
  return out;
}

type LinkOption = { id: string; code: string; name: string };
export type LinkOptions = { projects: LinkOption[]; initiatives: LinkOption[]; enquiries: LinkOption[]; design_books: LinkOption[] };

/** What a task can be for (only modules you can see): projects, active initiatives, open enquiries, design books. */
export const useLinkOptions = () => useQuery({
  queryKey: [...KEY, 'link-options'], staleTime: 60_000,
  queryFn: async () => {
    try {
      return (await api.get('/my-work/link-options')).data as LinkOptions;
    } catch {
      // An API started before this endpoint existed: fall back to the older lists so tasks can
      // still be booked to projects and initiatives (enquiries and design books need the new API).
      const [projects, initiatives] = await Promise.all([
        api.get('/my-work/projects').then(r => r.data.data as LinkOption[]).catch(() => []),
        api.get('/initiatives').then(r => (r.data.data as Array<{ id: string; code: string; title: string; stage: string }>)
          .filter(i => ['approved', 'in_progress', 'on_hold'].includes(i.stage)).map(i => ({ id: i.id, code: i.code, name: i.title }))).catch(() => []),
      ]);
      return { projects, initiatives, enquiries: [], design_books: [] };
    }
  },
});

export type TaskLinkKey = 'project_id' | 'initiative_id' | 'enquiry_id' | 'design_book_id';
export type LinkedTask = {
  id: string; title: string; status: WorkStatus; progress_pct: number; start_date: string | null; due_date: string | null;
  planned_hours: number | null; user_id: string; user_name: string;
};
/** Everyone's own tasks for one project, initiative, enquiry or design book. */
export const useLinkedTasks = (link: TaskLinkKey, id: string | undefined) => useQuery({
  queryKey: [...KEY, 'linked', link, id], enabled: !!id,
  queryFn: () => api.get('/my-work/linked-tasks', { params: { [link]: id } }).then(r => r.data.data as LinkedTask[]),
});

/** Every change can move booked hours, so refresh My Work and any workload or board on screen. */
function useMyWorkMutation<TVars>(fn: (vars: TVars) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['planning', 'workload'] });
      qc.invalidateQueries({ queryKey: ['drafting', 'board'] });
    },
  });
}

export const useSavePersonalTask = () => useMyWorkMutation(({ id, body }: { id?: string; body: PersonalTaskPayload }) =>
  id ? api.patch(`/my-work/tasks/${id}`, body) : api.post('/my-work/tasks', body));
export const useDeletePersonalTask = () => useMyWorkMutation((id: string) => api.delete(`/my-work/tasks/${id}`));
export const useUpdatePlanTask = () => useMyWorkMutation(({ id, body }: { id: string; body: { status?: WorkStatus; progress_pct?: number } }) =>
  api.patch(`/my-work/plan-tasks/${id}`, body));
export const useSaveCommitment = () => useMyWorkMutation(({ id, body }: { id?: string; body: CommitmentPayload }) =>
  id ? api.put(`/my-work/commitments/${id}`, body) : api.post('/my-work/commitments', body));
export const useDeleteCommitment = () => useMyWorkMutation((id: string) => api.delete(`/my-work/commitments/${id}`));

// ---------- planner grouping ----------

/** One row in the planner: a plan task assigned to me or one of my own tasks. */
export type WorkItem = {
  key: string; kind: 'plan' | 'task'; id: string; title: string; status: WorkStatus; progress_pct: number;
  start_date: string | null; due_date: string | null; is_milestone: boolean; project: ProjectRef; initiative: ProjectRef;
  enquiry: ProjectRef; design_book: ProjectRef;
  plan: MyPlanTask['plan'] | null; planned_hours: number | null; notes: string | null;
  /** Plan tasks only: the share of each working day it books for me (1-100). */
  allocation_pct?: number;
  /** Own tasks only: time of day (HH:MM) it starts on its first day. */
  start_time?: string | null;
  /** Own tasks only: takes the whole working day on each day it covers. */
  all_day?: boolean;
  /** Own tasks only: the manager who added it. */
  set_by?: string | null;
  /** Tasks I gave to someone else: who has it now. */
  assignee?: { id: string; name: string } | null;
  /** Own tasks only: everyone it is for, the lead first. */
  people?: TaskPerson[];
  /** Own tasks only: who added it. */
  created_by?: string | null;
};

/** Tasks I gave to other people, as planner rows. */
export const assignedOutItems = (w: Partial<Pick<MyWork, 'assigned_out'>>): WorkItem[] => toWorkItems({ tasks: w.assigned_out ?? [] })
  .map((item, i) => ({ ...item, key: `out:${item.id}`, set_by: null, assignee: { id: w.assigned_out![i].assignee_id, name: w.assigned_out![i].assignee_name } }));

export const toWorkItems = (w: Partial<Pick<MyWork, 'plan_tasks' | 'tasks'>>): WorkItem[] => [
  ...(w.plan_tasks ?? []).map(t => ({
    key: `plan:${t.id}`, kind: 'plan' as const, id: t.id, title: t.title, status: t.status, progress_pct: t.progress_pct,
    start_date: t.start_date, due_date: t.due_date, is_milestone: t.is_milestone, project: t.project, initiative: null, enquiry: null, design_book: null, plan: t.plan,
    planned_hours: null, notes: null, allocation_pct: t.allocation_pct,
  })),
  ...(w.tasks ?? []).map(t => ({
    key: `task:${t.id}`, kind: 'task' as const, id: t.id, title: t.title, status: t.status, progress_pct: t.progress_pct,
    start_date: t.start_date, due_date: t.due_date, is_milestone: false, project: t.project, initiative: t.initiative ?? null, enquiry: t.enquiry ?? null, design_book: t.design_book ?? null, plan: null,
    planned_hours: t.planned_hours, notes: t.notes, start_time: t.start_time ?? null, all_day: !!t.all_day, set_by: t.set_by ?? null,
    people: t.people ?? [], created_by: t.created_by ?? null,
  })),
];

export type BucketId = 'overdue' | 'this_week' | 'next_week' | 'later' | 'no_date' | 'done';
export const BUCKET_LABELS: Record<BucketId, string> = {
  overdue: 'Overdue', this_week: 'This week', next_week: 'Next week', later: 'Later', no_date: 'No date', done: 'Done recently',
};

const mondayOf = (iso: string) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

/**
 * Puts each item in the first bucket it belongs to: finished → done; due before today → overdue;
 * running or due by Sunday → this week; starting or due by next Sunday → next week; else later.
 */
export function bucketOf(item: Pick<WorkItem, 'status' | 'start_date' | 'due_date'>, today: string): BucketId {
  if (item.status === 'done') return 'done';
  const start = item.start_date ?? item.due_date;
  const due = item.due_date ?? item.start_date;
  if (!start || !due) return 'no_date';
  if (due < today) return 'overdue';
  const endThisWeek = addDays(mondayOf(today), 6);
  if (start <= endThisWeek) return 'this_week';
  if (start <= addDays(endThisWeek, 7)) return 'next_week';
  return 'later';
}

export function groupWork(items: WorkItem[], today: string): Array<{ id: BucketId; items: WorkItem[] }> {
  const order: BucketId[] = ['overdue', 'this_week', 'next_week', 'later', 'no_date', 'done'];
  const byDue = (a: WorkItem, b: WorkItem) =>
    (a.due_date ?? a.start_date ?? '9999').localeCompare(b.due_date ?? b.start_date ?? '9999') || a.title.localeCompare(b.title);
  return order.map(id => ({ id, items: items.filter(i => bucketOf(i, today) === id).sort(byDue) })).filter(g => g.items.length);
}

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** "HH:MM" plus hours, as "HH:MM" (clamped to 24:00). */
export function addHoursToTime(time: string, hours: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = Math.min(24 * 60, h * 60 + m + Math.round(hours * 60));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** "Mon, Wed · 1 h", "Mon · 09:00–10:00", "Fri · all day" or "40% of time". */
export function describeCommitment(c: Pick<Commitment, 'weekdays' | 'hours_per_day' | 'capacity_pct' | 'start_time' | 'all_day'>): string {
  if (c.capacity_pct) return `${c.capacity_pct}% of time`;
  const days = (c.weekdays ?? []).map(d => WEEKDAY_SHORT[d]).join(', ');
  if (c.all_day) return `${days} · all day`;
  if (c.start_time && c.hours_per_day) return `${days} · ${c.start_time}–${addHoursToTime(c.start_time, c.hours_per_day)}`;
  return `${days} · ${c.hours_per_day} h`;
}
