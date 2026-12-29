import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet';
import {
  AlertTriangle,
  ExternalLink,
  Info,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
} from '../components/ui';
import {
  CATEGORY_LABELS,
  INCIDENT_STATUS_META,
  INSPECTION_RESULT_META,
  SHIVAMOGGA_CENTER,
  SHIVAMOGGA_DEFAULT_ZOOM,
  formatDateTime,
} from '../components/command/commandUtils';
import {
  JOURNEY_STATUS_META,
  getEffectiveJourneyStatus,
  getObservedCheckpostSequence,
} from '../lib/journeyEngine';
import { useAppStore } from '../store';
import type { CheckPost, Incident, IncidentStatus } from '../types';

type PostStatusFilter = 'all' | 'active' | 'inactive';
type IncidentStatusFilter = 'all' | 'has_open' | IncidentStatus;

interface EnrichedCheckPost {
  post: CheckPost;
  officerNames: string[];
  totalInspections: number;
  clearedCount: number;
  documentIssueCount: number;
  suspectedCount: number;
  allIncidents: Incident[];
  openIncidents: Incident[];
  reportedIncidents: Incident[];
  filteredIncidents: Incident[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createCheckPostIcon(item: EnrichedCheckPost, isSelected: boolean): L.DivIcon {
  const isActive = item.post.status === 'active';
  const dotBg = isActive ? '#059669' : '#64748b';
  const borderColor = isSelected ? '#0f1f3d' : isActive ? '#047857' : '#475569';
  const ring = isSelected ? '0 0 0 3px rgba(30, 58, 109, 0.35), 0 4px 10px rgba(15, 31, 61, 0.25)' : '0 2px 6px rgba(15, 31, 61, 0.22)';
  const shortName = item.post.name.split(',')[0].trim();
  const statusText = isActive ? 'Active' : 'Inactive';
  const incCount = item.filteredIncidents.length;

  const html = `
    <div style="display:inline-flex;align-items:center;gap:6px;background:#ffffff;border:2px solid ${borderColor};border-radius:9999px;padding:3px 9px 3px 6px;box-shadow:${ring};white-space:nowrap;font-family:Inter,ui-sans-serif,system-ui,sans-serif;">
      <span style="width:10px;height:10px;border-radius:9999px;background:${dotBg};flex-shrink:0;display:inline-block;"></span>
      <span style="font-size:11px;font-weight:700;color:#0f1f3d;line-height:1;">${escapeHtml(shortName.length > 22 ? shortName.slice(0, 21) + '…' : shortName)}</span>
      <span style="font-size:10px;font-weight:600;color:${isActive ? '#065f46' : '#475569'};background:${isActive ? '#ecfdf5' : '#f1f5f9'};padding:1px 5px;border-radius:9999px;line-height:1.2;">${statusText}</span>
      ${
        incCount > 0
          ? `<span style="font-size:10px;font-weight:700;color:#991b1b;background:#fee2e2;border:1px solid #fca5a5;padding:1px 5px;border-radius:9999px;line-height:1.2;">${incCount} inc</span>`
          : ''
      }
    </div>
  `;

  return L.divIcon({
    className: 'ecpms-cp-marker',
    html,
    iconSize: undefined,
    iconAnchor: [24, 14],
    popupAnchor: [40, -14],
  });
}

function createIncidentPinIcon(incident: Incident): L.DivIcon {
  const isClosed = incident.status === 'closed';
  const bg = isClosed ? '#475569' : incident.status === 'reported' ? '#dc2626' : '#d97706';
  const label = isClosed
    ? 'Closed'
    : incident.status === 'reported'
      ? 'Reported'
      : incident.status === 'acknowledged'
        ? 'Ack.'
        : 'Inv.';
  const cat = CATEGORY_LABELS[incident.category];

  const html = `
    <div style="display:inline-flex;align-items:center;gap:4px;background:${bg};color:#ffffff;border:2px solid #ffffff;border-radius:6px;padding:2px 6px;box-shadow:0 2px 6px rgba(15,23,42,0.32);white-space:nowrap;font-family:Inter,ui-sans-serif,system-ui,sans-serif;font-size:10px;font-weight:700;line-height:1.2;">
      <span>!</span>
      <span>${escapeHtml(cat)} • ${label}</span>
    </div>
  `;

  return L.divIcon({
    className: 'ecpms-inc-marker',
    html,
    iconSize: undefined,
    iconAnchor: [16, 12],
    popupAnchor: [20, -10],
  });
}

/** Deterministic vertical stagger below parent check post so multiple incident pins never cover its label pill. */
function getIncidentDisplayCoords(
  post: CheckPost,
  index: number,
  _total: number
): [number, number] {
  const latOffset = 0.052 + index * 0.05;
  const lngOffset = index % 2 === 0 ? 0.025 : 0.065;
  return [post.lat - latOffset, post.lng + lngOffset];
}

interface MapControllerProps {
  mapRef: React.MutableRefObject<L.Map | null>;
  selectedPost: CheckPost | null;
  visiblePosts: CheckPost[];
  fitTrigger: number;
  resetTrigger: number;
}

function MapController({
  mapRef,
  selectedPost,
  visiblePosts,
  fitTrigger,
  resetTrigger,
}: MapControllerProps) {
  const map = useMap();

  useEffect(() => {
    mapRef.current = map;
    return () => {
      mapRef.current = null;
    };
  }, [map, mapRef]);

  useEffect(() => {
    if (selectedPost) {
      map.flyTo([selectedPost.lat, selectedPost.lng], Math.max(map.getZoom(), 11), {
        duration: 0.45,
      });
    }
  }, [map, selectedPost]);

  useEffect(() => {
    if (fitTrigger === 0 || visiblePosts.length === 0) return;
    if (visiblePosts.length === 1) {
      map.flyTo([visiblePosts[0].lat, visiblePosts[0].lng], 12, { duration: 0.4 });
      return;
    }
    const bounds = L.latLngBounds(visiblePosts.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 12 });
  }, [map, fitTrigger, visiblePosts]);

  useEffect(() => {
    if (resetTrigger === 0) return;
    map.setView(SHIVAMOGGA_CENTER, SHIVAMOGGA_DEFAULT_ZOOM, { animate: true });
  }, [map, resetTrigger]);

  return null;
}

export function MapPage() {
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const users = useAppStore((s) => s.users);
  const journeys = useAppStore((s) => s.journeys);
  const journeyEvents = useAppStore((s) => s.journeyEvents);
  const journeyGraceMinutes = useAppStore((s) => s.journeyGraceMinutes);

  const [searchQuery, setSearchQuery] = useState('');
  const [postStatusFilter, setPostStatusFilter] = useState<PostStatusFilter>('all');
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [incidentStatusFilter, setIncidentStatusFilter] =
    useState<IncidentStatusFilter>('all');
  const [showIncidentPins, setShowIncidentPins] = useState<boolean>(true);
  const [searchParams] = useSearchParams();
  const initialPostParam = searchParams.get('post');
  const initialJourneyParam = searchParams.get('journey');
  const [showJourneyLayer, setShowJourneyLayer] = useState<boolean>(
    Boolean(initialJourneyParam)
  );
  const [selectedJourneyId, setSelectedJourneyId] = useState<string>(
    () => (initialJourneyParam && journeys.some((j) => j.id === initialJourneyParam) ? initialJourneyParam : 'all_active')
  );
  const [selectedPostId, setSelectedPostId] = useState<string | null>(
    () => (initialPostParam && checkPosts.some((cp) => cp.id === initialPostParam) ? initialPostParam : null)
  );
  const [fitTrigger, setFitTrigger] = useState(0);
  const [resetTrigger, setResetTrigger] = useState(0);
  const [tileError, setTileError] = useState(false);

  const mapRef = useRef<L.Map | null>(null);

  const userNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(u.id, u.name);
    return map;
  }, [users]);

  const inspectionMap = useMemo(() => {
    const map = new Map<string, (typeof inspections)[number]>();
    for (const ins of inspections) map.set(ins.id, ins);
    return map;
  }, [inspections]);

  const policeStations = useMemo(() => {
    return Array.from(new Set(checkPosts.map((cp) => cp.policeStation))).sort();
  }, [checkPosts]);

  const enrichedPosts = useMemo<EnrichedCheckPost[]>(() => {
    return checkPosts.map((post) => {
      const postInspections = inspections.filter((i) => i.checkPostId === post.id);
      let clearedCount = 0;
      let documentIssueCount = 0;
      let suspectedCount = 0;
      for (const ins of postInspections) {
        if (ins.result === 'document_issue') documentIssueCount += 1;
        else if (ins.result === 'suspected') suspectedCount += 1;
        else clearedCount += 1;
      }

      const allIncidents = incidents
        .filter((inc) => inc.checkPostId === post.id)
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      const openIncidents = allIncidents.filter((inc) => inc.status !== 'closed');
      const reportedIncidents = allIncidents.filter(
        (inc) => inc.status === 'reported'
      );

      const filteredIncidents = allIncidents.filter((inc) => {
        if (incidentStatusFilter === 'all') return true;
        if (incidentStatusFilter === 'has_open') return inc.status !== 'closed';
        return inc.status === incidentStatusFilter;
      });

      const officerNames = post.officerIds.map(
        (id) => userNameMap.get(id) ?? id
      );

      return {
        post,
        officerNames,
        totalInspections: postInspections.length,
        clearedCount,
        documentIssueCount,
        suspectedCount,
        allIncidents,
        openIncidents,
        reportedIncidents,
        filteredIncidents,
      };
    });
  }, [checkPosts, inspections, incidents, userNameMap, incidentStatusFilter]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedPosts.filter((item) => {
      if (postStatusFilter !== 'all' && item.post.status !== postStatusFilter) {
        return false;
      }
      if (stationFilter !== 'all' && item.post.policeStation !== stationFilter) {
        return false;
      }
      if (incidentStatusFilter === 'has_open' && item.openIncidents.length === 0) {
        return false;
      }
      if (
        incidentStatusFilter !== 'all' &&
        incidentStatusFilter !== 'has_open' &&
        item.filteredIncidents.length === 0
      ) {
        return false;
      }
      if (!q) return true;

      const haystack = [
        item.post.name,
        item.post.policeStation,
        item.post.category,
        ...item.officerNames,
        ...item.allIncidents.map((inc) => {
          const ins = inspectionMap.get(inc.inspectionId);
          return `${inc.id} ${CATEGORY_LABELS[inc.category]} ${inc.description} ${ins?.vehicleNo ?? ''}`;
        }),
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [
    enrichedPosts,
    postStatusFilter,
    stationFilter,
    incidentStatusFilter,
    searchQuery,
    inspectionMap,
  ]);

  const selectedItem = useMemo(() => {
    if (!selectedPostId) return null;
    return enrichedPosts.find((item) => item.post.id === selectedPostId) ?? null;
  }, [enrichedPosts, selectedPostId]);

  const summary = useMemo(() => {
    const active = filteredPosts.filter((i) => i.post.status === 'active').length;
    const inactive = filteredPosts.length - active;
    const matchingIncidents = filteredPosts.reduce(
      (sum, i) => sum + i.filteredIncidents.length,
      0
    );
    const matchingInspections = filteredPosts.reduce(
      (sum, i) => sum + i.totalInspections,
      0
    );
    return { active, inactive, matchingIncidents, matchingInspections };
  }, [filteredPosts]);

  const hasFilters =
    searchQuery.trim() !== '' ||
    postStatusFilter !== 'all' ||
    stationFilter !== 'all' ||
    incidentStatusFilter !== 'all';

  const handleResetFiltersAndMap = () => {
    setSearchQuery('');
    setPostStatusFilter('all');
    setStationFilter('all');
    setIncidentStatusFilter('all');
    setSelectedPostId(null);
    setResetTrigger((n) => n + 1);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="GIS Command Map"
        subtitle="Interactive Leaflet & OpenStreetMap view of fictional Shivamogga district check posts and linked incidents."
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="navy">Monitoring</Badge>
            <Badge variant="amber">Sample locations • Simulated data</Badge>
            <Badge variant="active">Live store sync</Badge>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setFitTrigger((n) => n + 1)}
              disabled={filteredPosts.length === 0}
            >
              Fit visible posts
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={handleResetFiltersAndMap}
            >
              Reset map
            </Button>
          </div>
        }
      />

      {/* Prototype location disclaimer */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-navy-100 bg-navy-50 px-4 py-3 text-xs text-navy-900"
      >
        <Info className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
        <p>
          <strong>Location note:</strong> All check post coordinates shown below are{' '}
          <strong>fictional sample locations</strong> in Shivamogga District for this prototype.
          Incident markers (linked via dashed red lines) are displayed near their{' '}
          <strong>associated check post</strong>. Journey lines show{' '}
          <strong>observed checkpoint visits (solid navy)</strong> and{' '}
          <strong>declared next checkpoints (dashed amber)</strong> — they are{' '}
          <strong>not</strong> GPS tracking routes.
        </p>
      </div>

      {/* Filters & Search */}
      <Card padding="sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <Input
            label="Search"
            placeholder="Post, station, officer, vehicle…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}
          />
          <Select
            label="Check Post Status"
            value={postStatusFilter}
            onChange={(e) => setPostStatusFilter(e.target.value as PostStatusFilter)}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'active', label: 'Active only' },
              { value: 'inactive', label: 'Inactive only' },
            ]}
          />
          <Select
            label="Police Station"
            value={stationFilter}
            onChange={(e) => setStationFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All police stations' },
              ...policeStations.map((st) => ({ value: st, label: st })),
            ]}
          />
          <Select
            label="Incident Status"
            value={incidentStatusFilter}
            onChange={(e) =>
              setIncidentStatusFilter(e.target.value as IncidentStatusFilter)
            }
            options={[
              { value: 'all', label: 'All posts (any incident)' },
              { value: 'has_open', label: 'With open incidents' },
              { value: 'reported', label: 'With Reported incidents' },
              { value: 'acknowledged', label: 'With Acknowledged incidents' },
              { value: 'investigating', label: 'With Investigating incidents' },
              { value: 'closed', label: 'With Closed incidents' },
            ]}
          />
          <Select
            label="Journey Overlay"
            value={showJourneyLayer ? selectedJourneyId : 'off'}
            onChange={(e) => {
              const val = e.target.value;
              if (val === 'off') {
                setShowJourneyLayer(false);
              } else {
                setShowJourneyLayer(true);
                setSelectedJourneyId(val);
              }
            }}
            options={[
              { value: 'off', label: 'Hidden' },
              { value: 'all_active', label: 'Active & alert journeys' },
              ...journeys.map((j) => ({
                value: j.id,
                label: `${j.displayVehicleNumber ?? j.vehicleNumber} (${
                  JOURNEY_STATUS_META[
                    getEffectiveJourneyStatus(j, Date.now(), journeyGraceMinutes)
                  ].label
                })`,
              })),
            ]}
          />
        </div>

        <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="navy" dot={false}>
              {filteredPosts.length} / {checkPosts.length} posts
            </Badge>
            <Badge variant="active">{summary.active} Active</Badge>
            <Badge variant="inactive">{summary.inactive} Inactive</Badge>
            <Badge variant="neutral" dot={false}>
              {summary.matchingInspections} inspections
            </Badge>
            <Badge variant={summary.matchingIncidents > 0 ? 'suspected' : 'neutral'}>
              {summary.matchingIncidents} matching incidents
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-slate-700 font-medium cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showIncidentPins}
                onChange={(e) => setShowIncidentPins(e.target.checked)}
                className="h-4 w-4 accent-navy-800 rounded"
              />
              Show linked incident markers
            </label>
            {hasFilters && (
              <button
                type="button"
                onClick={handleResetFiltersAndMap}
                className="font-semibold text-navy-700 hover:text-navy-900 underline underline-offset-2 cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>
      </Card>

      {tileError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
          <p>
            Some OpenStreetMap background tiles could not be loaded (check internet connectivity). Check post markers and details remain fully interactive.
          </p>
        </div>
      )}

      {/* Map + Sidebar List / Details */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Card padding="none" className="xl:col-span-8 overflow-hidden">
          <div className="relative h-[440px] sm:h-[520px] xl:h-[600px] w-full bg-slate-100">
            <MapContainer
              center={SHIVAMOGGA_CENTER}
              zoom={SHIVAMOGGA_DEFAULT_ZOOM}
              scrollWheelZoom
              zoomControl={false}
              className="h-full w-full"
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                eventHandlers={{
                  tileerror: () => setTileError(true),
                }}
              />
              <MapController
                mapRef={mapRef}
                selectedPost={selectedItem?.post ?? null}
                visiblePosts={filteredPosts.map((i) => i.post)}
                fitTrigger={fitTrigger}
                resetTrigger={resetTrigger}
              />

              {filteredPosts.map((item) => {
                const { post } = item;
                const isSelected = selectedPostId === post.id;

                return (
                  <Marker
                    key={post.id}
                    position={[post.lat, post.lng]}
                    icon={createCheckPostIcon(item, isSelected)}
                    eventHandlers={{
                      click: () => setSelectedPostId(post.id),
                    }}
                  >
                    <Popup maxWidth={300}>
                      <div className="space-y-2 text-xs text-slate-800 min-w-[220px]">
                        <div>
                          <p className="font-bold text-sm text-navy-900 leading-snug">
                            {post.name}
                          </p>
                          <p className="text-slate-600 mt-0.5">
                            {post.policeStation} • {post.category}
                          </p>
                          <p className="text-[11px] font-medium mt-1">
                            Status:{' '}
                            <span
                              className={
                                post.status === 'active'
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-slate-600 font-semibold'
                              }
                            >
                              {post.status === 'active' ? 'Active' : 'Inactive'}
                            </span>{' '}
                            (Sample location)
                          </p>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-center border-y border-slate-200 py-1.5">
                          <div>
                            <p className="font-bold text-navy-900">{item.totalInspections}</p>
                            <p className="text-[10px] text-slate-500">Inspected</p>
                          </div>
                          <div>
                            <p className="font-bold text-amber-800">{item.documentIssueCount}</p>
                            <p className="text-[10px] text-slate-500">Doc issue</p>
                          </div>
                          <div>
                            <p className="font-bold text-red-700">{item.openIncidents.length}</p>
                            <p className="text-[10px] text-slate-500">Open inc.</p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] bg-slate-50 border border-slate-200 rounded px-2 py-1">
                          <span>
                            Arrivals:{' '}
                            <strong>
                              {
                                journeyEvents.filter(
                                  (ev) =>
                                    ev.eventType === 'CHECKPOINT_ARRIVED' &&
                                    (ev.actualCheckpostId ?? ev.checkpostId) === post.id
                                ).length
                              }
                            </strong>
                          </span>
                          <span className="text-amber-900">
                            Discrepancies:{' '}
                            <strong>
                              {
                                journeyEvents.filter(
                                  (ev) =>
                                    ev.eventType === 'ROUTE_DISCREPANCY' &&
                                    (ev.actualCheckpostId ?? ev.checkpostId) === post.id
                                ).length
                              }
                            </strong>
                          </span>
                        </div>

                        <div>
                          <p className="font-semibold text-slate-700">Assigned officers:</p>
                          <p className="text-slate-600">
                            {item.officerNames.length > 0
                              ? item.officerNames.join(', ')
                              : 'None assigned'}
                          </p>
                        </div>

                        {item.allIncidents.length > 0 && (
                          <div className="pt-1 border-t border-slate-100">
                            <p className="font-semibold text-slate-700 mb-1">
                              Linked incidents ({item.allIncidents.length}):
                            </p>
                            <ul className="space-y-1">
                              {item.allIncidents.slice(0, 3).map((inc) => (
                                <li key={inc.id} className="flex items-center justify-between gap-2">
                                  <span className="truncate">
                                    {CATEGORY_LABELS[inc.category]} ({INCIDENT_STATUS_META[inc.status].label})
                                  </span>
                                  <Link
                                    to={`/incidents/${inc.id}`}
                                    className="font-semibold text-navy-700 underline shrink-0"
                                  >
                                    Review
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </Popup>
                  </Marker>
                );
              })}

              {/* P2: Journey observed visits (solid navy) vs declared next checkpoint (dashed amber) */}
              {showJourneyLayer &&
                (() => {
                  const cpCoordMap = new Map<string, [number, number]>(
                    checkPosts.map((cp) => [cp.id, [cp.lat, cp.lng]])
                  );
                  const visibleJourneys =
                    selectedJourneyId === 'all_active'
                      ? journeys.filter(
                          (j) =>
                            j.status === 'ACTIVE' ||
                            j.status === 'DISCREPANCY' ||
                            j.status === 'OVERDUE' ||
                            j.status === 'ARRIVED'
                        )
                      : journeys.filter((j) => j.id === selectedJourneyId);

                  return visibleJourneys.map((journey) => {
                    const effStatus = getEffectiveJourneyStatus(
                      journey,
                      Date.now(),
                      journeyGraceMinutes
                    );
                    const obsSeq = getObservedCheckpostSequence(journey, journeyEvents);
                    const obsCoords = obsSeq
                      .map((id) => cpCoordMap.get(id))
                      .filter((c): c is [number, number] => Boolean(c));

                    const lastCoords = cpCoordMap.get(journey.lastSeenCheckpostId);
                    const nextCoords = journey.expectedNextCheckpostId
                      ? cpCoordMap.get(journey.expectedNextCheckpostId)
                      : undefined;
                    const showDeclaredLeg =
                      Boolean(lastCoords && nextCoords) &&
                      journey.lastSeenCheckpostId !== journey.expectedNextCheckpostId &&
                      journey.status !== 'COMPLETED' &&
                      journey.status !== 'CANCELLED';

                    return (
                      <Fragment key={`jrn-overlay-${journey.id}`}>
                        {obsCoords.length >= 2 && (
                          <Polyline
                            positions={obsCoords}
                            pathOptions={{
                              color: '#1e3a6d',
                              weight: 3.5,
                              opacity: 0.82,
                            }}
                          >
                            <Popup>
                              <div className="text-xs space-y-1">
                                <p className="font-bold text-navy-900">
                                  Observed visits: {journey.displayVehicleNumber ?? journey.vehicleNumber}
                                </p>
                                <p>
                                  Status: <strong>{JOURNEY_STATUS_META[effStatus].label}</strong>
                                </p>
                                <p className="text-[10px] text-slate-600">
                                  Straight-line link between recorded checkpost visits — NOT live GPS tracking.
                                </p>
                              </div>
                            </Popup>
                          </Polyline>
                        )}
                        {showDeclaredLeg && lastCoords && nextCoords && (
                          <Polyline
                            positions={[lastCoords, nextCoords]}
                            pathOptions={{
                              color:
                                effStatus === 'DISCREPANCY' || effStatus === 'OVERDUE'
                                  ? '#d97706'
                                  : '#274b8c',
                              weight: 2.5,
                              dashArray: '8 6',
                              opacity: 0.85,
                            }}
                          >
                            <Popup>
                              <div className="text-xs space-y-1">
                                <p className="font-bold text-amber-900">
                                  Declared next checkpoint ({journey.displayVehicleNumber ?? journey.vehicleNumber})
                                </p>
                                <p>Destination: {journey.declaredDestination}</p>
                                <p className="text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                                  Inferred line to declared checkpost — NOT actual vehicle location or GPS track.
                                </p>
                              </div>
                            </Popup>
                          </Polyline>
                        )}
                      </Fragment>
                    );
                  });
                })()}

              {/* Linked incident markers offset around their parent check post */}
              {showIncidentPins &&
                filteredPosts.flatMap((item) =>
                  item.filteredIncidents.map((inc, idx) => {
                    const pos = getIncidentDisplayCoords(
                      item.post,
                      idx,
                      item.filteredIncidents.length
                    );
                    const linkedIns = inspectionMap.get(inc.inspectionId);

                    return (
                      <Fragment key={inc.id}>
                        <Polyline
                          positions={[[item.post.lat, item.post.lng], pos]}
                          pathOptions={{
                            color: inc.status === 'closed' ? '#64748b' : '#dc2626',
                            weight: 1.5,
                            dashArray: '4 5',
                            opacity: 0.75,
                          }}
                        />
                        <Marker position={pos} icon={createIncidentPinIcon(inc)}>
                          <Popup maxWidth={290}>
                            <div className="space-y-1.5 text-xs text-slate-800 min-w-[210px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-red-800">
                                  Suspected violation • {CATEGORY_LABELS[inc.category]}
                                </span>
                              </div>
                              <p className="text-[11px] font-semibold text-slate-600">
                                Status: {INCIDENT_STATUS_META[inc.status].label}
                              </p>
                              <p className="text-slate-700 leading-snug">
                                {inc.description}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Check post: {item.post.name}
                                {linkedIns ? ` • ${linkedIns.vehicleNo}` : ''}
                              </p>
                              <p className="text-[10px] rounded bg-amber-50 border border-amber-200 px-2 py-1 text-amber-900">
                                Displayed near associated check post (not actual incident GPS coordinates).
                              </p>
                              <Link
                                to={`/incidents/${inc.id}`}
                                className="inline-flex items-center gap-1 font-semibold text-navy-700 underline pt-0.5"
                              >
                                Open incident details →
                              </Link>
                            </div>
                          </Popup>
                        </Marker>
                      </Fragment>
                    );
                  })
                )}
            </MapContainer>

            {/* Custom accessible zoom & reset controls */}
            <div
              className="absolute top-3 right-3 z-[400] flex flex-col gap-1.5"
              aria-label="Map controls"
            >
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => mapRef.current?.zoomIn()}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-navy-900 shadow-sm hover:bg-slate-50 cursor-pointer"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => mapRef.current?.zoomOut()}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-navy-900 shadow-sm hover:bg-slate-50 cursor-pointer"
              >
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Reset map view"
                onClick={() => setResetTrigger((n) => n + 1)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-navy-900 shadow-sm hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {filteredPosts.length === 0 && (
              <div className="pointer-events-none absolute inset-0 z-[350] flex items-center justify-center bg-slate-900/15 p-4">
                <div className="pointer-events-auto rounded-xl border border-slate-200 bg-white px-5 py-4 text-center shadow-lg max-w-sm">
                  <MapPin className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
                  <p className="mt-2 text-sm font-semibold text-navy-900">
                    No check posts match your filters
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Try clearing one or more filters to view district check posts.
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    onClick={handleResetFiltersAndMap}
                  >
                    Reset filters
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] text-slate-700">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
              Active check post
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-500" aria-hidden="true" />
              Inactive check post
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="h-2.5 w-2.5 rounded-xs bg-red-600" aria-hidden="true" />
              Reported incident (at CP)
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-600" aria-hidden="true" />
              Ack. / Investigating (at CP)
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-600" aria-hidden="true" />
              Closed incident (at CP)
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-4 border-t-2 border-navy-800" aria-hidden="true" />
              Observed visits (not GPS)
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-4 border-t-2 border-dashed border-amber-600" aria-hidden="true" />
              Declared next CP (not GPS)
            </span>
          </div>
        </Card>

        {/* Right column: Selected check post details + selectable directory */}
        <div className="xl:col-span-4 space-y-4">
          {selectedItem ? (
            <Card
              title={selectedItem.post.name}
              subtitle={`${selectedItem.post.policeStation} • ${selectedItem.post.category}`}
              action={
                <Badge variant={selectedItem.post.status === 'active' ? 'active' : 'inactive'}>
                  {selectedItem.post.status === 'active' ? 'Active' : 'Inactive'}
                </Badge>
              }
            >
              <div className="space-y-4">
                <p className="text-[11px] font-mono text-slate-500">
                  Sample coords: {selectedItem.post.lat.toFixed(4)}, {selectedItem.post.lng.toFixed(4)}
                </p>

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-center">
                    <p className="text-lg font-bold text-emerald-800 tabular-nums">
                      {selectedItem.clearedCount}
                    </p>
                    <p className="text-[11px] font-medium text-emerald-900">
                      {INSPECTION_RESULT_META.cleared.shortLabel}
                    </p>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-center">
                    <p className="text-lg font-bold text-amber-800 tabular-nums">
                      {selectedItem.documentIssueCount}
                    </p>
                    <p className="text-[11px] font-medium text-amber-900">
                      {INSPECTION_RESULT_META.document_issue.shortLabel}
                    </p>
                  </div>
                  <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-center">
                    <p className="text-lg font-bold text-red-800 tabular-nums">
                      {selectedItem.suspectedCount}
                    </p>
                    <p className="text-[11px] font-medium text-red-900">
                      {INSPECTION_RESULT_META.suspected.shortLabel}
                    </p>
                  </div>
                </div>

                <div className="space-y-1">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    Assigned Officers ({selectedItem.officerNames.length})
                  </p>
                  {selectedItem.officerNames.length > 0 ? (
                    <ul className="flex flex-wrap gap-1.5 pt-0.5">
                      {selectedItem.officerNames.map((name) => (
                        <Badge key={name} variant="navy" dot={false}>
                          {name}
                        </Badge>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">No officers assigned.</p>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <AlertTriangle className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
                    Incidents at Post ({selectedItem.allIncidents.length})
                  </p>
                  {selectedItem.allIncidents.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No incidents reported at this check post.
                    </p>
                  ) : (
                    <ul className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {selectedItem.allIncidents.map((inc) => {
                        const statusMeta = INCIDENT_STATUS_META[inc.status];
                        const linkedIns = inspectionMap.get(inc.inspectionId);
                        return (
                          <li
                            key={inc.id}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-semibold text-navy-900">
                                {CATEGORY_LABELS[inc.category]}
                              </span>
                              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                            </div>
                            <p className="text-slate-600 line-clamp-2">{inc.description}</p>
                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                              <span>
                                {linkedIns?.vehicleNo ?? inc.id} • {formatDateTime(inc.createdAt)}
                              </span>
                              <Link
                                to={`/incidents/${inc.id}`}
                                className="inline-flex items-center gap-1 font-semibold text-navy-700 hover:underline shrink-0"
                              >
                                Details
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </Link>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => setSelectedPostId(null)}
                    className="font-medium text-slate-600 hover:text-navy-900 cursor-pointer"
                  >
                    Clear selection
                  </button>
                  <Link
                    to="/incidents"
                    className="font-semibold text-navy-700 hover:text-navy-900"
                  >
                    All incidents →
                  </Link>
                </div>
              </div>
            </Card>
          ) : (
            <Card padding="sm">
              <div className="flex items-start gap-2.5 text-xs text-slate-600">
                <MapPin className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
                <p>
                  Select any check post marker on the map or in the list below to inspect assigned officers, outcome counts, and linked incidents.
                </p>
              </div>
            </Card>
          )}

          <Card
            title={`Check Posts (${filteredPosts.length})`}
            subtitle="Click a post to center the map"
            padding="none"
          >
            {filteredPosts.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">
                No check posts match the active filters.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 max-h-[340px] overflow-y-auto">
                {filteredPosts.map((item) => {
                  const isSelected = selectedPostId === item.post.id;
                  return (
                    <li key={item.post.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedPostId(item.post.id)}
                        className={[
                          'w-full text-left px-4 py-3 transition-colors cursor-pointer space-y-1',
                          isSelected ? 'bg-navy-50' : 'hover:bg-slate-50',
                        ].join(' ')}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold text-navy-900 leading-snug">
                            {item.post.name}
                          </span>
                          <Badge variant={item.post.status === 'active' ? 'active' : 'inactive'}>
                            {item.post.status === 'active' ? 'Active' : 'Inactive'}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-600">
                          {item.post.policeStation} • {item.post.category}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-600">
                          <span>{item.totalInspections} inspections</span>
                          <span>• {item.officerNames.length} officer(s)</span>
                          {item.reportedIncidents.length > 0 && (
                            <Badge variant="reported">
                              {item.reportedIncidents.length} reported
                            </Badge>
                          )}
                          {item.openIncidents.length > 0 && item.reportedIncidents.length === 0 && (
                            <Badge variant="amber">{item.openIncidents.length} open</Badge>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
