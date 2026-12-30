import { useState } from 'react';
import { useWorkload } from './useWorkload';
import { WorkloadPanel } from './WorkloadPanel';

export function DashboardWorkload() {
  const workload = useWorkload();
  const [selected, setSelected] = useState<string | null>(null);
  return <WorkloadPanel workload={workload} selectedId={selected} onSelect={setSelected} />;
}
