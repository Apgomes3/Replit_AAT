// HTTP layer for My Work (/api/v1/my-work). Open to every signed-in user, for their own work:
// their own tasks and commitments, and progress on plan tasks they are assigned to. A manager can
// also add tasks and commitments for the people under them (body user_id), and change or remove
// the ones they added.
import { Router, Request, Response, NextFunction } from 'express';
import { authenticate, AuthRequest, getModuleAccessLevel } from '../../middleware/auth';
import type { ModuleAccessKey } from '../../lib/moduleAccess';
import { logAudit } from '../../db/audit';
import { query } from '../../db';
import * as repo from './myWork';
import { getTeamWorkload } from './teamWorkload';
import { getWorkload } from './repository';
import { canManagePerson, peopleManaged } from '../people/visibility';
import { updateTask } from '../drafting/repository';
import { addDays } from './calendar';
import { isIsoDate, isUuid, TASK_LINKS, validateCommitmentInput, validatePersonalTaskInput, WORK_STATUSES, WorkStatus } from './validation';

const router = Router();
router.use(authenticate);

const fail = (res: Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } });
const pid = (req: Request) => String(req.params.id);
const me = (req: AuthRequest) => req.user!.id;

function handleDbError(e: any, res: Response, next: NextFunction) {
  if (e?.code === '23503') return fail(res, 400, 'VALIDATION', 'The selected project, initiative, enquiry or design book no longer exists.');
  if (e?.code === '23514') return fail(res, 400, 'VALIDATION', 'The due date cannot be before the start date.');
  return next(e);
}

router.get('/', async (req: AuthRequest, res, next) => {
  try {
    const weeks = req.query.weeks ? Number(req.query.weeks) : 4;
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 12) return fail(res, 400, 'VALIDATION', 'weeks must be from 1 to 12.');
    let from = typeof req.query.from === 'string' ? req.query.from : new Date().toISOString().slice(0, 10);
    if (!isIsoDate(from)) return fail(res, 400, 'VALIDATION', 'from must be a date (YYYY-MM-DD).');
    from = addDays(from, -((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7)); // weeks start on Monday
    res.json(await repo.getMyWork(me(req), from, weeks));
  } catch (e) { next(e); }
});

/** Hours booked against hours available for the person's team, per week (no task details). */
router.get('/team-workload', async (req: AuthRequest, res, next) => {
  try {
    const weeks = req.query.weeks ? Number(req.query.weeks) : 4;
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 8) return fail(res, 400, 'VALIDATION', 'weeks must be from 1 to 8.');
    let from = typeof req.query.from === 'string' ? req.query.from : new Date().toISOString().slice(0, 10);
    if (!isIsoDate(from)) return fail(res, 400, 'VALIDATION', 'from must be a date (YYYY-MM-DD).');
    from = addDays(from, -((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7)); // weeks start on Monday
    res.json(await getTeamWorkload(me(req), from, weeks));
  } catch (e) { next(e); }
});

router.get('/projects', async (_req, res, next) => {
  try { res.json({ data: await repo.listProjectOptions() }); } catch (e) { next(e); }
});

const LINK_MODULES = { project_id: 'projects', initiative_id: 'initiatives', enquiry_id: 'business_development', design_book_id: 'design_books' } as const;
const canSee = async (req: AuthRequest, key: ModuleAccessKey) => req.user!.role === 'admin' || (await getModuleAccessLevel(me(req), key)) !== 'hidden';

/** What a task can be for (the "For" list), only from modules the person can see. */
router.get('/link-options', async (req: AuthRequest, res, next) => {
  try {
    const [projects, initiatives, enquiries, design_books] = await Promise.all(
      (['projects', 'initiatives', 'business_development', 'design_books'] as const).map(k => canSee(req, k)));
    res.json(await repo.listLinkOptions({ projects, initiatives, enquiries, design_books }));
  } catch (e) { next(e); }
});

