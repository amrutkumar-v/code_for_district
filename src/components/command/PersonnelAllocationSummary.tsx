import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useI18n } from '../../i18n';
import { computeStaffingSummary } from '../../lib/deploymentEngine';
import { useAppStore } from '../../store';
import { Badge, Card, StatStrip, Table, type TableColumn } from '../ui';
import type { CheckPostStaffingRow } from '../../lib/deploymentEngine';

/**
 * Authorized operational personnel allocation summary for supervisors & admins.
 * Never rendered for officer role. Keeps availability and location summaries restricted.
 */
export function PersonnelAllocationSummary() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const officerAssignments = useAppStore((s) => s.officerAssignments);
  const reinforcementRequests = useAppStore((s) => s.reinforcementRequests);

  const summary = useMemo(
    () => computeStaffingSummary(checkPosts, officerAssignments, reinforcementRequests),
    [checkPosts, officerAssignments, reinforcementRequests]
  );

  // Strict UI scope guard (backend must also enforce RBAC on /api/deployments/summary)
  if (currentUser?.role !== 'supervisor' && currentUser?.role !== 'admin') {
    return null;
  }

  const columns: TableColumn<CheckPostStaffingRow>[] = [
    {
      key: 'post',
      header: t('common.checkPost'),
      render: (r) => (
        <div>
          <p className="font-semibold text-xs text-navy-900">{r.post.name}</p>
          <p className="text-[11px] text-slate-500">
            {r.post.jurisdiction ?? r.post.policeStation}
          </p>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      render: (r) => (
        <div className="space-y-0.5">
          <Badge variant={r.post.deploymentType === 'temporary' ? 'amber' : 'neutral'} dot={false}>
            {t(`deploy.type.${r.post.deploymentType ?? 'permanent'}`)}
          </Badge>
          {r.post.deploymentType === 'temporary' && r.post.operationalEndDate && (
            <p className="font-mono text-[10px] text-slate-500">
              → {r.post.operationalEndDate}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'staffing',
      header: 'Staffing',
      align: 'right',
      render: (r) => (
        <div className="flex flex-col items-end gap-0.5">
          <span className="text-xs font-semibold tabular-nums text-navy-900">
            {t('deploy.staffingRatio', { assigned: r.assignedCurrent, required: r.required })}
          </span>
          {r.shortfall > 0 && (
            <Badge variant="red" dot={false}>
              {t('deploy.shortfall', { count: r.shortfall })}
            </Badge>
          )}
          {r.reinforcementActive > 0 && (
            <Badge variant="amber" dot={false}>
              +{r.reinforcementActive} temp
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'alerts',
      header: 'Review',
      align: 'right',
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-1">
          {r.expiredNeedsRenewalCount > 0 && (
            <Badge variant="red">{t('deploy.expiredRenewal')}</Badge>
          )}
          {r.expiringCount > 0 && r.expiredNeedsRenewalCount === 0 && (
            <Badge variant="amber">{r.expiringCount} expiring</Badge>
          )}
          {r.pendingRequests > 0 && (
            <Badge variant="pending">{r.pendingRequests} req</Badge>
          )}
          {r.expiredNeedsRenewalCount === 0 &&
            r.expiringCount === 0 &&
            r.pendingRequests === 0 && (
              <span className="text-xs text-slate-400">—</span>
            )}
        </div>
      ),
    },
  ];

  return (
    <Card
      title={t('personnel.title')}
      subtitle={t('personnel.sub')}
      action={
        <Link
          to="/checkposts?tab=weekly"
          className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:underline whitespace-nowrap"
        >
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          {t('personnel.manageLink')}
        </Link>
      }
      padding="none"
    >
      <div className="p-4 border-b border-slate-200">
        <StatStrip
          label={t('personnel.title')}
          items={[
            { label: t('personnel.stat.active'), value: summary.activeWeeklyCount },
            { label: t('personnel.stat.upcoming'), value: summary.upcomingWeeklyCount },
            {
              label: t('personnel.stat.expiring'),
              value: summary.expiringSoonCount + summary.expiredNeedsRenewalCount,
              tone:
                summary.expiredNeedsRenewalCount > 0
                  ? 'red'
                  : summary.expiringSoonCount > 0
                    ? 'amber'
                    : 'green',
              detail: `${summary.expiredNeedsRenewalCount} overdue renewal`,
            },
            {
              label: t('personnel.stat.reinforce'),
              value: summary.pendingReinforcementCount,
              tone: summary.pendingReinforcementCount > 0 ? 'amber' : 'default',
              detail: `${summary.openReinforcementCount} open`,
            },
            {
              label: t('personnel.stat.shortfall'),
              value: summary.totalShortfall,
              tone: summary.totalShortfall > 0 ? 'red' : 'green',
              detail: `${summary.totalAssignedCurrent} / ${summary.totalRequired} staffed`,
            },
          ]}
        />
      </div>
      <Table
        columns={columns}
        data={summary.byPost}
        keyExtractor={(r) => r.post.id}
        emptyMessage="—"
      />
    </Card>
  );
}
