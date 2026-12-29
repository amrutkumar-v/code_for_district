import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  History,
  Map as MapIcon,
  MapPin,
  Pencil,
  Plus,
  Power,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react';
import { RosterManagementPanel } from '../components/checkposts/RosterManagementPanel';
import { WeeklyDeploymentPanel } from '../components/checkposts/WeeklyDeploymentPanel';
import {
  CheckPostLocationPicker,
  CheckPostOverviewMap,
  SHIVAMOGGA_CENTER,
} from '../components/field/CheckPostLocationMap';
import { computeStaffingSummary, getLocalTodayIso } from '../lib/deploymentEngine';
import {
  findTalukForCoordinates,
  isPointInShivamoggaDistrict,
  loadShivamoggaGeoBundle,
  type ShivamoggaGeoBundle,
} from '../lib/geoData';
import { formatDateTime } from '../components/command/commandUtils';
import { useI18n } from '../i18n';
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  PageHeader,
  Select,
  Table,
  type TableColumn, StatStrip } from '../components/ui';
import { useAppStore } from '../store';
import {
  CHECK_POST_CATEGORIES,
  SHIVAMOGGA_TALUKS,
  type AuditLogEntry,
  type CheckPost,
  type CheckPostCategory,
  type CheckPostDeploymentType,
  type CheckPostStatus,
  type CheckPostVerificationStatus,
} from '../types';
import { useEditVersion } from '../lib/conflicts';

type CheckPostsTab = 'registry' | 'weekly' | 'rosters' | 'audit';

interface CheckPostFormState {
  name: string;
  policeStation: string;
  jurisdiction: string;
  taluk: string;
  roadName: string;
  category: CheckPostCategory;
  deploymentType: CheckPostDeploymentType;
  operationalStartDate: string;
  operationalEndDate: string;
  requiredPersonnelStrength: string;
  status: CheckPostStatus;
  verificationStatus: CheckPostVerificationStatus;
  coordinateSource: string;
  lat: string;
  lng: string;
  officerIds: string[];
}

interface CheckPostRow {
  post: CheckPost;
  totalInspections: number;
  cleared: number;
  suspected: number;
  openIncidents: number;
  officerNames: string[];
}

const DEFAULT_FORM: CheckPostFormState = {
  name: '',
  policeStation: '',
  jurisdiction: '',
  taluk: 'Shivamogga',
  roadName: '',
  category: 'Highway',
  deploymentType: 'permanent',
  operationalStartDate: '',
  operationalEndDate: '',
  requiredPersonnelStrength: '2',
  status: 'active',
  verificationStatus: 'unverified',
  coordinateSource: '',
  lat: SHIVAMOGGA_CENTER[0].toFixed(6),
  lng: SHIVAMOGGA_CENTER[1].toFixed(6),
  officerIds: [],
};

const VERIFICATION_BADGE_META: Record<
  CheckPostVerificationStatus,
  { label: string; variant: 'cleared' | 'amber' | 'neutral' }
> = {
  verified_official: { label: 'Official verified', variant: 'cleared' },
  demo_placeholder: { label: 'Unverified location', variant: 'amber' },
  unverified: { label: 'Unverified coords', variant: 'neutral' },
};

function isOutsideShivamoggaArea(
  lat: number,
  lng: number,
  geoBundle: ShivamoggaGeoBundle | null
): boolean {
  const inside = isPointInShivamoggaDistrict(lat, lng, geoBundle);
  if (inside !== null) return !inside;
  return lat < 13.45 || lat > 14.66 || lng < 74.62 || lng > 75.88;
}