/** Everyone's own tasks for one project, initiative, enquiry or design book: ?enquiry_id=… (one link). */
router.get('/linked-tasks', async (req: AuthRequest, res, next) => {
  try {
    const link = TASK_LINKS.find(k => typeof req.query[k] === 'string');
    if (!link) return fail(res, 400, 'VALIDATION', `Send one of: ${TASK_LINKS.join(', ')}.`);
    const id = String(req.query[link]);
    if (!isUuid(id)) return fail(res, 400, 'VALIDATION', `${link} must be a valid id.`);
    if (!(await canSee(req, LINK_MODULES[link]))) return fail(res, 403, 'FORBIDDEN', 'You do not have access to this module.');
    res.json({ data: await repo.listLinkedTasks(link, id) });
  } catch (e) { next(e); }
});

// ---------- whose work: mine, or a person under me ----------

const NOT_YOURS = 'You can add work only for yourself and the people who report to you.';

/** The person the new task or commitment is for: body user_id, when that person is under the manager (admins: anyone). */
async function forWhom(req: AuthRequest): Promise<{ userId?: string; error?: string }> {
  const target = req.body?.user_id;
  if (target === undefined || target === null || target === me(req)) return { userId: me(req) };
  if (!isUuid(target)) return { error: 'user_id must be a valid id.' };
  const active = (await query(`SELECT 1 FROM users WHERE id = $1 AND is_active IS NOT FALSE`, [target])).rows.length > 0;
  return active && (await canManagePerson(req.user!, target)) ? { userId: target } : { error: NOT_YOURS };
}

const MAX_PEOPLE = 20;

/**
 * Who a task is for, from body user_ids (the first leads) or user_id; undefined when neither is sent.
 * Each person must be the signed-in person or someone they manage, except people already on the
 * task (`keep`), who may stay.
 */
async function peopleFor(req: AuthRequest, keep: string[] = []): Promise<{ people?: string[]; error?: string }> {
  const body = req.body ?? {};
  let list: unknown[];
  if (body.user_ids !== undefined && body.user_ids !== null) {
    if (!Array.isArray(body.user_ids)) return { error: 'user_ids must be a list of people.' };
    list = body.user_ids;
  } else if (body.user_id !== undefined && body.user_id !== null) list = [body.user_id];
  else return {};
  if (!list.length) return { error: 'A task needs at least one person.' };
  if (!list.every(isUuid)) return { error: 'user_ids must be valid ids.' };
  const people = [...new Set(list as string[])];
  if (people.length > MAX_PEOPLE) return { error: `A task can be for at most ${MAX_PEOPLE} people.` };
  const fresh = people.filter(u => u !== me(req) && !keep.includes(u));
  if (fresh.length) {
    const active = (await query(`SELECT id FROM users WHERE id = ANY($1::uuid[]) AND is_active IS NOT FALSE`, [fresh])).rows.length;
    if (active !== fresh.length) return { error: NOT_YOURS };
    for (const u of fresh) if (!(await canManagePerson(req.user!, u))) return { error: NOT_YOURS };
  }
  return { people };
}

const peopleError = (res: Response, error: string) =>
  error === NOT_YOURS ? fail(res, 403, 'FORBIDDEN', error) : fail(res, 400, 'VALIDATION', error);

/** Whether the signed-in person may change this item: it is theirs, or they added it for someone still under them. */
async function mayChange(req: AuthRequest, item: { user_id: string; created_by: string | null } | null): Promise<boolean> {
  if (!item) return false;
  if (item.user_id === me(req)) return true;
  if (item.created_by !== me(req)) return false;
  return canManagePerson(req.user!, item.user_id);
}

/**
 * Hours booked against hours available, day by day, for the signed-in person or someone they
 * manage (?user_id): lets the task forms warn when a day would go over. ?from and ?to, at most 12 weeks.
 */
