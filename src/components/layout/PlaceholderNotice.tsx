import { Info } from 'lucide-react';
import { Badge, Card } from '../ui';

export interface PlaceholderNoticeProps {
  owner: 'Senior Officer Track' | 'Check Post Officer Track';
  routePath: string;
  plannedFeatures: string[];
  extraNote?: string;
}

export function PlaceholderNotice({
  owner,
  routePath,
  plannedFeatures,
  extraNote,
}: PlaceholderNoticeProps) {
  return (
    <Card
      title="Shared Base Ready — Page Pending Implementation"
      subtitle={`Route: ${routePath}`}
      action={
        <Badge variant={owner === 'Senior Officer Track' ? 'navy' : 'pending'}>
          {owner}
        </Badge>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-700">
          <Info className="h-4 w-4 text-navy-700 shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            This placeholder confirms routing, layout, and role-based access
            control are wired to the shared Zustand store.
            {extraNote ? ` ${extraNote}` : ''}
          </p>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
            Planned Features
          </p>
          <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
            {plannedFeatures.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}
