import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function HistoryPage() {
  return (
    <div>
      <PageHeader
        title="Inspection History"
        subtitle="Browse previously recorded vehicle inspections and simulated document check results."
        badge={<Badge variant="neutral">Placeholder</Badge>}
      />
      <PlaceholderNotice
        owner="Check Post Officer Track"
        routePath="/history"
        plannedFeatures={[
          'Filterable log of inspections recorded across check posts.',
          'Expandable vehicle, occupant, cash, and Simulated document check summary.',
          'Direct link to any associated suspected violation record.',
        ]}
      />
    </div>
  );
}