router.get('/day-load', async (req: AuthRequest, res, next) => {
  try {
    const userId = typeof req.query.user_id === 'string' && req.query.user_id ? req.query.user_id : me(req);
    if (!isUuid(userId)) return fail(res, 400, 'VALIDATION', 'user_id must be a valid id.');
    if (!(await canManagePerson(req.user!, userId))) return fail(res, 403, 'FORBIDDEN', NOT_YOURS);
    const { from, to } = req.query as Record<string, string>;
    if (!isIsoDate(from) || !isIsoDate(to) || to < from) return fail(res, 400, 'VALIDATION', 'from and to must be dates (YYYY-MM-DD), to not before from.');
    const monday = addDays(from, -((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7));
    const weeks = Math.ceil(((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000 + 1) / 7);
    if (weeks > 12) return fail(res, 400, 'VALIDATION', 'Ask for at most 12 weeks.');
    const [row] = await getWorkload({ userIds: [userId], from: monday, weeks });
    const days = (row?.weeks ?? []).flatMap(w => w.days ?? []).filter(d => d.date >= from && d.date <= to)
      .map(d => ({ date: d.date, capacity: d.capacity, booked: d.booked, leave: d.leave }));
    res.json({ user_id: userId, days });
  } catch (e) { next(e); }
});

/** Who the signed-in person can give a task to: themselves first, then everyone they manage. */
router.get('/assignees', async (req: AuthRequest, res, next) => {
  try { res.json({ data: await repo.listAssignees(me(req), await peopleManaged(req.user!)) }); } catch (e) { next(e); }
});

// ---------- own tasks ----------

router.post('/tasks', async (req: AuthRequest, res, next) => {
  try {
    const { value, error } = validatePersonalTaskInput(req.body, { creating: true });
    if (error) return fail(res, 400, 'VALIDATION', error);
    const who = await peopleFor(req);
    if (who.error) return peopleError(res, who.error);
    const [lead, ...others] = who.people ?? [me(req)];
    const task = await repo.createPersonalTask(lead!, value!, me(req), others);
    if (task.people.some(p => p.id !== me(req))) {
      await logAudit(me(req), 'planning_personal_task', task.id, 'CREATE', { for_user_ids: task.people.map(p => p.id), title: task.title });
    }
    res.status(201).json(task);
  } catch (e) { handleDbError(e, res, next); }
});

router.patch('/tasks/:id', async (req: AuthRequest, res, next) => {
  try {
    if (!isUuid(pid(req))) return fail(res, 400, 'VALIDATION', 'id must be a valid id.');
    const { user_id: _target, user_ids: _targets, ...fields } = (req.body ?? {}) as Record<string, unknown>;
    const changingPeople = (req.body?.user_id ?? req.body?.user_ids) != null;
    // Sending only the people moves or shares the task; any other fields are edited as usual.
    const { value, error } = changingPeople && !Object.keys(fields).length ? { value: {}, error: undefined }
      : validatePersonalTaskInput(fields, { creating: false });
    if (error) return fail(res, 400, 'VALIDATION', error);
    const current = await repo.getPersonalTask(pid(req));
    const onIt = current ? await repo.taskPeopleIds(pid(req)) : [];
    // The lead, or whoever added it for people under them, may change anything; the others on it
    // may change the work (status, dates, notes) but not who it is for.
    const owner = await mayChange(req, current);
    if (!owner && !onIt.includes(me(req))) return fail(res, 404, 'NOT_FOUND', 'Task not found.');
    if (changingPeople) {
      const who = await peopleFor(req, onIt);
      if (who.error) return peopleError(res, who.error);
      if (who.people!.join() !== onIt.join()) {
        if (!owner) return fail(res, 403, 'FORBIDDEN', 'Only the lead, or whoever added the task, can change who it is for.');
        await repo.setPersonalTaskPeople(pid(req), who.people!, me(req));
        await logAudit(me(req), 'planning_personal_task', pid(req), 'UPDATE', { from_user_ids: onIt, to_user_ids: who.people });
      }
    }
    res.json(Object.keys(value!).length ? await repo.updatePersonalTask(pid(req), value!) : await repo.getPersonalTask(pid(req)));
  } catch (e) { handleDbError(e, res, next); }
});

router.delete('/tasks/:id', async (req: AuthRequest, res, next) => {
  try {
    if (!isUuid(pid(req))) return fail(res, 400, 'VALIDATION', 'id must be a valid id.');
    const current = await repo.getPersonalTask(pid(req));
    if (!(await mayChange(req, current))) {
      const onIt = current ? (await repo.taskPeopleIds(pid(req))).includes(me(req)) : false;
      return onIt ? fail(res, 403, 'FORBIDDEN', 'Only the lead, or whoever added the task, can delete it.') : fail(res, 404, 'NOT_FOUND', 'Task not found.');
    }
    await repo.deletePersonalTask(pid(req));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- plan tasks assigned to me: status and progress only ----------

router.patch('/plan-tasks/:id', async (req: AuthRequest, res, next) => {
  try {
    if (!isUuid(pid(req))) return fail(res, 400, 'VALIDATION', 'id must be a valid id.');
    const body = req.body ?? {};
    const input: { status?: WorkStatus; progress_pct?: number } = {};
    if (body.status !== undefined) {
      if (!(WORK_STATUSES as readonly string[]).includes(body.status)) return fail(res, 400, 'VALIDATION', `status must be one of: ${WORK_STATUSES.join(', ')}.`);
      input.status = body.status;
    }
    if (body.progress_pct !== undefined) {
      if (!Number.isInteger(body.progress_pct) || body.progress_pct < 0 || body.progress_pct > 100) return fail(res, 400, 'VALIDATION', 'progress_pct must be a whole number from 0 to 100.');
      input.progress_pct = body.progress_pct;
    }
    if (!Object.keys(input).length) return fail(res, 400, 'VALIDATION', 'Send status and/or progress_pct.');
    if (!(await repo.isAssigned(pid(req), me(req)))) return fail(res, 404, 'NOT_FOUND', 'Task not found among your tasks.');
    const task = await updateTask(pid(req), input, me(req));
    if (!task) return fail(res, 404, 'NOT_FOUND', 'Task not found.');
    await logAudit(me(req), 'drafting_task', task.id, 'UPDATE', { fields: Object.keys(input), via: 'my-work' });
    res.json({ id: task.id, status: task.status, progress_pct: task.progress_pct });
  } catch (e) { next(e); }
});

// ---------- standing commitments ----------

router.post('/commitments', async (req: AuthRequest, res, next) => {
  try {
    const { value, error } = validateCommitmentInput(req.body);
    if (error) return fail(res, 400, 'VALIDATION', error);
    const who = await forWhom(req);
    if (who.error) return fail(res, who.error === NOT_YOURS ? 403 : 400, who.error === NOT_YOURS ? 'FORBIDDEN' : 'VALIDATION', who.error);
    const saved = await repo.saveCommitment(who.userId!, value!, me(req));
    if (who.userId !== me(req)) await logAudit(me(req), 'planning_commitment', saved!.id, 'CREATE', { for_user_id: who.userId, title: saved!.title });
    res.status(201).json(saved);
  } catch (e) { handleDbError(e, res, next); }
});

router.put('/commitments/:id', async (req: AuthRequest, res, next) => {
  try {
    if (!isUuid(pid(req))) return fail(res, 400, 'VALIDATION', 'id must be a valid id.');
    const { value, error } = validateCommitmentInput(req.body);
    if (error) return fail(res, 400, 'VALIDATION', error);
    const current = await repo.getCommitment(pid(req));
    if (!(await mayChange(req, current))) return fail(res, 404, 'NOT_FOUND', 'Commitment not found.');
    res.json(await repo.saveCommitment(current!.user_id, value!, me(req), pid(req)));
  } catch (e) { handleDbError(e, res, next); }
});

router.delete('/commitments/:id', async (req: AuthRequest, res, next) => {
  try {
    if (!isUuid(pid(req))) return fail(res, 400, 'VALIDATION', 'id must be a valid id.');
    const current = await repo.getCommitment(pid(req));
    if (!(await mayChange(req, current))) return fail(res, 404, 'NOT_FOUND', 'Commitment not found.');
    await repo.deleteCommitment(pid(req));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
