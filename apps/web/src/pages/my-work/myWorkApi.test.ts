import { describe, expect, it } from 'vitest';
import { backlogOf, bucketOf, describeCommitment, DayLoad, groupWork, overloadedDays, toWorkItems } from './myWorkApi';

describe('backlogOf', () => {
  const today = '2026-12-09';
  // Two 40 h weeks of 8 h days (only the days with hours matter for the day length).
  const weeks = [0, 1].map(n => ({
    week_start: n ? '2026-12-14' : '2026-12-07', capacity: 40, booked: 0, leave: 0, tasks: [],
    days: [0, 1, 2, 3, 4].map(d => ({ date: `2026-12-${String(7 + n * 7 + d).padStart(2, '0')}`, capacity: 8, booked: 0, leave: 0 })),
  }));
  const t = (id: string, over: Record<string, unknown>) => ({
    id, title: id, notes: null, status: 'not_started', progress_pct: 0, start_date: null, due_date: null, planned_hours: 1, project: null, ...over,
  });
  const p = (id: string, over: Record<string, unknown>) => ({
    id, title: id, status: 'in_progress', progress_pct: 0, is_milestone: false, allocation_pct: 100, start_date: null, due_date: null,
    plan: { id: 'x', code: 'X', name: 'X' }, project: null, ...over,
  }) as any;

  it('adds up undated and overdue tasks, less progress made, and leaves planned and done work out', () => {
    const items = toWorkItems({
      tasks: [
        t('undated', { planned_hours: 6 }),
        t('half done', { planned_hours: 4, progress_pct: 50 }),
        t('all day', { all_day: true, planned_hours: null }),
        t('overdue', { due_date: '2026-12-01', planned_hours: 3 }),
        t('start only, passed', { start_date: '2026-12-08' }),
        t('planned ahead', { due_date: '2026-12-11', planned_hours: 10 }),
        t('done', { status: 'done', planned_hours: 9 }),
      ] as any,
      plan_tasks: [p('p', {})],
    });
    const b = backlogOf(items, today, weeks);
    expect(b.undated).toEqual({ count: 3, hours: 16 }); // 6 + 2 + one 8 h day
    expect(b.overdue).toEqual({ count: 2, hours: 4 });
    expect(b.hours).toBe(20);
    expect(b.weeks).toBe(0.5);
    expect(b.plan_undated).toBe(1);
  });

  it('counts overdue plan tasks as the working days they booked, at their allocation, less progress', () => {
    const items = toWorkItems({
      plan_tasks: [
        // Fri 27 Nov to Tue 1 Dec: Fri, Mon, Tue are working days (the weekend is not) -> 3 x 8 h x 50 %.
        p('half time, overdue', { start_date: '2026-11-27', due_date: '2026-12-01', allocation_pct: 50 }),
        // One day, half done -> 8 h x 50 %.
        p('due only, half done', { due_date: '2026-12-04', progress_pct: 50 }),
        p('still running', { start_date: '2026-12-01', due_date: '2026-12-11' }),
        p('done', { due_date: '2026-12-01', status: 'done' }),
      ],
    });
    const b = backlogOf(items, today, weeks);
    expect(b.overdue).toEqual({ count: 2, hours: 16 });
    expect(b.plan_undated).toBe(0);
    expect(b.hours).toBe(16);
  });

  it('is empty with nothing open, and has no weeks without capacity', () => {
    expect(backlogOf([], today, [])).toMatchObject({ hours: 0, weeks: null });
  });
});

describe('overloadedDays', () => {
  // Mon–Wed 8 h days; Mon already has 7.5 h booked, Tue 2 h, Wed is all leave.
  const days: DayLoad[] = [
    { date: '2026-12-07', capacity: 8, booked: 7.5, leave: 0 },
    { date: '2026-12-08', capacity: 8, booked: 2, leave: 0 },
    { date: '2026-12-09', capacity: 0, booked: 0, leave: 8 },
  ];
  const task = (start: string, due: string, hours: number, all_day = false) => ({ start_date: start, due_date: due, hours, all_day });

  it('flags a day the new task takes past its hours', () => {
    expect(overloadedDays(days, task('2026-12-07', '2026-12-07', 1))).toEqual([{ date: '2026-12-07', capacity: 8, total: 8.5 }]);
    expect(overloadedDays(days, task('2026-12-08', '2026-12-08', 1))).toEqual([]);
  });

  it('spreads hours over the working days, and flags work on a day of leave', () => {
    // 3 h over Mon–Wed: 1 h a day (Wed counts as a working day on leave).
    expect(overloadedDays(days, task('2026-12-07', '2026-12-09', 3)).map(d => d.date)).toEqual(['2026-12-07', '2026-12-09']);
  });

  it('does not count the task being edited twice', () => {
    const saved = task('2026-12-07', '2026-12-07', 0.5);
    expect(overloadedDays(days, saved, saved)).toEqual([]);
    // Monday's 7.5 h includes its 0.5 h: making it 1 h fills the day exactly, 1.5 h goes over.
    expect(overloadedDays(days, task('2026-12-07', '2026-12-07', 1), saved)).toEqual([]);
    expect(overloadedDays(days, task('2026-12-07', '2026-12-07', 1.5), saved)).toEqual([{ date: '2026-12-07', capacity: 8, total: 8.5 }]);
  });
});

// Thursday 12 Nov 2026: this week runs to Sun 15 Nov, next week to Sun 22 Nov.
const TODAY = '2026-11-12';
const b = (status: 'not_started' | 'done', start: string | null, due: string | null) => bucketOf({ status, start_date: start, due_date: due }, TODAY);

describe('My Work planner grouping', () => {
  it('puts each task in the right bucket', () => {
    expect(b('not_started', null, '2026-11-10')).toBe('overdue');
    expect(b('not_started', '2026-11-01', '2026-11-30')).toBe('this_week'); // running now
    expect(b('not_started', null, '2026-11-15')).toBe('this_week');
    expect(b('not_started', '2026-11-16', '2026-11-25')).toBe('next_week');
    expect(b('not_started', '2026-11-23', null)).toBe('later');
    expect(b('not_started', null, null)).toBe('no_date');
    expect(b('done', null, '2026-11-01')).toBe('done');
  });

  it('merges plan tasks and own tasks, ordered by date within a bucket', () => {
    const items = toWorkItems({
      plan_tasks: [{ id: 'p1', title: 'Drawing', status: 'in_progress', progress_pct: 50, is_milestone: false, allocation_pct: 100,
        start_date: null, due_date: '2026-11-14', plan: { id: 'pl', code: 'DP-1', name: 'Plan' }, project: null }],
      tasks: [{ id: 't1', title: 'Call client', notes: null, status: 'not_started', progress_pct: 0, start_date: null,
        due_date: '2026-11-13', planned_hours: 1, project: null }],
    });
    const groups = groupWork(items, TODAY);
    expect(groups.map(g => [g.id, g.items.map(i => i.key)])).toEqual([['this_week', ['task:t1', 'plan:p1']]]);
  });

  it('describes commitments', () => {
    expect(describeCommitment({ weekdays: [0, 2], hours_per_day: 1, capacity_pct: null })).toBe('Mon, Wed · 1 h');
    expect(describeCommitment({ weekdays: null, hours_per_day: null, capacity_pct: 40 })).toBe('40% of time');
  });
});
