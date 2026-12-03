import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, CalendarCog, UserRoundCog, UsersRound } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import TeamsPanel from '../drafting/TeamsPanel';
import PeoplePanel from '../drafting/PeoplePanel';
import CalendarsPanel from '../drafting/CalendarsPanel';
import { PlanningScopeContext } from '../drafting/planningApi';
import { ROUTES } from '../../lib/navigation';

export const PEOPLE_HR_TABS = [
  { id: 'people', label: 'People & leave', icon: UserRoundCog },
  { id: 'teams', label: 'Teams', icon: UsersRound },
  { id: 'calendars', label: 'Calendars', icon: CalendarCog },
] as const;
type TabId = typeof PEOPLE_HR_TABS[number]['id'];

/**
 * People & HR: the people records behind planning — who works here and in which team, the
 * calendar and capacity each works, holidays and leave. How their time is booked lives in
 * Management > Workload, from the same data.
 */
export default function PeopleHrPage() {
  const [params, setParams] = useSearchParams();
  const tab: TabId = PEOPLE_HR_TABS.find(t => t.id === params.get('tab'))?.id ?? 'people';
  const setTab = (id: TabId) => setParams(id === 'people' ? {} : { tab: id }, { replace: true });

  return <PlanningScopeContext.Provider value="company">
    <div>
      <PageHeader
        crumbs={[{ label: 'People & HR' }, { label: 'People & Teams' }]}
        title="People & Teams"
        subtitle="Who works here and in which team, the calendar and hours each person works, and their holidays and leave."
      />
      <div className="p-6 max-w-7xl mx-auto">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-stone-200 mb-5">
          <div role="tablist" aria-label="People and HR sections" className="flex flex-wrap gap-1">
            {PEOPLE_HR_TABS.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px ${tab === t.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-stone-500 hover:text-stone-800'}`}>
              <t.icon className="w-4 h-4" /> {t.label}
            </button>)}
          </div>
          <Link to={ROUTES.resources} className="pb-2.5 text-xs font-semibold text-blue-600 hover:underline inline-flex items-center gap-1">
            Who is booked: Workload <ArrowRight className="w-3.5 h-3.5" /></Link>
        </div>
        {tab === 'people' && <PeoplePanel />}
        {tab === 'teams' && <TeamsPanel />}
        {tab === 'calendars' && <CalendarsPanel />}
      </div>
    </div>
  </PlanningScopeContext.Provider>;
}
