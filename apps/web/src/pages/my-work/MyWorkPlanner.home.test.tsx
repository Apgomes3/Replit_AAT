import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../../lib/api';
import { todayIso } from '../drafting/taskTiming';
import MyWorkPlanner from './MyWorkPlanner';

vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
const apiGet = vi.mocked(api.get);

const today = todayIso();
const task = (n: number, over: Record<string, unknown> = {}) => ({
  id: `t${n}`, title: `Task ${n}`, notes: null, status: 'not_started', progress_pct: 0, start_date: null, due_date: today,
  planned_hours: 1, project: null, initiative: null, enquiry: null, design_book: null, start_time: null, all_day: false, set_by: null, ...over,
});

function renderPlanner() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><MyWorkPlanner /></MemoryRouter></QueryClientProvider>);
}

describe('My work on Home', () => {
  beforeEach(() => {
    try { localStorage.removeItem('my-work:view'); } catch { /* not needed */ }
    apiGet.mockImplementation(async (url: string) => {
      if (url === '/my-work') {
        return { data: {
          from: today, calendar_name: 'Office', capacity_pct: 100, weeks: [], plan_tasks: [], commitments: [],
          tasks: [...[1, 2, 3, 4, 5, 6].map(n => task(n)), task(7, { status: 'done', progress_pct: 100 }), task(8, { status: 'done', progress_pct: 100 })],
          assigned_out: [9, 10, 11, 12, 13].map(n => ({ ...task(n), assignee_id: 'u2', assignee_name: 'Alex Barber' })),
        } } as any;
      }
      if (url === '/my-work/assignees') return { data: { data: [{ id: 'me', name: 'Me Myself', is_me: true }, { id: 'u2', name: 'Alex Barber', is_me: false }, { id: 'u3', name: 'Sam Cole', is_me: false }] } } as any;
      return { data: { data: [], projects: [], initiatives: [], enquiries: [], design_books: [] } } as any;
    });
  });

  it('shows four open tasks, with done and given to others folded away', async () => {
    renderPlanner();
    expect(await screen.findByText('Task 1')).toBeTruthy();
    expect(screen.getByText('Task 4')).toBeTruthy();
    expect(screen.queryByText('Task 5')).toBeNull();
    expect(screen.queryByText('Task 7')).toBeNull();
    expect(screen.queryByText('Task 9')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(screen.getByText('Task 6')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Given to others/ }));
    // Same due date, so by title: Task 10–13 first, Task 9 last.
    expect(screen.getByText('Task 13')).toBeTruthy();
    expect(screen.queryByText('Task 9')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 more' }));
    expect(screen.getByText('Task 9')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Done recently/ }));
    expect(screen.getByText('Task 7')).toBeTruthy();
    expect(screen.getByRole('link', { name: /All your tasks in To-do/ }).getAttribute('href')).toBe('/todo');
  });

  it('gives a task to several other people, without me unless I add myself', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: {} } as any);
    renderPlanner();
    await screen.findByText('Task 1');
    fireEvent.change(screen.getByLabelText('New task'), { target: { value: 'Joint review' } });
    const add = await screen.findByRole('combobox', { name: 'Add a person' });
    const pick = (typed: string, name: string) => {
      fireEvent.focus(add);
      fireEvent.change(add, { target: { value: typed } });
      fireEvent.mouseDown(screen.getByRole('option', { name }));
    };
    pick('alex', 'Alex Barber');
    pick('sam', 'Sam Cole');
    // Alex took my place; Sam joined Alex.
    expect(screen.getByRole('button', { name: 'Remove Alex Barber' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Me' })).toBeNull();
    fireEvent.submit(screen.getByLabelText('New task').closest('form')!);
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.post).mock.calls[0]![1]).toMatchObject({ title: 'Joint review', user_ids: ['u2', 'u3'] });

    // Adding myself back puts me with them.
    fireEvent.change(screen.getByLabelText('New task'), { target: { value: 'With me too' } });
    pick('alex', 'Alex Barber');
    pick('me', 'Me (Me Myself)');
    fireEvent.submit(screen.getByLabelText('New task').closest('form')!);
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.post).mock.calls[1]![1]).toMatchObject({ user_ids: ['u2', 'me'] });
  });
});
