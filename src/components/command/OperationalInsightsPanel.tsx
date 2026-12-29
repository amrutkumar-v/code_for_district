import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Info,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useI18n } from '../../i18n';
import {
  ANOMALY_RULE_DOCS,
  computeOperationalInsights,
} from '../../lib/anomalyAnalytics';
import { useAppStore } from '../../store';
import {
  SHIVAMOGGA_TALUKS,
  type InsightReviewStatus,
  type OperationalInsight,
} from '../../types';
import { formatDateTime } from './commandUtils';
import { Badge, Button, Card, Input, Modal, Select, StatStrip } from '../ui';
import { useEditVersion } from '../../lib/conflicts';

const REVIEW_BADGE: Record<InsightReviewStatus, 'amber' | 'navy' | 'neutral' | 'cleared'> = {
  open: 'amber',
  reviewed: 'navy',
  dismissed: 'neutral',
  resolved: 'cleared',
};

/**
 * Phase 17 — Explainable Operational Anomaly Detection Panel.
 * - Strictly restricted to authorized supervisors and administrators (returns null for officers).
 * - Aggregate operational observations only — zero individual risk scores, zero coverage-gap
 *   or checkpoint-avoidance disclosures, zero automatic enforcement recommendations.
 */
export function OperationalInsightsPanel() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const anomalyConfig = useAppStore((s) => s.anomalyConfig);
  const insightReviews = useAppStore((s) => s.insightReviews);
  const reviewOperationalInsight = useAppStore((s) => s.reviewOperationalInsight);
  const updateAnomalyConfig = useAppStore((s) => s.updateAnomalyConfig);

  const [periodDays, setPeriodDays] = useState<7 | 14 | 30>(anomalyConfig.defaultPeriodDays);
  const [talukFilter, setTalukFilter] = useState<string>('all');
  const [checkPostFilter, setCheckPostFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | InsightReviewStatus>('all');
  const [showRules, setShowRules] = useState(false);
  const [expandedDataId, setExpandedDataId] = useState<string | null>(null);

  // Review / Dismiss / Resolve modal state
  const [reviewTarget, setReviewTarget] = useState<OperationalInsight | null>(null);
  useEditVersion(reviewTarget && `insight_reviews/${reviewTarget.dedupKey}`);
  const [targetStatus, setTargetStatus] = useState<InsightReviewStatus>('reviewed');
  const [reviewNote, setReviewNote] = useState('');
  const [dismissReason, setDismissReason] = useState('');
  const [followUpNote, setFollowUpNote] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Config inline draft
  const [incRateDraft, setIncRateDraft] = useState(String(anomalyConfig.incidentRateChangePct));
  const [volDraft, setVolDraft] = useState(String(anomalyConfig.volumeChangePct));
  const [minBaseDraft, setMinBaseDraft] = useState(String(anomalyConfig.minBaselineInspections));

  const authorized = currentUser?.role === 'supervisor' || currentUser?.role === 'admin';

  const analysis = useMemo(() => {
    if (!authorized) return null;
    return computeOperationalInsights({
      checkPosts,
      inspections,
      incidents,
      config: anomalyConfig,
      filter: {
        periodDays,
        taluk: talukFilter,
        checkPostId: checkPostFilter,
      },
    });
  }, [authorized, checkPosts, inspections, incidents, anomalyConfig, periodDays, talukFilter, checkPostFilter]);

  if (!authorized || !analysis) return null;

  const visibleInsights = analysis.insights.filter((ins) => {
    const revStatus = insightReviews[ins.dedupKey]?.status ?? 'open';
    return statusFilter === 'all' ? true : revStatus === statusFilter;
  });

  const openCount = analysis.insights.filter(
    (i) => (insightReviews[i.dedupKey]?.status ?? 'open') === 'open'
  ).length;
  const activityCount = analysis.insights.filter(
    (i) => i.category === 'unusual_activity_for_review'
  ).length;
  const dataQualityCount = analysis.insights.filter(
    (i) => i.category === 'data_requires_review'
  ).length;
  const reviewedCount = analysis.insights.length - openCount;

  const openReviewModal = (ins: OperationalInsight, next: InsightReviewStatus) => {
    setReviewTarget(ins);
    setTargetStatus(next);
    setReviewNote('');
    setDismissReason('');
    setFollowUpNote('');
    setReviewError('');
  };

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    if (targetStatus === 'dismissed' && !dismissReason.trim()) {
      setReviewError('A mandatory reason is required to dismiss an operational observation.');
      return;
    }
    try {
      await reviewOperationalInsight({
        dedupKey: reviewTarget.dedupKey,
        title: reviewTarget.title,
        scopeLabel: reviewTarget.scopeLabel,
        status: targetStatus,
        note: reviewNote.trim(),
        dismissalReason: targetStatus === 'dismissed' ? dismissReason.trim() : undefined,
        followUpNote: followUpNote.trim() || undefined,
      });
      setFeedback(`Updated "${reviewTarget.title}" to ${targetStatus} and recorded in audit trail.`);
      setReviewTarget(null);
      window.setTimeout(() => setFeedback(null), 5000);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Failed to save review action.');
    }
  };

  const handleSaveConfig = async () => {
    await updateAnomalyConfig({
      incidentRateChangePct: Math.max(10, Math.min(300, Number(incRateDraft) || 50)),
      volumeChangePct: Math.max(10, Math.min(300, Number(volDraft) || 40)),
      minBaselineInspections: Math.max(3, Math.min(100, Number(minBaseDraft) || 5)),
      defaultPeriodDays: periodDays,
    });
    setFeedback('Operational insight thresholds updated and audited.');
    window.setTimeout(() => setFeedback(null), 4000);
  };

  return (
    <section id="operational-insights" aria-label={t('insights.title')}>
      <Card
        title={t('insights.title')}
        subtitle={t('insights.sub')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="navy" dot={false}>
              <ShieldCheck className="h-3 w-3 mr-1 inline" aria-hidden="true" />
              {t('insights.aggregateOnlyBadge')}
            </Badge>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
              onClick={() => setShowRules((p) => !p)}
            >
              {t('insights.rulesBtn')}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Privacy / Non-inference notice */}
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
            <Info className="h-3.5 w-3.5 inline mr-1.5 text-navy-700" aria-hidden="true" />
            {t('insights.safeguardNote')}
          </p>

          {feedback && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{feedback}</span>
            </div>
          )}

          {/* Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Select
              label={t('insights.periodLabel')}
              value={String(periodDays)}
              onChange={(e) => setPeriodDays(Number(e.target.value) as 7 | 14 | 30)}
              options={[
                { value: '7', label: 'Last 7 days vs prior 7 days' },
                { value: '14', label: 'Last 14 days vs prior 14 days' },
                { value: '30', label: 'Last 30 days vs prior 30 days' },
              ]}
            />
            <Select
              label="Taluk"
              value={talukFilter}
              onChange={(e) => {
                setTalukFilter(e.target.value);
                setCheckPostFilter('all');
              }}
              options={[
                { value: 'all', label: 'All 7 taluks' },
                ...SHIVAMOGGA_TALUKS.map((tlk) => ({ value: tlk, label: tlk })),
              ]}
            />
            <Select
              label="Check Post"
              value={checkPostFilter}
              onChange={(e) => setCheckPostFilter(e.target.value)}
              options={[
                { value: 'all', label: 'District / All posts' },
                ...checkPosts
                  .filter((cp) => talukFilter === 'all' || cp.taluk === talukFilter)
                  .map((cp) => ({ value: cp.id, label: cp.name.split(',')[0].trim() })),
              ]}
            />
            <Select
              label="Review Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | InsightReviewStatus)}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'open', label: 'Open / Needs review' },
                { value: 'reviewed', label: 'Reviewed' },
                { value: 'dismissed', label: 'Dismissed' },
                { value: 'resolved', label: 'Resolved' },
              ]}
            />
          </div>

          <StatStrip
            label={t('insights.title')}
            items={[
              {
                label: t('insights.stat.open'),
                value: openCount,
                tone: openCount > 0 ? 'amber' : 'green',
              },
              { label: t('insights.stat.activity'), value: activityCount },
              { label: t('insights.stat.dataQuality'), value: dataQualityCount, tone: 'amber' },
              { label: t('insights.stat.reviewed'), value: reviewedCount, tone: 'green' },
              {
                label: t('insights.stat.unrecordedDays'),
                value: `${analysis.unrecordedDaysCurrent} / ${analysis.periodDays}`,
              },
            ]}
          />

          <p className="text-[11px] text-slate-600">{analysis.dataQualityNote}</p>

          {/* Transparent rules & configurable threshold drawer */}
          {showRules && (
            <div className="rounded-lg border border-navy-200 bg-navy-50/40 p-3.5 space-y-3">
              <p className="text-xs font-bold text-navy-900">
                Configurable Detection Rules & Thresholds (Zero AI / Black-Box Scoring)
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                {ANOMALY_RULE_DOCS.map((rule) => (
                  <div
                    key={rule.code}
                    className="rounded border border-slate-200 bg-white p-2.5 space-y-0.5"
                  >
                    <p className="font-semibold text-navy-900">{rule.title}</p>
                    <p className="text-slate-700">{rule.formula}</p>
                    <p className="text-slate-500">
                      <strong>Threshold:</strong> {rule.defaultThreshold}
                    </p>
                    <p className="text-emerald-800">{rule.safeguard}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-slate-200">
                <Input
                  label="Incident rate threshold (%)"
                  type="number"
                  min={10}
                  max={300}
                  value={incRateDraft}
                  onChange={(e) => setIncRateDraft(e.target.value)}
                  className="min-h-[38px] w-36"
                />
                <Input
                  label="Volume change threshold (%)"
                  type="number"
                  min={10}
                  max={300}
                  value={volDraft}
                  onChange={(e) => setVolDraft(e.target.value)}
                  className="min-h-[38px] w-36"
                />
                <Input
                  label="Min baseline inspections"
                  type="number"
                  min={3}
                  max={100}
                  value={minBaseDraft}
                  onChange={(e) => setMinBaseDraft(e.target.value)}
                  className="min-h-[38px] w-36"
                />
                <Button type="button" size="sm" onClick={handleSaveConfig}>
                  Apply thresholds
                </Button>
              </div>
            </div>
          )}

          {/* Insight cards */}
          {visibleInsights.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center space-y-1">
              <BarChart3 className="h-6 w-6 mx-auto text-slate-400" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-700">{t('insights.emptyTitle')}</p>
              <p className="text-xs text-slate-500">{t('insights.emptySub')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {visibleInsights.map((ins) => {
                const rev = insightReviews[ins.dedupKey];
                const revStatus: InsightReviewStatus = rev?.status ?? 'open';
                const expanded = expandedDataId === ins.id;
                return (
                  <article
                    key={ins.dedupKey}
                    className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={
                              ins.category === 'data_requires_review' ? 'amber' : 'navy'
                            }
                            dot={false}
                          >
                            {ins.category === 'data_requires_review'
                              ? t('insights.cat.dataReview')
                              : t('insights.cat.unusualActivity')}
                          </Badge>
                          <Badge variant={REVIEW_BADGE[revStatus]}>{revStatus}</Badge>
                        </div>
                        <h3 className="text-sm font-bold text-navy-900">{ins.title}</h3>
                        <p className="text-[11px] text-slate-500">
                          {ins.scopeLabel} • {ins.periodStart}..{ins.periodEnd} vs{' '}
                          {ins.comparisonStart}..{ins.comparisonEnd}
                        </p>
                      </div>
                      <AlertTriangle
                        className={`h-4 w-4 shrink-0 ${
                          ins.category === 'data_requires_review'
                            ? 'text-amber-600'
                            : 'text-navy-700'
                        }`}
                        aria-hidden="true"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5">
                        <p className="text-[10px] font-semibold text-slate-500">Baseline</p>
                        <p className="text-sm font-bold text-slate-800 tabular-nums">
                          {ins.baselineRate !== undefined
                            ? `${ins.baselineRate}`
                            : ins.baselineCount}
                        </p>
                        {ins.rateUnit && (
                          <p className="text-[9.5px] text-slate-500 truncate">{ins.rateUnit}</p>
                        )}
                      </div>
                      <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5">
                        <p className="text-[10px] font-semibold text-slate-500">Observed</p>
                        <p className="text-sm font-bold text-navy-900 tabular-nums">
                          {ins.observedRate !== undefined
                            ? `${ins.observedRate}`
                            : ins.observedCount}
                        </p>
                        {ins.rateUnit && (
                          <p className="text-[9.5px] text-slate-500 truncate">{ins.rateUnit}</p>
                        )}
                      </div>
                      <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5">
                        <p className="text-[10px] font-semibold text-slate-500">Change</p>
                        <p className="text-sm font-bold text-navy-900 tabular-nums">
                          {ins.percentDiff !== null
                            ? `${ins.percentDiff > 0 ? '+' : ''}${ins.percentDiff}%`
                            : `${ins.absoluteDiff > 0 ? '+' : ''}${ins.absoluteDiff}`}
                        </p>
                        <p className="text-[9.5px] text-slate-500 truncate">
                          Δ {ins.absoluteDiff > 0 ? '+' : ''}
                          {ins.absoluteDiff}
                        </p>
                      </div>
                    </div>

                    {/* Period comparison mini chart */}
                    <div className="h-32 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={ins.periodSeries}
                          margin={{ top: 4, right: 6, left: -24, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#334155' }} />
                          <YAxis tick={{ fontSize: 10, fill: '#334155' }} allowDecimals={false} />
                          <Tooltip />
                          <Legend wrapperStyle={{ fontSize: '10px' }} />
                          <Bar dataKey="baseline" name="Prior period" fill="#94a3b8" isAnimationActive={false} />
                          <Bar dataKey="current" name="Selected period" fill="#0f2547" isAnimationActive={false} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed">{ins.exactReason}</p>
                    <p className="text-[10.5px] text-slate-500">
                      <strong>Rule threshold:</strong> {ins.thresholdUsed}
                    </p>

                    {rev && (
                      <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-700 space-y-0.5">
                        <p className="font-semibold text-navy-900">
                          Status: {rev.status} • {formatDateTime(rev.reviewedAt)}
                        </p>
                        <p>{rev.note}</p>
                        {rev.dismissalReason && (
                          <p className="text-slate-600">
                            <strong>Dismissal reason:</strong> {rev.dismissalReason}
                          </p>
                        )}
                        {rev.followUpNotes.length > 0 && (
                          <p className="text-slate-600">
                            <strong>Follow-ups:</strong> {rev.followUpNotes.join(' | ')}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Supporting aggregate data toggle */}
                    {expanded && (
                      <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] space-y-1">
                        {Object.entries(ins.supportingData).map(([k, v]) => (
                          <div key={k} className="flex items-center justify-between gap-2">
                            <span className="text-slate-600">{k}</span>
                            <span className="font-mono font-semibold text-navy-900">{String(v)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        leftIcon={
                          expanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() => setExpandedDataId(expanded ? null : ins.id)}
                      >
                        Supporting data
                      </Button>
                      <Link
                        to={ins.suggestedReportLink}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-navy-900 hover:bg-slate-50"
                      >
                        Filtered report
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </Link>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => openReviewModal(ins, 'reviewed')}
                      >
                        Mark reviewed
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="success"
                        onClick={() => openReviewModal(ins, 'resolved')}
                      >
                        Resolve
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => openReviewModal(ins, 'dismissed')}
                      >
                        Dismiss
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      {/* Supervisory review modal */}
      <Modal
        open={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        title={`Insight Action — ${targetStatus}`}
        description={reviewTarget?.title}
        size="sm"
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setReviewTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" form="insight-review-form">
              Save review
            </Button>
          </>
        }
      >
        <form id="insight-review-form" onSubmit={handleSaveReview} className="space-y-3">
          {reviewError && (
            <p role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {reviewError}
            </p>
          )}
          <Select
            label="Review status"
            value={targetStatus}
            onChange={(e) => {
              setTargetStatus(e.target.value as InsightReviewStatus);
              setReviewError('');
            }}
            options={[
              { value: 'reviewed', label: 'Reviewed' },
              { value: 'resolved', label: 'Resolved' },
              { value: 'dismissed', label: 'Dismissed (reason required)' },
            ]}
          />
          {targetStatus === 'dismissed' && (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">
                Mandatory dismissal reason <span className="text-red-600">*</span>
              </span>
              <textarea
                required
                rows={2}
                value={dismissReason}
                onChange={(e) => {
                  setDismissReason(e.target.value);
                  setReviewError('');
                }}
                placeholder="e.g. Expected holiday traffic variation verified."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </label>
          )}
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Review note</span>
            <textarea
              rows={2}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="Summary of human supervisory review..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </label>
          <Input
            label="Follow-up note (optional)"
            value={followUpNote}
            onChange={(e) => setFollowUpNote(e.target.value)}
            placeholder="e.g. Recheck next 7-day cycle"
            className="min-h-[38px] text-xs"
          />
          <p className="text-[11px] text-slate-500">
            Attribution and timestamps are recorded immutably in the audit trail. No automatic enforcement action is triggered.
          </p>
        </form>
      </Modal>
    </section>
  );
}