export function CheckPostsPage() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const users = useAppStore((s) => s.users);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const officerAssignments = useAppStore((s) => s.officerAssignments);
  const weeklyRosters = useAppStore((s) => s.weeklyRosters);
  const reinforcementRequests = useAppStore((s) => s.reinforcementRequests);
  const auditLogs = useAppStore((s) => s.auditLogs);
  const addCheckPost = useAppStore((s) => s.addCheckPost);
  const updateCheckPost = useAppStore((s) => s.updateCheckPost);
  const extendCheckPostDates = useAppStore((s) => s.extendCheckPostDates);

  const canEdit = currentUser?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab: CheckPostsTab =
    rawTab === 'weekly' || rawTab === 'rosters' || rawTab === 'audit' ? rawTab : 'registry';
  const setActiveTab = (next: CheckPostsTab) => {
    const nextParams = new URLSearchParams(searchParams);
    if (next === 'registry') nextParams.delete('tab');
    else nextParams.set('tab', next);
    setSearchParams(nextParams, { replace: true });
  };

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CheckPostStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | CheckPostCategory>('all');
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [talukFilter, setTalukFilter] = useState<string>('all');
  const [showOverviewMap, setShowOverviewMap] = useState(true);
  const [geoBundle, setGeoBundle] = useState<ShivamoggaGeoBundle | null>(null);

  useEffect(() => {
    let active = true;
    loadShivamoggaGeoBundle()
      .then((b) => {
        if (active) setGeoBundle(b);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<CheckPost | null>(null);
  const [form, setForm] = useState<CheckPostFormState>(DEFAULT_FORM);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const [toggleTarget, setToggleTarget] = useState<CheckPost | null>(null);
  const [extendTarget, setExtendTarget] = useState<CheckPost | null>(null);
  const [extendDate, setExtendDate] = useState('');
  const [extendReason, setExtendReason] = useState('');
  const [extendError, setExtendError] = useState('');
  useEditVersion(editingPost && `check_posts/${editingPost.id}`);
  useEditVersion(extendTarget && `check_posts/${extendTarget.id}`);
  useEditVersion(toggleTarget && `check_posts/${toggleTarget.id}`);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );

  const userMap = useMemo(() => {
    const map = new Map(users.map((u) => [u.id, u]));
    return map;
  }, [users]);

  const staffingSummary = useMemo(
    () => computeStaffingSummary(checkPosts, officerAssignments, reinforcementRequests),
    [checkPosts, officerAssignments, reinforcementRequests]
  );

  const staffingByPostId = useMemo(() => {
    return new Map(staffingSummary.byPost.map((row) => [row.post.id, row]));
  }, [staffingSummary]);

  const adminAuditLogs = useMemo(
    () =>
      auditLogs.filter(
        (entry) =>
          entry.entityType === 'check_post' ||
          entry.entityType === 'officer_assignment' ||
          entry.entityType === 'reinforcement_request' ||
          entry.entityType === 'personnel' ||
          entry.entityType === 'shift_definition' ||
          entry.entityType === 'weekly_roster' ||
          entry.entityType === 'roster_assignment'
      ),
    [auditLogs]
  );

  const policeStations = useMemo(() => {
    return Array.from(new Set(checkPosts.map((cp) => cp.policeStation))).sort();
  }, [checkPosts]);

  const rows = useMemo<CheckPostRow[]>(() => {
    return checkPosts.map((post) => {
      const postInspections = inspections.filter((i) => i.checkPostId === post.id);
      let cleared = 0;
      let suspected = 0;
      for (const ins of postInspections) {
        if (ins.result === 'suspected') suspected += 1;
        else cleared += 1;
      }
      const openIncidents = incidents.filter(
        (inc) => inc.checkPostId === post.id && inc.status !== 'closed'
      ).length;
      const officerNames = post.officerIds.map(
        (uid) => userMap.get(uid)?.name ?? uid
      );
      return {
        post,
        totalInspections: postInspections.length,
        cleared,
        suspected,
        openIncidents,
        officerNames,
      };
    });
  }, [checkPosts, inspections, incidents, userMap]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      const { post } = row;
      if (statusFilter !== 'all' && post.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && post.category !== categoryFilter) return false;
      if (stationFilter !== 'all' && post.policeStation !== stationFilter) return false;
      if (talukFilter !== 'all' && (post.taluk ?? '') !== talukFilter) return false;
      if (q) {
        const hay = `${post.name} ${post.policeStation} ${post.taluk ?? ''} ${post.roadName ?? ''} ${post.category} ${post.id} ${row.officerNames.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, statusFilter, categoryFilter, stationFilter, talukFilter, search]);

  const assignableUsers = useMemo(() => {
    return users.filter(
      (u) => u.role === 'officer' || form.officerIds.includes(u.id)
    );
  }, [users, form.officerIds]);

  const parsedLat = Number(form.lat);
  const parsedLng = Number(form.lng);
  const validFormCoords =
    form.lat.trim() !== '' &&
    form.lng.trim() !== '' &&
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLng) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLng >= -180 &&
    parsedLng <= 180;

  const openAddModal = () => {
    if (!canEdit) return;
    setEditingPost(null);
    setForm({
      ...DEFAULT_FORM,
      operationalStartDate: getLocalTodayIso(),
    });
    setFormErrors({});
    setModalOpen(true);
  };

  const openEditModal = (post: CheckPost) => {
    if (!canEdit) return;
    setEditingPost(post);
    setForm({
      name: post.name,
      policeStation: post.policeStation,
      jurisdiction: post.jurisdiction ?? '',
      taluk: post.taluk ?? findTalukForCoordinates(post.lat, post.lng, geoBundle) ?? 'Shivamogga',
      roadName: post.roadName ?? '',
      category: post.category,
      deploymentType: post.deploymentType ?? 'permanent',
      operationalStartDate: post.operationalStartDate ?? '',
      operationalEndDate: post.operationalEndDate ?? '',
      requiredPersonnelStrength: String(post.requiredPersonnelStrength ?? 2),
      status: post.status,
      verificationStatus: post.verificationStatus ?? 'unverified',
      coordinateSource: post.coordinateSource ?? '',
      lat: post.lat.toFixed(6),
      lng: post.lng.toFixed(6),
      officerIds: [...post.officerIds],
    });
    setFormErrors({});
    setModalOpen(true);
  };

  const openExtendModal = (post: CheckPost) => {
    if (!canEdit) return;
    setExtendTarget(post);
    setExtendDate(post.operationalEndDate || getLocalTodayIso());
    setExtendReason('');
    setExtendError('');
  };

  const handleConfirmExtend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !extendTarget) return;
    if (!extendDate.trim()) {
      setExtendError('Select a new operational end date.');
      return;
    }
    if (extendTarget.operationalStartDate && extendDate < extendTarget.operationalStartDate) {
      setExtendError('New end date must be on or after the operational start date.');
      return;
    }
    if (!extendReason.trim()) {
      setExtendError('Mandatory reason is required to extend operational dates.');
      return;
    }
    try {
      const updated = await extendCheckPostDates({
        checkPostId: extendTarget.id,
        newEndDate: extendDate.trim(),
        reason: extendReason.trim(),
      });
      if (updated) {
        setFeedback({
          kind: 'success',
          text: `Extended operational end date for "${updated.name}" to ${updated.operationalEndDate}.`,
        });
      }
      setExtendTarget(null);
      window.setTimeout(() => setFeedback(null), 5000);
    } catch (err) {
      setExtendError(err instanceof Error ? err.message : 'Failed to extend operational dates.');
    }
  };

  const handleToggleOfficer = (userId: string) => {
    setForm((prev) => ({
      ...prev,
      officerIds: prev.officerIds.includes(userId)
        ? prev.officerIds.filter((id) => id !== userId)
        : [...prev.officerIds, userId],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    const errors: Record<string, string> = {};
    if (!form.name.trim()) {
      errors.name = 'Check post name is required.';
    }
    if (!form.policeStation.trim()) {
      errors.policeStation = 'Police station name is required.';
    }
    const latNum = Number(form.lat);
    const lngNum = Number(form.lng);
    if (form.lat.trim() === '' || !Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
      errors.lat = 'Enter a valid latitude between -90 and 90.';
    }
    if (form.lng.trim() === '' || !Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      errors.lng = 'Enter a valid longitude between -180 and 180.';
    }
    const strengthNum = Math.round(Number(form.requiredPersonnelStrength));
    if (!Number.isFinite(strengthNum) || strengthNum < 1 || strengthNum > 50) {
      errors.requiredPersonnelStrength = 'Enter required strength between 1 and 50.';
    }
    if (
      form.operationalStartDate &&
      form.operationalEndDate &&
      form.operationalEndDate < form.operationalStartDate
    ) {
      errors.operationalEndDate = 'End date must be on or after the start date.';
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    const resolvedTaluk =
      form.taluk.trim() || findTalukForCoordinates(latNum, lngNum, geoBundle) || undefined;
    const sharedPayload = {
      name: form.name.trim(),
      policeStation: form.policeStation.trim(),
      jurisdiction: form.jurisdiction.trim() || undefined,
      taluk: resolvedTaluk,
      roadName: form.roadName.trim() || undefined,
      category: form.category,
      deploymentType: form.deploymentType,
      operationalStartDate: form.operationalStartDate.trim() || undefined,
      operationalEndDate: form.operationalEndDate.trim() || undefined,
      requiredPersonnelStrength: strengthNum,
      status: form.status,
      verificationStatus: form.verificationStatus,
      coordinateSource: form.coordinateSource.trim() || undefined,
      lat: Number(latNum.toFixed(6)),
      lng: Number(lngNum.toFixed(6)),
      officerIds: form.officerIds,
    };
    if (editingPost) {
      const updated = await updateCheckPost(editingPost.id, sharedPayload);
      if (updated) {
        setFeedback({
          kind: 'success',
          text: `Updated "${updated.name}" and synced officer assignments.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: 'Could not update the selected check post. It may have been removed.',
        });
      }
    } else {
      const created = await addCheckPost(sharedPayload);
      setFeedback({
        kind: 'success',
        text: `Added check post "${created.name}" (${created.status}).`,
      });
    }
    setModalOpen(false);
    window.setTimeout(() => setFeedback(null), 5000);
  };

  const handleConfirmToggleStatus = async () => {
    if (!canEdit || !toggleTarget) return;
    const nextStatus: CheckPostStatus =
      toggleTarget.status === 'active' ? 'inactive' : 'active';
    const updated = await updateCheckPost(toggleTarget.id, { status: nextStatus });
    if (updated) {
      setFeedback({
        kind: 'success',
        text: `"${updated.name}" is now marked ${nextStatus === 'active' ? 'Active' : 'Inactive'}.`,
      });
    } else {
      setFeedback({
        kind: 'error',
        text: 'Failed to update check post status.',
      });
    }
    setToggleTarget(null);
    window.setTimeout(() => setFeedback(null), 5000);
  };

  const columns: TableColumn<CheckPostRow>[] = [
    {
      key: 'post',
      header: 'Check Post',
      className: '!px-3 !py-2.5',
      headerClassName: '!px-3',
      render: (row) => {
        const vMeta =
          VERIFICATION_BADGE_META[row.post.verificationStatus ?? 'unverified'];
        const depType = row.post.deploymentType ?? 'permanent';
        const stRow = staffingByPostId.get(row.post.id);
        return (
          <div className="max-w-[250px] space-y-0.5">
            <div className="flex flex-wrap items-center gap-1">
              <p className="text-xs font-semibold text-navy-900 leading-snug">{row.post.name}</p>
              <Badge variant={depType === 'temporary' ? 'amber' : 'navy'} dot={false}>
                {depType === 'temporary'
                  ? t('deploy.type.temporary')
                  : t('deploy.type.permanent')}
              </Badge>
            </div>
            <p className="text-[11px] text-slate-600 truncate">
              {row.post.taluk ? `${row.post.taluk} • ` : ''}
              {row.post.policeStation} • {row.post.category}
            </p>
            {row.post.jurisdiction && (
              <p className="text-[10px] text-slate-600 truncate">
                {t('deploy.jurisdiction')}: {row.post.jurisdiction}
              </p>
            )}
            {row.post.roadName && (
              <p className="text-[10px] text-slate-600 truncate">Road: {row.post.roadName}</p>
            )}
            {(row.post.operationalStartDate || row.post.operationalEndDate) && (
              <p className="font-mono text-[10px] text-slate-500">
                {row.post.operationalStartDate || '—'} → {row.post.operationalEndDate || 'Open'}
                {stRow?.isTemporaryExpiringSoon && (
                  <span className="ml-1 font-sans font-semibold text-amber-800">
                    ({t('deploy.expiringSoon')})
                  </span>
                )}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span className="font-mono text-[10px] text-slate-500">
                {row.post.lat.toFixed(4)}, {row.post.lng.toFixed(4)}
              </span>
              <Badge variant={vMeta.variant} dot={false}>
                {vMeta.label}
              </Badge>
            </div>
            {row.post.updatedAt && (
              <p className="text-[10px] text-slate-400">
                Updated {formatDateTime(row.post.updatedAt)}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => (
        <Badge variant={row.post.status === 'active' ? 'active' : 'inactive'}>
          {row.post.status === 'active' ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'officers',
      header: 'Officers / Strength',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => {
        const stRow = staffingByPostId.get(row.post.id);
        const required = stRow?.required ?? row.post.requiredPersonnelStrength ?? 2;
        const assigned = stRow?.assignedCurrent ?? row.officerNames.length;
        const shortfall = stRow?.shortfall ?? 0;
        return (
          <div className="space-y-1 max-w-[180px]">
            <div className="flex flex-wrap items-center gap-1">
              <Badge variant={shortfall > 0 ? 'amber' : 'cleared'} dot={false}>
                {t('deploy.staffingRatio')
                  .replace('{assigned}', String(assigned))
                  .replace('{required}', String(required))}
              </Badge>
              {shortfall > 0 && (
                <Badge variant="reported" dot={false}>
                  {t('deploy.shortfall').replace('{count}', String(shortfall))}
                </Badge>
              )}
            </div>
            {row.officerNames.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {row.officerNames.map((name) => (
                  <Badge key={name} variant="navy" dot={false}>
                    {name}
                  </Badge>
                ))}
              </div>
            ) : (
              <Badge variant="amber" dot={false}>
                Unassigned
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      key: 'stats',
      header: 'Inspections',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1 max-w-[140px]">
          <Badge variant="neutral" dot={false}>
            {row.totalInspections} total
          </Badge>
          {row.suspected > 0 && (
            <Badge variant="suspected">{row.suspected} susp.</Badge>
          )}
        </div>
      ),
    },
    {
      key: 'openIncidents',
      header: 'Open',
      align: 'right',
      className: '!px-2 !py-2.5',
      headerClassName: '!px-2',
      render: (row) =>
        row.openIncidents > 0 ? (
          <Badge variant="reported">{row.openIncidents}</Badge>
        ) : (
          <span className="text-xs text-slate-500 tabular-nums">0</span>
        ),
    },
    ...(canEdit
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            className: '!px-3 !py-2.5',
            headerClassName: '!px-3',
            render: (row: CheckPostRow) => (
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  className="min-h-[34px] px-2.5"
                  leftIcon={<Pencil className="h-3.5 w-3.5" />}
                  onClick={() => openEditModal(row.post)}
                >
                  Edit
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="min-h-[34px] px-2.5"
                  leftIcon={<CalendarPlus className="h-3.5 w-3.5" />}
                  onClick={() => openExtendModal(row.post)}
                >
                  {t('deploy.extendBtn')}
                </Button>
                <Button
                  variant={row.post.status === 'active' ? 'ghost' : 'success'}
                  size="sm"
                  className="min-h-[34px] px-2.5"
                  leftIcon={<Power className="h-3.5 w-3.5" />}
                  onClick={() => setToggleTarget(row.post)}
                >
                  {row.post.status === 'active' ? 'Deactivate' : 'Activate'}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const activeCount = checkPosts.filter((cp) => cp.status === 'active').length;
  const unassignedCount = checkPosts.filter((cp) => cp.officerIds.length === 0).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('checkposts.title')}
        subtitle={t('checkposts.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              className="min-h-[44px] sm:min-h-[38px]"
              leftIcon={<MapIcon className="h-4 w-4" />}
              onClick={() => setShowOverviewMap((prev) => !prev)}
            >
              {showOverviewMap ? t('checkposts.hideMap') : t('checkposts.showMap')}
            </Button>
            {canEdit && (
              <Button
                size="sm"
                className="min-h-[44px] sm:min-h-[38px]"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={openAddModal}
              >
                {t('checkposts.addPost')}
              </Button>
            )}
          </div>
        }
      />

      {!canEdit && (
        <div className="flex items-start gap-2.5 rounded-xl border border-navy-100 bg-navy-50 px-4 py-3 text-sm text-navy-900">
          <AlertCircle className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
          <p>
            <strong>{t('common.readOnly')}:</strong> {t('checkposts.readOnlyAdmin')}
          </p>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.kind === 'success'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-red-300 bg-red-50 text-red-900'
          }`}
        >
          {feedback.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Registry figures */}
      <StatStrip
        label={t('checkposts.title')}
        items={[
          { label: t('checkposts.totalPosts'), value: checkPosts.length },
          { label: t('common.active'), value: activeCount, tone: 'green' },
          { label: t('common.inactive'), value: checkPosts.length - activeCount },
          { label: t('checkposts.withoutOfficer'), value: unassignedCount, tone: 'amber' },
          {
            label: t('personnel.stat.expiring'),
            value: staffingSummary.expiringSoonCount + staffingSummary.expiredNeedsRenewalCount,
            tone: staffingSummary.expiredNeedsRenewalCount > 0 ? 'red' : 'amber',
          },
          {
            label: t('personnel.stat.shortfall'),
            value: staffingSummary.totalShortfall,
            tone: staffingSummary.totalShortfall > 0 ? 'red' : 'green',
          },
        ]}
      />

      {/* Section tabs: Registry | Weekly Deployments | Admin Audit History */}
      <div
        role="tablist"
        aria-label={t('checkposts.title')}
        className="flex items-center gap-1.5 overflow-x-auto overflow-y-hidden border-b border-slate-200 pb-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'registry'}
          onClick={() => setActiveTab('registry')}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'registry'
              ? 'bg-navy-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
          {t('deploy.tab.registry')} ({checkPosts.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'weekly'}
          onClick={() => setActiveTab('weekly')}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'weekly'
              ? 'bg-navy-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
          {t('deploy.tab.weekly')} ({officerAssignments.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'rosters'}
          onClick={() => setActiveTab('rosters')}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'rosters'
              ? 'bg-navy-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          {t('roster.tabLabel')} ({weeklyRosters.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'audit'}
          onClick={() => setActiveTab('audit')}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'audit'
              ? 'bg-navy-900 text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          {t('deploy.tab.audit')} ({adminAuditLogs.length})
        </button>
      </div>

      {activeTab === 'weekly' && <WeeklyDeploymentPanel />}

      {activeTab === 'rosters' && <RosterManagementPanel />}

      {activeTab === 'audit' && (
        <Card
          title={t('deploy.tab.audit')}
          subtitle="Immutable record of checkpost creation, updates, date extensions, weekly deployments, early reassignments, and reinforcement approvals."
          padding="none"
        >
          <Table<AuditLogEntry>
            columns={[
              {
                key: 'time',
                header: 'Time',
                render: (entry) => (
                  <span className="font-mono text-[11px] text-slate-600 whitespace-nowrap">
                    {formatDateTime(entry.time)}
                  </span>
                ),
              },
              {
                key: 'actor',
                header: 'Actor',
                render: (entry) => (
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-navy-900">
                      {userMap.get(entry.actorId)?.name ?? entry.actorId}
                    </p>
                    <p className="text-[10px] uppercase tracking-wide text-slate-500">
                      {entry.actorRole}
                    </p>
                  </div>
                ),
              },
              {
                key: 'action',
                header: 'Entity / Action',
                render: (entry) => (
                  <div className="space-y-0.5">
                    <Badge variant="navy" dot={false}>
                      {entry.entityType}
                    </Badge>
                    <p className="font-mono text-[10px] text-slate-600">{entry.action}</p>
                  </div>
                ),
              },
              {
                key: 'summary',
                header: 'Details',
                render: (entry) => (
                  <div className="max-w-[380px] space-y-0.5">
                    <p className="text-xs text-slate-800">{entry.summary}</p>
                    {(entry.previousValue || entry.newValue) && (
                      <p className="font-mono text-[10px] text-slate-500">
                        {entry.previousValue ?? '—'} → {entry.newValue ?? '—'}
                      </p>
                    )}
                    {entry.reason && (
                      <p className="text-[11px] text-slate-600">
                        <strong>Reason:</strong> {entry.reason}
                      </p>
                    )}
                  </div>
                ),
              },
              {
                key: 'source',
                header: 'Record Source',
                align: 'right',
                render: (entry) => (
                  <Badge
                    variant={entry.source === 'server_authoritative' ? 'cleared' : 'neutral'}
                    dot={false}
                  >
                    {entry.source === 'server_authoritative' ? 'Server' : 'Local'}
                  </Badge>
                ),
              },
            ]}
            data={adminAuditLogs}
            keyExtractor={(entry) => entry.id}
            emptyMessage="No administrative audit events recorded yet."
          />
        </Card>
      )}

      {activeTab === 'registry' && (
        <>
      {/* Filters */}
      <Card
        title={t('checkposts.findPost')}
        action={
          <Button
            variant="ghost"
            size="sm"
            className="min-h-[40px]"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={() => {
              setSearch('');
              setStatusFilter('all');
              setCategoryFilter('all');
              setStationFilter('all');
              setTalukFilter('all');
            }}
          >
            Reset
          </Button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
          <Input
            label="Search"
            placeholder="Name, road, taluk, or officer"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            leftIcon={<Search className="h-4 w-4" />}
            className="min-h-[44px]"
          />
          <Select
            label="Taluk"
            value={talukFilter}
            onChange={(e) => setTalukFilter(e.target.value)}
            className="min-h-[44px]"
            options={[
              { value: 'all', label: 'All 7 taluks' },
              ...SHIVAMOGGA_TALUKS.map((t) => ({ value: t, label: t })),
            ]}
          />
          <Select
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | CheckPostStatus)}
            className="min-h-[44px]"
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
          />
          <Select
            label="Category"
            value={categoryFilter}
            onChange={(e) =>
              setCategoryFilter(e.target.value as 'all' | CheckPostCategory)
            }
            className="min-h-[44px]"
            options={[
              { value: 'all', label: 'All categories' },
              ...CHECK_POST_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
            ]}
          />
          <Select
            label="Police Station"
            value={stationFilter}
            onChange={(e) => setStationFilter(e.target.value)}
            className="min-h-[44px]"
            options={[
              { value: 'all', label: 'All police stations' },
              ...policeStations.map((ps) => ({ value: ps, label: ps })),
            ]}
          />
        </div>
      </Card>

      {/* Overview map */}
      {showOverviewMap && (
        <Card
          title="Locations"
          subtitle="Green (A) = Active, Grey (I) = Inactive. Click a pin for details."
        >
          <CheckPostOverviewMap
            posts={filteredRows.map((r) => r.post)}
            onSelectPost={canEdit ? (post) => openEditModal(post) : undefined}
          />
        </Card>
      )}

      {/* List: Table on desktop, cards on mobile */}
      <Card
        title="Registry"
        subtitle={`${filteredRows.length} check post(s) shown`}
        padding="none"
      >
        <div className="hidden lg:block">
          <Table
            columns={columns}
            data={filteredRows}
            keyExtractor={(row) => row.post.id}
            emptyMessage="No check posts match the selected filters."
          />
        </div>

        <div className="lg:hidden divide-y divide-slate-200">
          {filteredRows.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-slate-500">
              No check posts match the selected filters.
            </p>
          ) : (
            filteredRows.map((row) => {
              const vMeta =
                VERIFICATION_BADGE_META[row.post.verificationStatus ?? 'unverified'];
              const depType = row.post.deploymentType ?? 'permanent';
              const stRow = staffingByPostId.get(row.post.id);
              const required = stRow?.required ?? row.post.requiredPersonnelStrength ?? 2;
              const assigned = stRow?.assignedCurrent ?? row.officerNames.length;
              const shortfall = stRow?.shortfall ?? 0;
              return (
                <div key={row.post.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-semibold text-navy-900">
                          {row.post.name}
                        </p>
                        <Badge variant={depType === 'temporary' ? 'amber' : 'navy'} dot={false}>
                          {depType === 'temporary'
                            ? t('deploy.type.temporary')
                            : t('deploy.type.permanent')}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-600">
                        {row.post.taluk ? `${row.post.taluk} • ` : ''}
                        {row.post.policeStation} • {row.post.category}
                      </p>
                      {row.post.jurisdiction && (
                        <p className="text-[11px] text-slate-600">
                          {t('deploy.jurisdiction')}: {row.post.jurisdiction}
                        </p>
                      )}
                      {row.post.roadName && (
                        <p className="text-[11px] text-slate-600">
                          Road: {row.post.roadName}
                        </p>
                      )}
                      {(row.post.operationalStartDate || row.post.operationalEndDate) && (
                        <p className="font-mono text-[10.5px] text-slate-500">
                          {row.post.operationalStartDate || '—'} → {row.post.operationalEndDate || 'Open'}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="font-mono text-[11px] text-slate-500">
                          {row.post.lat.toFixed(5)}, {row.post.lng.toFixed(5)}
                        </span>
                        <Badge variant={vMeta.variant} dot={false}>
                          {vMeta.label}
                        </Badge>
                      </div>
                      {row.post.updatedAt && (
                        <p className="text-[10.5px] text-slate-400">
                          Updated {formatDateTime(row.post.updatedAt)}
                        </p>
                      )}
                    </div>
                    <Badge variant={row.post.status === 'active' ? 'active' : 'inactive'}>
                      {row.post.status === 'active' ? 'Active' : 'Inactive'}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={shortfall > 0 ? 'amber' : 'cleared'} dot={false}>
                      {t('deploy.staffingRatio')
                        .replace('{assigned}', String(assigned))
                        .replace('{required}', String(required))}
                    </Badge>
                    {shortfall > 0 && (
                      <Badge variant="reported" dot={false}>
                        {t('deploy.shortfall').replace('{count}', String(shortfall))}
                      </Badge>
                    )}
                    <Badge variant="neutral" dot={false}>
                      {row.totalInspections} inspections
                    </Badge>
                    {row.suspected > 0 && (
                      <Badge variant="suspected">{row.suspected} suspected</Badge>
                    )}
                    {row.openIncidents > 0 && (
                      <Badge variant="reported">{row.openIncidents} open incident(s)</Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700">
                    <Users className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    {row.officerNames.length > 0 ? (
                      row.officerNames.join(', ')
                    ) : (
                      <span className="text-amber-800 font-medium">No officers assigned</span>
                    )}
                  </div>

                  {canEdit && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Button
                        variant="secondary"
                        className="min-h-[44px] flex-1"
                        leftIcon={<Pencil className="h-4 w-4" />}
                        onClick={() => openEditModal(row.post)}
                      >
                        Edit post
                      </Button>
                      <Button
                        variant="secondary"
                        className="min-h-[44px] flex-1"
                        leftIcon={<CalendarPlus className="h-4 w-4" />}
                        onClick={() => openExtendModal(row.post)}
                      >
                        {t('deploy.extendBtn')}
                      </Button>
                      <Button
                        variant={row.post.status === 'active' ? 'secondary' : 'success'}
                        className="min-h-[44px] flex-1"
                        leftIcon={<Power className="h-4 w-4" />}
                        onClick={() => setToggleTarget(row.post)}
                      >
                        {row.post.status === 'active' ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </Card>
        </>
      )}

      {/* Add / Edit Check Post Modal (Admin only) */}
      <Modal
        open={modalOpen && canEdit}
        onClose={() => setModalOpen(false)}
        title={editingPost ? `Edit Check Post — ${editingPost.id}` : 'Add Check Post'}
        description="Fill required details, click or drag on the map to pick coordinates, and assign officers."
        size="xl"
        footer={
          <>
            <Button
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="checkpost-form"
              className="min-h-[44px]"
            >
              {editingPost ? 'Save changes' : 'Create check post'}
            </Button>
          </>
        }
      >
        <form id="checkpost-form" onSubmit={handleSave} className="space-y-5" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Check Post Name"
              required
              placeholder="e.g. Tunga Bridge Approach, Shivamogga"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              error={formErrors.name}
              className="min-h-[44px]"
            />
            <Input
              label="Police Station"
              required
              placeholder="e.g. Shivamogga Rural PS"
              value={form.policeStation}
              onChange={(e) =>
                setForm((p) => ({ ...p, policeStation: e.target.value }))
              }
              error={formErrors.policeStation}
              className="min-h-[44px]"
            />
            <Select
              label="Taluk"
              value={form.taluk}
              onChange={(e) => setForm((p) => ({ ...p, taluk: e.target.value }))}
              className="min-h-[44px]"
              options={[
                ...SHIVAMOGGA_TALUKS.map((t) => ({ value: t, label: t })),
                { value: 'Outside / Border', label: 'Outside / Border' },
              ]}
            />
            <Input
              label="Road Name / Ref"
              placeholder="e.g. NH 69 / SH 57"
              value={form.roadName}
              onChange={(e) => setForm((p) => ({ ...p, roadName: e.target.value }))}
              className="min-h-[44px]"
            />
            <Select
              label="Coordinate Verification"
              value={form.verificationStatus}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  verificationStatus: e.target.value as CheckPostVerificationStatus,
                }))
              }
              className="min-h-[44px]"
              options={[
                { value: 'demo_placeholder', label: 'Demonstration placeholder (not official)' },
                { value: 'verified_official', label: 'Official police-verified coordinates' },
                { value: 'unverified', label: 'Unverified / pending confirmation' },
              ]}
            />
            <Input
              label="Coordinate Source Note"
              placeholder="e.g. District police survey / OSM road"
              value={form.coordinateSource}
              onChange={(e) =>
                setForm((p) => ({ ...p, coordinateSource: e.target.value }))
              }
              className="min-h-[44px]"
            />
            <Select
              label="Category"
              value={form.category}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  category: e.target.value as CheckPostCategory,
                }))
              }
              className="min-h-[44px]"
              options={CHECK_POST_CATEGORIES.map((cat) => ({
                value: cat,
                label: cat,
              }))}
            />
            <Select
              label="Status"
              value={form.status}
              onChange={(e) =>
                setForm((p) => ({ ...p, status: e.target.value as CheckPostStatus }))
              }
              className="min-h-[44px]"
              options={[
                { value: 'active', label: 'Active' },
                { value: 'inactive', label: 'Inactive' },
              ]}
            />
            <Select
              label={t('deploy.typeLabel')}
              value={form.deploymentType}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  deploymentType: e.target.value as CheckPostDeploymentType,
                }))
              }
              className="min-h-[44px]"
              options={[
                { value: 'permanent', label: t('deploy.type.permanent') },
                { value: 'temporary', label: t('deploy.type.temporary') },
              ]}
            />
            <Input
              label={t('deploy.jurisdiction')}
              placeholder="e.g. Shivamogga Rural Sub-Division"
              value={form.jurisdiction}
              onChange={(e) =>
                setForm((p) => ({ ...p, jurisdiction: e.target.value }))
              }
              className="min-h-[44px]"
            />
            <Input
              label={t('deploy.startDate')}
              type="date"
              value={form.operationalStartDate}
              onChange={(e) =>
                setForm((p) => ({ ...p, operationalStartDate: e.target.value }))
              }
              className="min-h-[44px]"
            />
            <Input
              label={t('deploy.endDate')}
              type="date"
              value={form.operationalEndDate}
              onChange={(e) =>
                setForm((p) => ({ ...p, operationalEndDate: e.target.value }))
              }
              error={formErrors.operationalEndDate}
              className="min-h-[44px]"
            />
            <Input
              label={t('deploy.requiredStrength')}
              type="number"
              min={1}
              max={50}
              required
              value={form.requiredPersonnelStrength}
              onChange={(e) =>
                setForm((p) => ({ ...p, requiredPersonnelStrength: e.target.value }))
              }
              error={formErrors.requiredPersonnelStrength}
              className="min-h-[44px]"
            />
          </div>

          {/* Coordinates + Interactive Leaflet Picker */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-navy-700" aria-hidden="true" />
                <span className="text-xs font-semibold text-slate-800">
                  Location Coordinates (Click map or drag pin)
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-[40px]"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    lat: SHIVAMOGGA_CENTER[0].toFixed(6),
                    lng: SHIVAMOGGA_CENTER[1].toFixed(6),
                  }))
                }
              >
                Center on Shivamogga
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Latitude"
                required
                type="number"
                step="0.000001"
                value={form.lat}
                onChange={(e) => setForm((p) => ({ ...p, lat: e.target.value }))}
                error={formErrors.lat}
                className="min-h-[44px] font-mono"
              />
              <Input
                label="Longitude"
                required
                type="number"
                step="0.000001"
                value={form.lng}
                onChange={(e) => setForm((p) => ({ ...p, lng: e.target.value }))}
                error={formErrors.lng}
                className="min-h-[44px] font-mono"
              />
            </div>

            {validFormCoords && isOutsideShivamoggaArea(parsedLat, parsedLng, geoBundle) && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
                <p>
                  These coordinates lie outside the verified Shivamogga district boundary (OSM rel/2020649). Please confirm they are intentional.
                </p>
              </div>
            )}

            <CheckPostLocationPicker
              lat={parsedLat}
              lng={parsedLng}
              status={form.status}
              existingPosts={checkPosts}
              editingPostId={editingPost?.id}
              onChange={(lat, lng) => {
                const detectedTaluk = findTalukForCoordinates(lat, lng, geoBundle);
                setForm((p) => ({
                  ...p,
                  lat: lat.toFixed(6),
                  lng: lng.toFixed(6),
                  taluk: detectedTaluk ?? p.taluk,
                }));
                setFormErrors((prev) => {
                  const { lat: _l, lng: _g, ...rest } = prev;
                  return rest;
                });
              }}
            />
          </div>

          {/* Officer assignment */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Assign Officers ({form.officerIds.length} selected)
              </span>
              <span className="text-[11px] text-slate-500">
                Reassigning an officer automatically removes them from their previous post.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {assignableUsers.map((user) => {
                const checked = form.officerIds.includes(user.id);
                const currentPost = user.checkPostId
                  ? checkPosts.find((cp) => cp.id === user.checkPostId)
                  : undefined;
                const willMove =
                  checked &&
                  currentPost &&
                  currentPost.id !== editingPost?.id;

                return (
                  <label
                    key={user.id}
                    className={`flex min-h-[48px] items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                      checked
                        ? 'border-navy-600 bg-navy-50 text-navy-900'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleOfficer(user.id)}
                      className="mt-0.5 h-4 w-4 accent-navy-800"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-navy-900">{user.name}</p>
                      <p className="text-[11px] text-slate-600">
                        {currentPost
                          ? willMove
                            ? `Will move from: ${currentPost.policeStation}`
                            : `Assigned: ${currentPost.policeStation}`
                          : 'Currently unassigned'}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </form>
      </Modal>

      {/* Extend Operational Dates Modal (Admin only) */}
      <Modal
        open={Boolean(extendTarget) && canEdit}
        onClose={() => setExtendTarget(null)}
        title={t('deploy.extendTitle')}
        description={extendTarget?.name}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => setExtendTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="extend-checkpost-form"
              className="min-h-[44px]"
            >
              {t('deploy.extendBtn')}
            </Button>
          </>
        }
      >
        <form id="extend-checkpost-form" onSubmit={handleConfirmExtend} className="space-y-4">
          {extendError && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {extendError}
            </div>
          )}
          <div className="text-xs text-slate-600">
            Current end date:{' '}
            <span className="font-mono font-semibold text-navy-900">
              {extendTarget?.operationalEndDate || 'Open'}
            </span>
          </div>
          <Input
            label={t('deploy.newEndDate')}
            type="date"
            required
            value={extendDate}
            onChange={(e) => {
              setExtendDate(e.target.value);
              setExtendError('');
            }}
            className="min-h-[44px]"
          />
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">
              {t('deploy.extendReason')} <span className="text-red-600">*</span>
            </span>
            <textarea
              required
              rows={3}
              value={extendReason}
              onChange={(e) => {
                setExtendReason(e.target.value);
                setExtendError('');
              }}
              placeholder="e.g. Extended election vigilance per district directive."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-100"
            />
          </label>
          <p className="text-[11px] text-slate-500">
            Extension is logged in the administrative audit history. Operational coverage never terminates automatically.
          </p>
        </form>
      </Modal>

      {/* Activate / Deactivate Confirmation Modal */}
      <Modal
        open={Boolean(toggleTarget)}
        onClose={() => setToggleTarget(null)}
        title={
          toggleTarget?.status === 'active'
            ? 'Deactivate Check Post?'
            : 'Activate Check Post?'
        }
        description={toggleTarget?.name}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => setToggleTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant={toggleTarget?.status === 'active' ? 'danger' : 'success'}
              className="min-h-[44px]"
              onClick={handleConfirmToggleStatus}
            >
              {toggleTarget?.status === 'active' ? 'Yes, deactivate' : 'Yes, activate'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">
          {toggleTarget?.status === 'active'
            ? 'Deactivating marks this check post as Inactive on the dashboard and map. Historical inspections remain preserved.'
            : 'Activating marks this check post as Active for ongoing election monitoring and inspections.'}
        </p>
      </Modal>
    </div>
  );
}
