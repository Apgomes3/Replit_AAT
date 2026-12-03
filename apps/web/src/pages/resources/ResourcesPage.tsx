import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import WorkloadPanel from '../drafting/WorkloadPanel';
import { PlanningScopeContext } from '../drafting/planningApi';
import { ROUTES } from '../../lib/navigation';
import { PEOPLE_HR_TABS } from './PeopleHrPage';

/**
 * Management > Workload: everyone's booked hours across all plans and tasks, against what they can
 * work, by team. The people, teams, calendars and leave behind it are in People & HR.
 */
export default function ResourcesPage() {
  const [params] = useSearchParams();
  // Teams, people and calendars moved to People & HR: old links still land on the right tab.
  const old = params.get('tab');
  if (old && PEOPLE_HR_TABS.some(t => t.id === old)) return <Navigate to={old === 'people' ? ROUTES.peopleHr : `${ROUTES.peopleHr}?tab=${old}`} replace />;

  return <PlanningScopeContext.Provider value="company">
    <div>
      <PageHeader
        crumbs={[{ label: 'Management' }, { label: 'Workload' }]}
        title="Workload"
        subtitle="Who is booked and who has room, week by week, across every plan and task."
      />
      <div className="p-6 max-w-7xl mx-auto">
        <div className="flex justify-end mb-3">
          <Link to={ROUTES.peopleHr} className="text-xs font-semibold text-blue-600 hover:underline inline-flex items-center gap-1">
            People, teams, calendars and leave <ArrowRight className="w-3.5 h-3.5" /></Link>
        </div>
        <WorkloadPanel />
      </div>
    </div>
  </PlanningScopeContext.Provider>;
}
