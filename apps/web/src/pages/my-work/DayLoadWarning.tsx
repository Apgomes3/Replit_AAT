// Warns, while a task is being added or changed, when its hours would take a day past what the
// person can work (calendar hours, part-time and leave), counting everything already booked.
import { AlertTriangle } from 'lucide-react';
import { overloadedDays, TaskSpan, useDayLoad } from './myWorkApi';

const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const MAX_DAYS = 84;

export default function DayLoadWarning({ userId = '', who, task, replacing, className = '' }: {
  /** '' = me. */
  userId?: string;
  /** Their name when it is someone else's day. */
  who?: string;
  task: TaskSpan;
  replacing?: TaskSpan;
  className?: string;
}) {
  const dates = [task, replacing].flatMap(t => t ? [t.start_date, t.due_date] : []).filter((d): d is string => !!d).sort();
  const from = dates[0] ?? null;
  const last = dates[dates.length - 1] ?? null;
  // Long tasks: only the first twelve weeks are checked.
  const to = from && last ? [last, new Date(Date.parse(`${from}T00:00:00Z`) + (MAX_DAYS - 1) * 86_400_000).toISOString().slice(0, 10)].sort()[0] : null;
  const load = useDayLoad(userId, from, to);
  if (!load.data || !(task.hours > 0 || task.all_day)) return null;
  const over = overloadedDays(load.data, task, replacing);
  if (!over.length) return null;

  const whose = who ? `${who.split(' ')[0]}'s` : 'Your';
  const shown = over.slice(0, 3).map(d => d.capacity > 0
    ? `${fmtDay(d.date)} (${d.total} h of ${d.capacity} h)`
    : `${fmtDay(d.date)} (on leave, ${d.total} h)`).join(', ');
  return <p role="status" className={`flex items-start gap-1.5 rounded-md bg-amber-50 text-amber-900 px-2.5 py-1.5 text-xs ${className}`}>
    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600" />
    <span><b>{whose} {over.length === 1 ? 'day has' : `${over.length} days have`} more work than hours:</b> {shown}{over.length > 3 ? ` and ${over.length - 3} more` : ''}.
      {' '}You can still add it, or move the dates or hours.</span>
  </p>;
}
