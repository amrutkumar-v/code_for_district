import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function AdminPage() {
  return (
    <div>
      <PageHeader
        title="Administration"
        subtitle="Role management, system configuration, and prototype data controls."
        badge={<Badge variant="amber">Admin Only</Badge>}
      />
      <PlaceholderNotice
        owner="Check Post Officer Track"
        routePath="/admin"
        plannedFeatures={[
          'User directory and role assignments across check posts.',
          'Audit overview and demo data reset tools.',
        ]}
      />
    </div>
  );
}
