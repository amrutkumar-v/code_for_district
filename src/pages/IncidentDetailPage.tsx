import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Badge, PageHeader } from '../components/ui';
import { PlaceholderNotice } from '../components/layout/PlaceholderNotice';

export function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();

  return (
    <div>
      <PageHeader
        title={`Incident Detail${id ? ` — ${id}` : ''}`}
        subtitle="Full inspection context, evidence records, assignment controls, and status timeline."
        badge={<Badge variant="suspected">Suspected violation</Badge>}
        backLink={
          <Link
            to="/incidents"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-navy-700 hover:text-navy-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Incidents
          </Link>
        }
      />
      <PlaceholderNotice
        owner="Senior Officer Track"
        routePath={`/incidents/${id ?? ':id'}`}
        plannedFeatures={[
          'Linked vehicle inspection record and Simulated document checks.',
          'Evidence attachments and photo previews.',
          'Officer assignment selector and workflow status controls.',
          'Chronological action timeline with notes.',
        ]}
        extraNote="Only an authorized officer can confirm a violation."
      />
    </div>
  );
}
