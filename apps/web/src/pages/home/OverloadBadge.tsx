// Home header, beside the office: flags the coming days where the person's booked work is more
// than the hours they can work (plan tasks, own tasks and commitments against calendar and leave).
import { AlertTriangle } from 'lucide-react';
import { addDays, todayIso } from '../drafting/taskTiming';
import { useDayLoad } from '../my-work/myWorkApi';

const WEEKS = 4;
const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export default function OverloadBadge() {
  const today = todayIso();
  const load = useDayLoad('', today, addDays(today, WEEKS * 7 - 1));
  const over = (load.data ?? []).filter(d => d.booked > d.capacity + 0.05);
  if (!over.length) return null;
  const first = over[0];
  return <a href="#my-work-title" role="status" aria-label="Days with more work than hours"
    title={over.map(d => `${fmtDay(d.date)}: ${Math.round(d.booked * 10) / 10} h booked, ${d.capacity} h available`).join('\n')}
    className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 shadow-sm max-w-xs text-amber-900 hover:border-amber-300">
    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" />
    <span className="text-xs leading-snug">
      <b className="block text-sm">{over.length === 1 ? '1 day' : `${over.length} days`} over your hours</b>
      {fmtDay(first.date)}: {Math.round(first.booked * 10) / 10} h booked of {first.capacity} h{over.length > 1 ? ` · next ${WEEKS} weeks` : ''}
    </span>
  </a>;
}
