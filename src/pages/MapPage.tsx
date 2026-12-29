import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function MapPage() {
  return (
    <div>
      <PageHeader
        title="Check Post Map"
        subtitle="Geospatial view of Shivamogga district check posts and suspected violations."
        badge={<Badge variant="navy">Monitoring</Badge>}
      />
      <PlaceholderNotice
        owner="Senior Officer Track"
        routePath="/map"
        plannedFeatures={[
          'Leaflet + OpenStreetMap view centered on Shivamogga district.',
          'Check post markers colour-coded by status with accessible text labels.',
          'Click-to-inspect post details and linked inspection/incident counts.',
          'Incident markers and filters by post status and suspected violation category.',
        ]}
      />
    </div>
  );
}
