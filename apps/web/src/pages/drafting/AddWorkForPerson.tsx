// A manager adds work for one of their people from the workload: a one-off task (hours over some
// dates) or a weekly commitment (hours on chosen weekdays). It shows in that person's My Work
// as "from <manager>", and books their hours like their own tasks do.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { apiErrorMessage } from './draftingApi';
import { addDays } from './taskTiming';
import DayLoadWarning from '../my-work/DayLoadWarning';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
type Form = { kind: 'task' | 'weekly'; title: string; hours: string; start: string; end: string; weekdays: number[] };

export default function AddWorkForPerson({ userId, name, weekStart }: { userId: string; name: string; weekStart: string }) {
  const qc = useQueryClient();
  const fresh = (): Form => ({ kind: 'task', title: '', hours: '1', start: weekStart, end: addDays(weekStart, 4), weekdays: [0, 1, 2, 3, 4] });
  const [form, setForm] = useState<Form | null>(null);
  const save = useMutation({
    mutationFn: async (f: Form): Promise<void> => { await (f.kind === 'task'
      ? api.post('/my-work/tasks', { user_id: userId, title: f.title.trim(), planned_hours: Number(f.hours), start_date: f.start, due_date: f.end || f.start })
      : api.post('/my-work/commitments', {
        user_id: userId, title: f.title.trim(), kind: 'role', weekdays: f.weekdays, hours_per_day: Number(f.hours), start_date: f.start, end_date: f.end || null,
      })); },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['planning'] });
      qc.invalidateQueries({ queryKey: ['my-work'] });
    },
  });
  const first = name.split(' ')[0];

  if (!form) {
    return <button onClick={() => setForm(fresh())} className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:underline">
      <Plus className="w-3.5 h-3.5" /> Add work for {first}
    </button>;
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const hours = Number(form.hours);
    if (!form.title.trim()) return toast.error('Give the work a title');
    if (!(hours > 0)) return toast.error(form.kind === 'task' ? 'Enter the hours it takes' : 'Enter the hours per day');
    if (form.end && form.end < form.start) return toast.error('The end cannot be before the start');
    if (form.kind === 'weekly' && !form.weekdays.length) return toast.error('Choose at least one weekday');
    try {
      await save.mutateAsync(form);
      toast.success(`Added for ${first}`);
      setForm(null);
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not add the work')); }
  };
  const input = 'border border-stone-200 rounded-md px-2 py-1 text-sm';

  return <form onSubmit={submit} aria-label={`Add work for ${name}`} className="mt-3 border-t border-stone-100 pt-3 space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-bold text-stone-700">Add work for {first}</span>
      <div role="radiogroup" aria-label="Kind of work" className="inline-flex rounded-md border border-stone-200 overflow-hidden text-xs font-semibold">
        {([['task', 'One-off task'], ['weekly', 'Every week']] as const).map(([k, label]) =>
          <button key={k} type="button" role="radio" aria-checked={form.kind === k} onClick={() => setForm({ ...form, kind: k, end: k === 'task' ? form.end || addDays(form.start, 4) : '' })}
            className={`px-2.5 py-1 ${form.kind === k ? 'bg-blue-600 text-white' : 'bg-white text-stone-600 hover:bg-stone-50'}`}>{label}</button>)}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Title" autoFocus placeholder={form.kind === 'task' ? 'Check the GA drawings' : 'Site support'} value={form.title}
        onChange={e => setForm({ ...form, title: e.target.value })} className={`${input} flex-1 min-w-[12rem]`} />
      <label className="inline-flex items-center gap-1 text-xs text-stone-600">
        <input aria-label={form.kind === 'task' ? 'Hours in all' : 'Hours per day'} type="number" min={0.5} max={form.kind === 'task' ? 1000 : 24} step={0.5}
          value={form.hours} onChange={e => setForm({ ...form, hours: e.target.value })} className={`${input} w-20`} />
        {form.kind === 'task' ? 'h in all' : 'h a day'}
      </label>
    </div>
    {form.kind === 'weekly' && <div role="group" aria-label="Weekdays" className="flex gap-1">
      {DAYS.map((d, i) => {
        const on = form.weekdays.includes(i);
        return <button key={d} type="button" aria-pressed={on}
          onClick={() => setForm({ ...form, weekdays: on ? form.weekdays.filter(x => x !== i) : [...form.weekdays, i].sort() })}
          className={`w-10 py-1 rounded-md border text-xs font-semibold ${on ? 'bg-blue-50 border-blue-300 text-blue-700' : 'border-stone-200 text-stone-500'}`}>{d}</button>;
      })}
    </div>}
    <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
      <label className="inline-flex items-center gap-1">{form.kind === 'task' ? 'From' : 'Starting'}
        <input aria-label="Start date" type="date" required value={form.start} onChange={e => setForm({ ...form, start: e.target.value })} className={input} /></label>
      <label className="inline-flex items-center gap-1">{form.kind === 'task' ? 'due' : 'until'}
        <input aria-label={form.kind === 'task' ? 'Due date' : 'End date (empty = ongoing)'} type="date" value={form.end} min={form.start}
          onChange={e => setForm({ ...form, end: e.target.value })} className={input} /></label>
      {form.kind === 'weekly' && !form.end && <span className="text-stone-400">ongoing</span>}
      <div className="ml-auto flex gap-2">
        <button type="button" onClick={() => setForm(null)} className="px-2.5 py-1 rounded-md text-stone-600 hover:bg-stone-100 font-semibold">Cancel</button>
        <button disabled={save.isPending} className="px-3 py-1 rounded-md bg-blue-600 text-white hover:bg-blue-700 font-bold disabled:opacity-60">Add</button>
      </div>
    </div>
    {form.kind === 'task' && <DayLoadWarning userId={userId} who={name}
      task={{ start_date: form.start || null, due_date: form.end || form.start || null, hours: Number(form.hours) || 1, all_day: false }} />}
    <p className="text-[11px] text-stone-400">It appears in {first}'s My Work as from you and books their hours. {first} can update it there.</p>
  </form>;
}
