// Who sees whose work (roadmap step 2). Everyone sees their own work. A manager also sees everyone
// who reports to them, directly or further down, and the members of the teams they manage. Admins
// and roles that can open Resources see the whole company.
import { query } from '../../db';
import { getModuleAccessLevel } from '../../middleware/auth';

export type PeopleView = {
  /** Sees everyone. */
  company: boolean;
  /** Can see the reasons for other people's leave (admins and Resources managers). */
  leaveReasons: boolean;
  /** The people in view when not company-wide: themselves, everyone under them and their teams' members. */
  ids: string[];
};

/** Everyone below a person in the reporting lines (any depth), plus members of the teams they manage. */
export async function peopleBelow(userId: string): Promise<string[]> {
  const rows = (await query(
    `WITH RECURSIVE down(id, depth) AS (
       SELECT u.id, 1 FROM users u WHERE u.reports_to_user_id = $1 AND u.id <> $1
       UNION
       SELECT u.id, d.depth + 1 FROM users u JOIN down d ON u.reports_to_user_id = d.id WHERE d.depth < 20 AND u.id <> $1)
     SELECT DISTINCT x.id FROM (
       SELECT id FROM down
       UNION SELECT m.user_id FROM drafting_teams t JOIN drafting_team_members m ON m.team_id = t.id
       WHERE t.manager_user_id = $1 AND t.active
     ) x JOIN users u ON u.id = x.id
     WHERE u.is_active IS NOT FALSE AND x.id <> $1`, [userId])).rows;
  return rows.map(r => r.id as string);
}

export async function peopleInView(user: { id: string; role: string }): Promise<PeopleView> {
  if (user.role === 'admin') return { company: true, leaveReasons: true, ids: [] };
  const resources = await getModuleAccessLevel(user.id, 'resources');
  if (resources !== 'hidden') return { company: true, leaveReasons: resources === 'manage', ids: [] };
  return { company: false, leaveReasons: false, ids: [user.id, ...(await peopleBelow(user.id))] };
}

/**
 * Whose planning someone may change (calendar, capacity, leave) and add tasks or commitments for:
 * their own and everyone under them; anyone's for admins and Resources managers ('all').
 */
export async function peopleManaged(user: { id: string; role: string }): Promise<'all' | string[]> {
  if (user.role === 'admin' || (await getModuleAccessLevel(user.id, 'resources')) === 'manage') return 'all';
  return [user.id, ...(await peopleBelow(user.id))];
}

export async function canManagePerson(user: { id: string; role: string }, userId: string): Promise<boolean> {
  if (userId === user.id) return true;
  const managed = await peopleManaged(user);
  return managed === 'all' || managed.includes(userId);
}

export const canSeePerson =(view: PeopleView, userId: string) => view.company || view.ids.includes(userId);
