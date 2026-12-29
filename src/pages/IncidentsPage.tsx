import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function IncidentsPage() {
  return (
    <div>
      <PageHeader
        title="Suspected Violations"
        subtitle="Queue of reported incidents awaiting officer review, assignment, and follow-up."
        badge={<Badge variant="suspected">Suspected violation</Badge>}
      />
      <PlaceholderNotice
        owner="Senior Officer Track"
        routePath="/incidents"
        plannedFeatures={[
          'Searchable, filterable table by status, category, and check post.',
          'Clear colour + text badges for reported, acknowledged, investigating, and closed.',
          'Quick navigation to full inspection details and audit timeline.',
        ]}
        extraNote="Only an authorized officer can confirm a violation."
      />
    </div>
  );
}
