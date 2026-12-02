// @vitest-environment node
// Who sees whose work (roadmap step 2): planning people, workload and leave, and managers adding
// tasks for their people. Runs on TEST_DATABASE_URL.
import express from 'express';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { query } from '../../db';
import { JWT_SECRET } from '../../middleware/auth';
import { errorHandler } from '../../middleware/errors';
import planningRoutes from '../planning/routes';
import myWorkRoutes from '../planning/myWorkRoutes';
import { peopleBelow, peopleInView } from './visibility';

const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const ids: Record<string, string> = {};
const roles: Record<string, string> = {};
let server: http.Server;
let base = '';

const addUser = async (key: string, role: string, manager?: string) => {
  roles[key] = role;
  ids[key] = (await query(`INSERT INTO users (email, password_hash, first_name, last_name, role, reports_to_user_id)
    VALUES ($1, 'x', 'Vis', $2, $3, $4) RETURNING id`, [`vis-${key}-${tag}@example.test`, key, role, manager ?? null])).rows[0].id;
};

const call = async (who: string, method: string, path: string, body?: unknown) => {
  const token = jwt.sign({ id: ids[who], email: `${who}@example.test`, role: roles[who] }, JWT_SECRET);
  const res = await fetch(`${base}/api/v1${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};
const people = (rows: Array<{ user_id: string }>) => rows.map(r => r.user_id).filter(id => Object.values(ids).includes(id)).sort();

describe.skipIf(!process.env.DATABASE_URL)('who sees whose work (PostgreSQL)', () => {
  beforeAll(async () => {
    await addUser('boss', 'user');
    await addUser('mid', 'user', ids.boss);
    await addUser('deep', 'user', ids.mid);
    await addUser('member', 'user');
    await addUser('other', 'user');
    await addUser('company', 'manager');
    ids.team = (await query(`INSERT INTO drafting_teams (name, manager_user_id) VALUES ($1, $2) RETURNING id`, [`Vis ${tag}`, ids.boss])).rows[0].id;
    await query(`INSERT INTO drafting_team_members (team_id, user_id) VALUES ($1, $2)`, [ids.team, ids.member]);
    ids.leave = (await query(`INSERT INTO planning_leave (user_id, start_date, end_date, reason) VALUES ($1, CURRENT_DATE, CURRENT_DATE + 2, 'Dentist') RETURNING id`, [ids.deep])).rows[0].id;
    const app = express();
    app.use(express.json());
    app.use('/api/v1/planning', planningRoutes);
    app.use('/api/v1/my-work', myWorkRoutes);
    app.use(errorHandler);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });

  afterAll(async () => {
    server?.close();
    const users = Object.entries(ids).filter(([k]) => !['team', 'leave'].includes(k)).map(([, v]) => v);
    await query(`DELETE FROM planning_leave WHERE user_id = ANY($1::uuid[])`, [users]);
    await query(`DELETE FROM planning_personal_tasks WHERE user_id = ANY($1::uuid[])`, [users]);
    await query(`DELETE FROM planning_commitments WHERE user_id = ANY($1::uuid[])`, [users]);
    await query(`DELETE FROM drafting_teams WHERE id = $1`, [ids.team]);
    await query(`DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])`, [users]);
    await query(`UPDATE users SET reports_to_user_id = NULL WHERE id = ANY($1::uuid[])`, [users]);
    await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
  });

  it('a manager has everyone under them at any depth and their team members; Resources roles see the company', async () => {
    expect((await peopleBelow(ids.boss)).sort()).toEqual([ids.mid, ids.deep, ids.member].sort());
    expect(await peopleBelow(ids.other)).toEqual([]);
    expect((await peopleInView({ id: ids.company, role: 'manager' })).company).toBe(true);
    expect((await peopleInView({ id: ids.other, role: 'user' })).company).toBe(false);
  });

  it('limits people and workload to the people in view', async () => {
    const boss = await call('boss', 'GET', '/planning/workload?weeks=1');
    expect(boss.body.view).toBe('mine');
    expect(people(boss.body.data)).toEqual([ids.boss, ids.mid, ids.deep, ids.member].sort());
    expect(people((await call('other', 'GET', '/planning/resources')).body.data)).toEqual([ids.other]);
    const company = await call('company', 'GET', '/planning/resources');
    expect(company.body.view).toBe('company');
    expect(people(company.body.data)).toHaveLength(6);
    // Seeing the company is not changing it: a Resources viewer manages only themselves (and their people).
    const editable = company.body.data.filter((r: any) => Object.values(ids).includes(r.user_id) && r.can_manage).map((r: any) => r.user_id);
    expect(editable).toEqual([ids.company]);
    expect(boss.body.data.every((r: any) => r.can_manage)).toBe(true);
  });

  it('shows leave as away without the reason, except to the person themselves', async () => {
    const forBoss = (await call('boss', 'GET', '/planning/leave')).body.data.filter((l: any) => l.id === ids.leave);
    expect(forBoss).toEqual([expect.objectContaining({ user_id: ids.deep, reason: null })]);
    expect((await call('deep', 'GET', '/planning/leave')).body.data.find((l: any) => l.id === ids.leave).reason).toBe('Dentist');
    expect((await call('other', 'GET', '/planning/leave')).body.data.find((l: any) => l.id === ids.leave)).toBeUndefined();
    expect((await call('company', 'GET', '/planning/leave')).body.data.find((l: any) => l.id === ids.leave).reason).toBeNull();
  });

  it('lets a manager change leave and calendars only for their own people', async () => {
    expect((await call('boss', 'POST', `/planning/resources/${ids.deep}/leave`, { start_date: '2027-01-04', end_date: '2027-01-05' })).status).toBe(201);
    expect((await call('other', 'POST', `/planning/resources/${ids.deep}/leave`, { start_date: '2027-01-04', end_date: '2027-01-05' })).status).toBe(403);
    expect((await call('other', 'DELETE', `/planning/leave/${ids.leave}`)).status).toBe(403);
    expect((await call('company', 'PATCH', `/planning/resources/${ids.deep}`, { capacity_pct: 50 })).status).toBe(403);
  });

  it('lets a manager add, change and remove tasks and commitments for their people, and nobody else', async () => {
    const added = await call('boss', 'POST', '/my-work/tasks', { title: 'Check the drawings', user_id: ids.deep, planned_hours: 4, due_date: '2027-01-08' });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ set_by: 'Vis boss', created_by: ids.boss });
    expect((await call('deep', 'GET', '/my-work')).body.tasks.map((t: any) => t.title)).toContain('Check the drawings');
    expect((await call('other', 'POST', '/my-work/tasks', { title: 'Nope', user_id: ids.deep })).status).toBe(403);
    expect((await call('deep', 'POST', '/my-work/tasks', { title: 'Up the line', user_id: ids.boss })).status).toBe(403);
    expect((await call('boss', 'PATCH', `/my-work/tasks/${added.body.id}`, { planned_hours: 6 })).body.planned_hours).toBe(6);

    // The person's own task stays theirs: the manager cannot change it.
    const own = await call('deep', 'POST', '/my-work/tasks', { title: 'My own' });
    expect(own.body.set_by).toBeNull();
    expect((await call('boss', 'DELETE', `/my-work/tasks/${own.body.id}`)).status).toBe(404);
    expect((await call('boss', 'DELETE', `/my-work/tasks/${added.body.id}`)).status).toBe(200);

    const meeting = await call('boss', 'POST', '/my-work/commitments', { title: 'Weekly review', user_id: ids.member, weekdays: [1], hours_per_day: 1, start_date: '2027-01-04' });
    expect(meeting.status).toBe(201);
    expect(meeting.body.set_by).toBe('Vis boss');
    expect((await call('boss', 'DELETE', `/my-work/commitments/${meeting.body.id}`)).status).toBe(200);
  });

  it('gives a task 1 hour unless told otherwise, and books it in the week', async () => {
    const t = await call('member', 'POST', '/my-work/tasks', { title: 'Quick check', start_date: '2027-03-03', due_date: '2027-03-03' });
    expect(t.body.planned_hours).toBe(1);
    const week = (await call('member', 'GET', '/my-work?from=2027-03-01&weeks=1')).body.weeks[0];
    expect(week.tasks.find((x: any) => x.id === t.body.id)?.hours).toBe(1);
    // Emptying the hours puts the default back; all day takes the day instead.
    expect((await call('member', 'PATCH', `/my-work/tasks/${t.body.id}`, { planned_hours: null })).body.planned_hours).toBe(1);
    expect((await call('member', 'PATCH', `/my-work/tasks/${t.body.id}`, { all_day: true })).body.planned_hours).toBeNull();
    expect((await call('member', 'PATCH', `/my-work/tasks/${t.body.id}`, { all_day: false })).body.planned_hours).toBe(1);
  });

  it('shows the day load for me and my people only', async () => {
    const load = await call('boss', 'GET', `/my-work/day-load?user_id=${ids.member}&from=2027-03-03&to=2027-03-04`);
    expect(load.status).toBe(200);
    expect(load.body.days.map((d: any) => d.date)).toEqual(['2027-03-03', '2027-03-04']);
    expect(load.body.days[0].booked).toBe(1); // the 1 h task above
    expect(load.body.days[0].capacity).toBeGreaterThan(0);
    expect((await call('boss', 'GET', '/my-work/day-load?from=2027-03-03&to=2027-03-03')).status).toBe(200);
    expect((await call('other', 'GET', `/my-work/day-load?user_id=${ids.member}&from=2027-03-03&to=2027-03-04`)).status).toBe(403);
    expect((await call('boss', 'GET', '/my-work/day-load?from=2027-03-04&to=2027-03-03')).status).toBe(400);
  });

  it('lists who a task can be given to, and moves a task to one of my people and back', async () => {
    const people = (await call('boss', 'GET', '/my-work/assignees')).body.data;
    expect(people[0]).toMatchObject({ id: ids.boss, is_me: true });
    expect(people.map((p: any) => p.id)).toEqual(expect.arrayContaining([ids.mid, ids.deep, ids.member]));
    expect(people.map((p: any) => p.id)).not.toContain(ids.other);
    expect((await call('deep', 'GET', '/my-work/assignees')).body.data).toHaveLength(1);

    const mine = await call('boss', 'POST', '/my-work/tasks', { title: 'Pass it on' });
    const moved = await call('boss', 'PATCH', `/my-work/tasks/${mine.body.id}`, { user_id: ids.deep, planned_hours: 3 });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ set_by: 'Vis boss', planned_hours: 3 });
    expect((await call('deep', 'GET', '/my-work')).body.tasks.map((t: any) => t.id)).toContain(mine.body.id);
    const boss = (await call('boss', 'GET', '/my-work')).body;
    expect(boss.tasks.map((t: any) => t.id)).not.toContain(mine.body.id);
    expect(boss.assigned_out.find((t: any) => t.id === mine.body.id)).toMatchObject({ assignee_id: ids.deep, assignee_name: 'Vis deep' });

    expect((await call('boss', 'PATCH', `/my-work/tasks/${mine.body.id}`, { user_id: ids.other })).status).toBe(403);
    expect((await call('other', 'PATCH', `/my-work/tasks/${mine.body.id}`, { user_id: ids.other })).status).toBe(404);
    // The person cannot pass it up the line, but the manager can take it back.
    expect((await call('deep', 'PATCH', `/my-work/tasks/${mine.body.id}`, { user_id: ids.boss })).status).toBe(403);
    const back = await call('boss', 'PATCH', `/my-work/tasks/${mine.body.id}`, { user_id: ids.boss });
    expect(back.body.set_by).toBeNull();
    expect((await call('boss', 'DELETE', `/my-work/tasks/${mine.body.id}`)).status).toBe(200);
  });

  it('gives a task to several people: each sees it and books its hours, the others can work on it', async () => {
    const made = await call('boss', 'POST', '/my-work/tasks', {
      title: 'Joint review', user_ids: [ids.boss, ids.member, ids.deep], start_date: '2027-04-07', due_date: '2027-04-07', planned_hours: 2,
    });
    expect(made.status).toBe(201);
    expect(made.body.people.map((p: any) => p.id)).toEqual([ids.boss, ids.deep, ids.member]); // lead first, then by name
    for (const who of ['boss', 'member', 'deep']) {
      expect((await call(who, 'GET', '/my-work')).body.tasks.map((t: any) => t.id)).toContain(made.body.id);
      const load = await call('boss', 'GET', `/my-work/day-load?user_id=${ids[who]}&from=2027-04-07&to=2027-04-07`);
      expect(load.body.days[0].booked).toBe(2);
    }
    // Not given to others while the boss is on it.
    expect((await call('boss', 'GET', '/my-work')).body.assigned_out.map((t: any) => t.id)).not.toContain(made.body.id);

    // Someone on it can tick it off for everyone, but not change who it is for or delete it.
    expect((await call('member', 'PATCH', `/my-work/tasks/${made.body.id}`, { status: 'in_progress' })).body.status).toBe('in_progress');
    expect((await call('member', 'PATCH', `/my-work/tasks/${made.body.id}`, { user_ids: [ids.member] })).status).toBe(403);
    expect((await call('member', 'DELETE', `/my-work/tasks/${made.body.id}`)).status).toBe(403);
    expect((await call('other', 'PATCH', `/my-work/tasks/${made.body.id}`, { status: 'done' })).status).toBe(404);
    expect((await call('boss', 'POST', '/my-work/tasks', { title: 'Nope', user_ids: [ids.boss, ids.other] })).status).toBe(403);
    expect((await call('boss', 'POST', '/my-work/tasks', { title: 'Nope', user_ids: [] })).status).toBe(400);

    // The boss steps off: it moves to Given to others, listing everyone on it.
    const moved = await call('boss', 'PATCH', `/my-work/tasks/${made.body.id}`, { user_ids: [ids.member, ids.deep] });
    expect(moved.body.people.map((p: any) => p.id)).toEqual([ids.member, ids.deep]);
    expect(moved.body.set_by).toBe('Vis boss');
    expect((await call('boss', 'GET', '/my-work')).body.assigned_out.find((t: any) => t.id === made.body.id))
      .toMatchObject({ assignee_name: 'Vis member, Vis deep' });
    expect((await call('boss', 'GET', `/my-work/day-load?from=2027-04-07&to=2027-04-07`)).body.days[0].booked).toBe(0);
    expect((await call('boss', 'DELETE', `/my-work/tasks/${made.body.id}`)).status).toBe(200);
  });
});
