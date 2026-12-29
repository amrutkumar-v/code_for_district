import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';
import { useAppStore } from '../store';

export function DashboardPage() {
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);

  const activePosts = checkPosts.filter((cp) => cp.status === 'active').length;
  const openIncidents = incidents.filter((inc) => inc.status !== 'closed').length;

  return (
    <div>
      <PageHeader
        title="Command Dashboard"
        subtitle={`Live overview: ${activePosts} active check posts, ${inspections.length} inspections recorded, ${openIncidents} open suspected violations.`}
        badge={<Badge variant="navy">Monitoring</Badge>}
      />
      <PlaceholderNotice
        owner="Senior Officer Track"
        routePath="/dashboard"
        plannedFeatures={[
          'Summary KPI cards: active posts, vehicles inspected, open incidents, and cash recorded.',
          'Live activity feed synced across browser tabs.',
          'New-incident alert banner highlighting unacknowledged suspected violations.',
          'Interactive Recharts breakdowns by check post and vehicle type.',
        ]}
      />
    </div>
  );
}
