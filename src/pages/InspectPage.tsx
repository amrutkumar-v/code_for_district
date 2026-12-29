import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function InspectPage() {
  return (
    <div>
      <PageHeader
        title="Vehicle Inspection"
        subtitle="Record vehicle checks, occupants, cash declarations, goods, and suspected violations."
        badge={<Badge variant="amber">Simulated Document Checks</Badge>}
      />
      <PlaceholderNotice
        owner="Check Post Officer Track"
        routePath="/inspect"
        plannedFeatures={[
          'Driver, passenger, vehicle, and trip entry form.',
          'Simulated document verification checklist (licence, RC, insurance, other).',
          'Cash amount/purpose, goods, photo notes, and remarks.',
          'Submit as cleared or flag as a suspected violation to create an incident.',
        ]}
      />
    </div>
  );
}
