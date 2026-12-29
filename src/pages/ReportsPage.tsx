import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function ReportsPage() {
  return (
    <div>
      <PageHeader
        title="Reports & Export"
        subtitle="Check post activity, vehicle composition, and suspected violation summaries."
        badge={<Badge variant="navy">Monitoring</Badge>}
      />
      <PlaceholderNotice
        owner="Senior Officer Track"
        routePath="/reports"
        plannedFeatures={[
          'Check post, vehicle type, and suspected violation summary tables and charts.',
          'Date-range filtering across inspection and incident records.',
          'One-click CSV export for each report view.',
        ]}
      />
    </div>
  );
}
