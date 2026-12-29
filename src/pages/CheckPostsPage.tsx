import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function CheckPostsPage() {
  return (
    <div>
      <PageHeader
        title="Check Posts"
        subtitle="Manage district check post locations, status, categories, and assigned officers."
        badge={<Badge variant="neutral">Placeholder</Badge>}
      />
      <PlaceholderNotice
        owner="Check Post Officer Track"
        routePath="/checkposts"
        plannedFeatures={[
          'Directory of Shivamogga district check posts and current active/inactive status.',
          'Add new check posts or update status, police station, and officer assignments.',
        ]}
      />
    </div>
  );
}
