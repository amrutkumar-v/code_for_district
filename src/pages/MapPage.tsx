import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { JourneyReplayButton } from '../components/journey/JourneyReplay';
import { useWorkload } from '../components/analytics/useWorkload';
import { WorkloadPanel, INTENSITY_COLOR } from '../components/analytics/WorkloadPanel';
import L from 'leaflet';
import {
  CircleMarker,
  GeoJSON,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip as LeafletTooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  Crosshair,
  Info,
  Layers,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Plus,
  RotateCcw,
  Search,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  Select,
} from '../components/ui';
import { MarkerDeclutter } from '../components/gis/MarkerDeclutter';
import { PageHeader } from '../components/ui/PageHeader';
import { useI18n } from '../i18n';
import {
  CATEGORY_LABELS,
  INCIDENT_STATUS_META,
  formatDateTime,
} from '../components/command/commandUtils';
import { DistrictAnalyticsPanel } from '../components/gis/DistrictAnalyticsPanel';
import { RouteEstimatorPanel } from '../components/gis/RouteEstimatorPanel';
import {
  SHIVAMOGGA_DISTRICT_BOUNDS,
  findTalukForCoordinates,
  getFeatureLatLngBounds,
  isPointInShivamoggaDistrict,
  loadShivamoggaGeoBundle,
  type NeighbourDistrictProps,
  type PlaceProps,
  type RoadProps,
  type ShivamoggaGeoBundle,
  type TalukProps,
  type WaterProps,
} from '../lib/geoData';
import {
  computeDistrictGeoAnalytics,
  type GeoEventCategory,
} from '../lib/gisAnalytics';
import {
  JOURNEY_STATUS_META,
  getEffectiveJourneyStatus,
  getObservedCheckpostSequence,
} from '../lib/journeyEngine';
import { findLocalRouteEstimate } from '../lib/routingService';
import {
  ARRIVAL_CLASSIFICATION_META,
  ROUTE_SOURCE_META,
  formatDeviationText,
} from '../lib/travelTimeEngine';
import { useAppStore } from '../store';
import {
  SHIVAMOGGA_TALUKS,
  type CheckPost,
  type CheckPostVerificationStatus,
  type CheckpostRouteEstimate,
  type Incident,
  type IncidentStatus,
  type JourneyLeg,
  type TravelTimeAnomaly,
} from '../types';
import { useEditVersion } from '../lib/conflicts';

type PostStatusFilter = 'all' | 'active' | 'inactive';
type IncidentStatusFilter = 'all' | 'has_open' | IncidentStatus;
type SidebarTab = 'posts' | 'workload' | 'journeys' | 'routing';
type BasemapMode = 'osm' | 'vector';

interface LayerState {
  districtBoundary: boolean;
  talukBoundaries: boolean;
  neighbouringDistricts: boolean;
  roads: boolean;
  water: boolean;
  places: boolean;
  checkposts: boolean;
  incidents: boolean;
  journeyObserved: boolean;
  journeyEstimated: boolean;
  inspectionStats: boolean;
  discrepancyStats: boolean;
}

const DEFAULT_LAYERS: LayerState = {
  districtBoundary: true,
  talukBoundaries: true,
  neighbouringDistricts: true,
  roads: true,
  water: true,
  places: true,
  checkposts: true,
  incidents: true,
  journeyObserved: false,
  journeyEstimated: false,
  inspectionStats: false,
  discrepancyStats: true,
};

interface EnrichedCheckPost {
  post: CheckPost;
  talukName: string;
  officerNames: string[];
  totalInspections: number;
  todayInspections: number;
  clearedCount: number;
  suspectedCount: number;
  allIncidents: Incident[];
  openIncidents: Incident[];
  reportedIncidents: Incident[];
  filteredIncidents: Incident[];
  expectedArrivals: number;
  recordedArrivals: number;
  overdueJourneys: number;
  unresolvedDiscrepancies: number;
  travelTimeAnomalies: number;
  lastActivityAt: string | null;
}

const VERIFICATION_META: Record<
  CheckPostVerificationStatus,
  { label: string; variant: 'cleared' | 'amber' | 'neutral' }
> = {
  verified_official: { label: 'Official verified', variant: 'cleared' },
  demo_placeholder: { label: 'Unverified location', variant: 'amber' },
  unverified: { label: 'Unverified coords', variant: 'neutral' },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getEffectiveTaluk(post: CheckPost, geo: ShivamoggaGeoBundle | null): string {
  if (post.taluk && post.taluk.trim()) return post.taluk.trim();
  const detected = findTalukForCoordinates(post.lat, post.lng, geo);
  if (detected) return detected;
  return 'Shivamogga';
}

function createCheckPostIcon(
  item: EnrichedCheckPost,
  isSelected: boolean,
  showInspectionBadge: boolean,
  showDiscrepancyBadge: boolean
): L.DivIcon {
  const isActive = item.post.status === 'active';
  const isDemo = item.post.verificationStatus === 'demo_placeholder';
  const dotBg = isActive ? '#059669' : '#64748b';
  const hasDisc = item.unresolvedDiscrepancies > 0 || item.travelTimeAnomalies > 0;
  const borderColor = isSelected
    ? '#0f1f3d'
    : showDiscrepancyBadge && hasDisc
      ? '#d97706'
      : isActive
        ? '#047857'
        : '#475569';
  const ring = isSelected
    ? '0 0 0 3px rgba(30, 58, 109, 0.35), 0 4px 12px rgba(15, 31, 61, 0.28)'
    : '0 2px 6px rgba(15, 31, 61, 0.22)';
  const shortName = item.post.name.split(',')[0].replace(/\s*\(Demo\)/i, '').trim();
  const labelText = shortName.length > 18 ? `${shortName.slice(0, 17)}…` : shortName;
  const discCount = item.unresolvedDiscrepancies + item.travelTimeAnomalies;
  const incCount = item.filteredIncidents.length;

  const html = `
    <div style="display:inline-flex;align-items:center;gap:5px;background:#ffffff;border:2px solid ${borderColor};border-radius:9999px;padding:2.5px 8px 2.5px 5px;box-shadow:${ring};white-space:nowrap;font-family:'IBM Plex Sans',ui-sans-serif,system-ui,sans-serif;">
      <span style="width:9px;height:9px;border-radius:9999px;background:${dotBg};flex-shrink:0;display:inline-block;"></span>
      <span class="cp-detail" style="font-size:10.5px;font-weight:700;color:#0f1f3d;line-height:1;">${escapeHtml(labelText)}</span>
      ${isDemo ? '<span class="cp-detail" style="font-size:8.5px;font-weight:600;color:#92400e;background:#fef3c7;padding:1px 4px;border-radius:9999px;line-height:1.1;">Unverified</span>' : ''}
      ${showInspectionBadge ? `<span style="font-size:9px;font-weight:700;color:#1e3a6d;background:#dce6f5;padding:1px 4px;border-radius:9999px;line-height:1.1;">${item.totalInspections}</span>` : ''}
      ${showDiscrepancyBadge && discCount > 0 ? `<span style="font-size:9px;font-weight:700;color:#92400e;background:#fef3c7;border:1px solid #f59e0b;padding:1px 4px;border-radius:9999px;line-height:1.1;">${discCount}!</span>` : ''}
      ${incCount > 0 ? `<span style="font-size:9px;font-weight:700;color:#991b1b;background:#fee2e2;border:1px solid #fca5a5;padding:1px 4px;border-radius:9999px;line-height:1.1;">${incCount} inc</span>` : ''}
    </div>
  `;

  return L.divIcon({
    className: 'ecpms-cp-marker',
    html,
    iconSize: undefined,
    iconAnchor: [24, 13],
    popupAnchor: [20, -14],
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
  const html = `
    <div style="display:inline-flex;align-items:center;gap:4px;background:${bg};color:#ffffff;border:2px solid #ffffff;border-radius:6px;padding:2px 6px;box-shadow:0 2px 6px rgba(15,23,42,0.32);white-space:nowrap;font-family:'IBM Plex Sans',ui-sans-serif,system-ui,sans-serif;font-size:9.5px;font-weight:700;line-height:1.2;">
      <span>!</span>
      <span>${escapeHtml(CATEGORY_LABELS[incident.category])} • ${label}</span>
    </div>
  `;
  return L.divIcon({
    className: 'ecpms-inc-marker',
    html,
    iconSize: undefined,
    iconAnchor: [16, 11],
    popupAnchor: [20, -10],
  });
}

function createLabelIcon(text: string, variant: 'taluk' | 'neighbour' | 'city' | 'town' | 'village'): L.DivIcon {
  const styles: Record<typeof variant, string> = {
    neighbour:
      'font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;text-shadow:0 0 3px #f8fafc,0 0 3px #f8fafc;opacity:0.85;',
    taluk:
      'font-size:9.5px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#1e3a6d;background:rgba(255,255,255,0.72);padding:1px 5px;border-radius:4px;border:1px solid rgba(30,58,109,0.2);',
    city:
      'font-size:10.5px;font-weight:800;color:#0f172a;text-shadow:0 0 3px #fff,0 0 3px #fff;',
    town:
      'font-size:9.5px;font-weight:600;color:#334155;text-shadow:0 0 3px #fff,0 0 3px #fff;',
    village:
      'font-size:8.5px;font-weight:500;color:#475569;text-shadow:0 0 2px #fff,0 0 2px #fff;',
  };
  return L.divIcon({
    className: 'ecpms-geo-label',
    html: `<span style="display:inline-block;white-space:nowrap;pointer-events:none;font-family:'IBM Plex Sans',ui-sans-serif,system-ui,sans-serif;${styles[variant]}">${escapeHtml(text)}</span>`,
    iconSize: undefined,
    iconAnchor: [24, 8],
  });
}

function getIncidentDisplayCoords(post: CheckPost, index: number): [number, number] {
  const latOffset = 0.045 + index * 0.042;
  const lngOffset = index % 2 === 0 ? 0.025 : 0.06;
  return [post.lat - latOffset, post.lng + lngOffset];
}

function MapController({
  mapRef,
  selectedPost,
  flyTarget,
  visiblePosts,
  fitPostsTrigger,
  fitDistrictTrigger,
}: {
  mapRef: React.MutableRefObject<L.Map | null>;
  selectedPost: CheckPost | null;
  flyTarget: { lat: number; lng: number; zoom: number; nonce: number } | null;
  visiblePosts: CheckPost[];
  fitPostsTrigger: number;
  fitDistrictTrigger: number;
}) {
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
        duration: 0.4,
      });
    }
  }, [map, selectedPost]);

  useEffect(() => {
    if (!flyTarget) return;
    map.flyTo([flyTarget.lat, flyTarget.lng], flyTarget.zoom, { duration: 0.45 });
  }, [map, flyTarget]);

  useEffect(() => {
    if (fitPostsTrigger === 0 || visiblePosts.length === 0) return;
    if (visiblePosts.length === 1) {
      map.flyTo([visiblePosts[0].lat, visiblePosts[0].lng], 12, { duration: 0.4 });
      return;
    }
    const bounds = L.latLngBounds(visiblePosts.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 12 });
  }, [map, fitPostsTrigger, visiblePosts]);

  useEffect(() => {
    if (fitDistrictTrigger === 0) return;
    map.fitBounds(SHIVAMOGGA_DISTRICT_BOUNDS, { padding: [24, 24] });
  }, [map, fitDistrictTrigger]);

  return null;
}

function AdminRepositionClickHandler({
  active,
  onPick,
}: {
  active: boolean;
  onPick: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(event) {
      if (!active) return;
      onPick(
        Number(event.latlng.lat.toFixed(6)),
        Number(event.latlng.lng.toFixed(6))
      );
    },
  });
  return null;
}

export function MapPage() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const users = useAppStore((s) => s.users);
  const journeys = useAppStore((s) => s.journeys);
  const journeyEvents = useAppStore((s) => s.journeyEvents);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const journeyLegs = useAppStore((s) => s.journeyLegs);
  const travelTimeAnomalies = useAppStore((s) => s.travelTimeAnomalies);
  const routeEstimates = useAppStore((s) => s.routeEstimates);
  const journeyGraceMinutes = useAppStore((s) => s.journeyGraceMinutes);
  const updateCheckPost = useAppStore((s) => s.updateCheckPost);

  const isAdmin = currentUser?.role === 'admin';

  // Local GeoJSON bundle (verified OSM boundaries, taluks, roads, water, places)
  const [geoBundle, setGeoBundle] = useState<ShivamoggaGeoBundle | null>(null);
  const [geoError, setGeoError] = useState<string>('');
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [tileError, setTileError] = useState(false);
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('osm');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [layerDrawerOpen, setLayerDrawerOpen] = useState(false);

  const [searchParams] = useSearchParams();
  const workload = useWorkload();
  const initialPostParam = searchParams.get('post');
  const initialJourneyParam = searchParams.get('journey');

  const [layers, setLayers] = useState<LayerState>(() => ({
    ...DEFAULT_LAYERS,
    journeyObserved: Boolean(initialJourneyParam),
    journeyEstimated: Boolean(initialJourneyParam),
  }));

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(
    initialJourneyParam ? 'journeys' : 'posts'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [postStatusFilter, setPostStatusFilter] = useState<PostStatusFilter>('all');
  const [talukFilter, setTalukFilter] = useState<string>('all');
  const [incidentStatusFilter, setIncidentStatusFilter] =
    useState<IncidentStatusFilter>('all');
  const [analyticsCategory, setAnalyticsCategory] =
    useState<GeoEventCategory>('all');
  const [selectedJourneyId, setSelectedJourneyId] = useState<string>(() =>
    initialJourneyParam && journeys.some((j) => j.id === initialJourneyParam)
      ? initialJourneyParam
      : 'all_active'
  );
  const [selectedPostId, setSelectedPostId] = useState<string | null>(() =>
    initialPostParam && checkPosts.some((cp) => cp.id === initialPostParam)
      ? initialPostParam
      : null
  );
  const [previewEstimate, setPreviewEstimate] =
    useState<CheckpostRouteEstimate | null>(null);

  // Admin map-click reposition state
  const [repositioning, setRepositioning] = useState(false);
  useEditVersion(repositioning && selectedPostId ? `check_posts/${selectedPostId}` : null);
  const [draftLat, setDraftLat] = useState('');
  const [draftLng, setDraftLng] = useState('');
  const [draftTaluk, setDraftTaluk] = useState('');
  const [draftRoadName, setDraftRoadName] = useState('');
  const [draftVerification, setDraftVerification] =
    useState<CheckPostVerificationStatus>('unverified');
  const [adminFeedback, setAdminFeedback] = useState<string>('');

  const [fitPostsTrigger, setFitPostsTrigger] = useState(0);
  const [fitDistrictTrigger, setFitDistrictTrigger] = useState(0);
  const [flyTarget, setFlyTarget] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    nonce: number;
  } | null>(null);

  const mapRef = useRef<L.Map | null>(null);
  const mapShellRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    loadShivamoggaGeoBundle()
      .then((bundle) => {
        if (active) setGeoBundle(bundle);
      })
      .catch((err) => {
        if (active) {
          setGeoError(
            err instanceof Error
              ? err.message
              : 'Could not load local district GeoJSON files.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      window.setTimeout(() => mapRef.current?.invalidateSize(), 150);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const effectiveVectorMode =
    basemapMode === 'vector' || !browserOnline || tileError;

  const toggleFullscreen = async () => {
    const el = mapShellRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else {
        setIsFullscreen((v) => !v);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
    window.setTimeout(() => mapRef.current?.invalidateSize(), 180);
  };

  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users]
  );
  const inspectionMap = useMemo(
    () => new Map(inspections.map((i) => [i.id, i])),
    [inspections]
  );
  const cpMap = useMemo(
    () => new Map(checkPosts.map((cp) => [cp.id, cp])),
    [checkPosts]
  );

  // Shared aggregate analytics engine (powers checkpost panels, choropleth & bottom analytics)
  const geoAnalytics = useMemo(
    () =>
      computeDistrictGeoAnalytics({
        checkPosts,
        inspections,
        incidents,
        journeys,
        journeyEvents,
        journeyAlerts,
        travelTimeAnomalies,
        filter: {
          taluk: 'all',
          checkPostId: 'all',
          category: analyticsCategory,
          graceMinutes: journeyGraceMinutes,
        },
      }),
    [
      checkPosts,
      inspections,
      incidents,
      journeys,
      journeyEvents,
      journeyAlerts,
      travelTimeAnomalies,
      analyticsCategory,
      journeyGraceMinutes,
    ]
  );

  const postStatMap = useMemo(
    () => new Map(geoAnalytics.byCheckPost.map((s) => [s.checkPostId, s])),
    [geoAnalytics.byCheckPost]
  );

  const talukStatMap = useMemo(
    () => new Map(geoAnalytics.byTaluk.map((s) => [s.taluk, s])),
    [geoAnalytics.byTaluk]
  );

  const enrichedPosts = useMemo<EnrichedCheckPost[]>(() => {
    return checkPosts.map((post) => {
      const talukName = getEffectiveTaluk(post, geoBundle);
      const postInspections = inspections.filter((i) => i.checkPostId === post.id);
      let clearedCount = 0;
      let suspectedCount = 0;
      for (const ins of postInspections) {
        if (ins.result === 'suspected') suspectedCount += 1;
        else clearedCount += 1;
      }
      const allIncidents = incidents
        .filter((inc) => inc.checkPostId === post.id)
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      const openIncidents = allIncidents.filter((inc) => inc.status !== 'closed');
      const reportedIncidents = allIncidents.filter((inc) => inc.status === 'reported');
      const filteredIncidents = allIncidents.filter((inc) => {
        if (incidentStatusFilter === 'all') return true;
        if (incidentStatusFilter === 'has_open') return inc.status !== 'closed';
        return inc.status === incidentStatusFilter;
      });
      const stat = postStatMap.get(post.id);

      return {
        post,
        talukName,
        officerNames: post.officerIds.map((id) => userNameMap.get(id) ?? id),
        totalInspections: postInspections.length,
        todayInspections: stat?.inspectionsToday ?? 0,
        clearedCount,
        suspectedCount,
        allIncidents,
        openIncidents,
        reportedIncidents,
        filteredIncidents,
        expectedArrivals: stat?.expectedArrivals ?? 0,
        recordedArrivals: stat?.recordedArrivals ?? 0,
        overdueJourneys: stat?.overdueJourneys ?? 0,
        unresolvedDiscrepancies: stat?.unresolvedDiscrepancies ?? 0,
        travelTimeAnomalies: stat?.travelTimeAnomalies ?? 0,
        lastActivityAt: stat?.lastActivityAt ?? null,
      };
    });
  }, [
    checkPosts,
    geoBundle,
    inspections,
    incidents,
    userNameMap,
    incidentStatusFilter,
    postStatMap,
  ]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedPosts.filter((item) => {
      if (postStatusFilter !== 'all' && item.post.status !== postStatusFilter) {
        return false;
      }
      if (talukFilter !== 'all' && item.talukName !== talukFilter) {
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
        item.talukName,
        item.post.roadName ?? '',
        item.post.policeStation,
        item.post.category,
        ...item.officerNames,
        ...item.allIncidents.map((inc) => {
          const ins = inspectionMap.get(inc.inspectionId);
          return `${inc.id} ${CATEGORY_LABELS[inc.category]} ${ins?.vehicleNo ?? ''}`;
        }),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    enrichedPosts,
    postStatusFilter,
    talukFilter,
    incidentStatusFilter,
    searchQuery,
    inspectionMap,
  ]);

  // Quick location search matches real OSM towns/villages and taluks
  const locationMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !geoBundle) return [];
    const results: { label: string; kind: string; lat: number; lng: number; taluk?: string }[] = [];
    for (const tf of geoBundle.taluks.features) {
      if (tf.properties.name.toLowerCase().includes(q)) {
        results.push({
          label: `${tf.properties.name} Taluk`,
          kind: 'Taluk',
          lat: tf.properties.center[0],
          lng: tf.properties.center[1],
          taluk: tf.properties.name,
        });
      }
    }
    for (const pf of geoBundle.places.features) {
      if (pf.properties.name.toLowerCase().includes(q)) {
        results.push({
          label: pf.properties.name,
          kind: pf.properties.place,
          lat: pf.geometry.coordinates[1],
          lng: pf.geometry.coordinates[0],
        });
      }
    }
    return results.slice(0, 6);
  }, [searchQuery, geoBundle]);

  const selectedItem = useMemo(
    () =>
      selectedPostId
        ? enrichedPosts.find((item) => item.post.id === selectedPostId) ?? null
        : null,
    [enrichedPosts, selectedPostId]
  );

  const selectedJourney = useMemo(
    () =>
      selectedJourneyId !== 'all_active'
        ? journeys.find((j) => j.id === selectedJourneyId) ?? null
        : null,
    [selectedJourneyId, journeys]
  );

  const selectedJourneyLegs: JourneyLeg[] = useMemo(
    () =>
      selectedJourney
        ? journeyLegs.filter((l) => l.journeyId === selectedJourney.id)
        : [],
    [selectedJourney, journeyLegs]
  );

  const selectedJourneyAnomalies: TravelTimeAnomaly[] = useMemo(
    () =>
      selectedJourney
        ? travelTimeAnomalies.filter((a) => a.journeyId === selectedJourney.id)
        : [],
    [selectedJourney, travelTimeAnomalies]
  );

  const handleSelectTaluk = (taluk: string) => {
    setTalukFilter(taluk);
    if (taluk === 'all' || !geoBundle) {
      if (taluk === 'all') setFitDistrictTrigger((n) => n + 1);
      return;
    }
    const feat = geoBundle.taluks.features.find((f) => f.properties.name === taluk);
    if (feat && mapRef.current) {
      const bounds = getFeatureLatLngBounds(feat.geometry);
      mapRef.current.fitBounds(bounds, { padding: [30, 30] });
    }
  };

  const handleStartReposition = (post: CheckPost) => {
    if (!isAdmin) return;
    setRepositioning(true);
    setDraftLat(post.lat.toFixed(6));
    setDraftLng(post.lng.toFixed(6));
    setDraftTaluk(getEffectiveTaluk(post, geoBundle));
    setDraftRoadName(post.roadName ?? '');
    setDraftVerification(post.verificationStatus ?? 'unverified');
    setAdminFeedback('');
  };

  const handleSaveReposition = async () => {
    if (!isAdmin || !selectedItem) return;
    const latNum = Number(draftLat);
    const lngNum = Number(draftLng);
    if (
      !Number.isFinite(latNum) ||
      !Number.isFinite(lngNum) ||
      latNum < -90 ||
      latNum > 90 ||
      lngNum < -180 ||
      lngNum > 180
    ) {
      setAdminFeedback('Invalid coordinates. Latitude must be -90..90 and longitude -180..180.');
      return;
    }
    const inside = isPointInShivamoggaDistrict(latNum, lngNum, geoBundle);
    const updated = await updateCheckPost(selectedItem.post.id, {
      lat: Number(latNum.toFixed(6)),
      lng: Number(lngNum.toFixed(6)),
      taluk: draftTaluk || findTalukForCoordinates(latNum, lngNum, geoBundle) || selectedItem.talukName,
      roadName: draftRoadName.trim() || undefined,
      verificationStatus: draftVerification,
      coordinateSource:
        draftVerification === 'verified_official'
          ? 'Administrator-entered official checkpoint coordinates'
          : draftVerification === 'demo_placeholder'
            ? 'Demonstration placeholder placed on verified road'
            : 'Administrator map placement (pending official confirmation)',
    });
    if (updated) {
      setRepositioning(false);
      setAdminFeedback(
        inside === false
          ? `Saved coordinates (warning: point lies outside verified Shivamogga boundary).`
          : `Saved coordinates for "${updated.name}". Route estimates should be refreshed if moved significantly.`
      );
      window.setTimeout(() => setAdminFeedback(''), 6000);
    }
  };

  const toggleLayer = (key: keyof LayerState) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setPostStatusFilter('all');
    setTalukFilter('all');
    setIncidentStatusFilter('all');
    setSelectedPostId(null);
    setRepositioning(false);
    setFitDistrictTrigger((n) => n + 1);
  };

  const visibleJourneys = useMemo(() => {
    const showAny = layers.journeyObserved || layers.journeyEstimated;
    if (!showAny) return [];
    if (selectedJourneyId === 'all_active') {
      return journeys.filter(
        (j) =>
          j.status === 'ACTIVE' ||
          j.status === 'DISCREPANCY' ||
          j.status === 'OVERDUE' ||
          j.status === 'ARRIVED'
      );
    }
    return journeys.filter((j) => j.id === selectedJourneyId);
  }, [layers.journeyObserved, layers.journeyEstimated, selectedJourneyId, journeys]);

  const draftLatNum = Number(draftLat);
  const draftLngNum = Number(draftLng);
  const validDraftCoords =
    repositioning &&
    Number.isFinite(draftLatNum) &&
    Number.isFinite(draftLngNum);

  const layerItems: { key: keyof LayerState; label: string; group: string }[] = [
    { key: 'districtBoundary', label: 'District boundary', group: 'Base Geography' },
    { key: 'talukBoundaries', label: 'Taluk boundaries (7)', group: 'Base Geography' },
    { key: 'neighbouringDistricts', label: 'Neighbouring districts', group: 'Base Geography' },
    { key: 'roads', label: 'Road network (NH/SH/MDR)', group: 'Base Geography' },
    { key: 'water', label: 'Rivers & reservoirs', group: 'Base Geography' },
    { key: 'places', label: 'Towns & major villages', group: 'Base Geography' },
    { key: 'checkposts', label: 'Configured checkposts', group: 'Operations' },
    { key: 'incidents', label: 'Active incidents (at CP)', group: 'Operations' },
    { key: 'journeyObserved', label: 'Recorded visits (solid)', group: 'Journeys' },
    { key: 'journeyEstimated', label: 'Declared / est. routes (dashed)', group: 'Journeys' },
    { key: 'inspectionStats', label: 'Aggregate inspection stats', group: 'Analytics' },
    { key: 'discrepancyStats', label: 'Discrepancy / anomaly flags', group: 'Analytics' },
  ];

  const getTalukFill = (talukName: string): { fillColor: string; fillOpacity: number } => {
    const isSel = talukFilter === talukName;
    if (isSel) return { fillColor: '#1e3a6d', fillOpacity: 0.16 };
    if (layers.inspectionStats || (layers.discrepancyStats && analyticsCategory !== 'all')) {
      const stat = talukStatMap.get(talukName);
      const count = stat?.metricCount ?? 0;
      const ratio = geoAnalytics.maxTalukMetric > 0 ? count / geoAnalytics.maxTalukMetric : 0;
      if (analyticsCategory === 'route_discrepancies' || analyticsCategory === 'travel_time_anomalies') {
        return {
          fillColor: '#f59e0b',
          fillOpacity: count > 0 ? 0.1 + ratio * 0.35 : 0.02,
        };
      }
      if (analyticsCategory === 'incidents') {
        return {
          fillColor: '#dc2626',
          fillOpacity: count > 0 ? 0.1 + ratio * 0.32 : 0.02,
        };
      }
      return {
        fillColor: '#274b8c',
        fillOpacity: count > 0 ? 0.06 + ratio * 0.28 : 0.02,
      };
    }
    return {
      fillColor: effectiveVectorMode ? '#ffffff' : '#1e3a6d',
      fillOpacity: effectiveVectorMode ? 0.65 : 0.03,
    };
  };

  return (
    <div className="space-y-3">
      <PageHeader
        className="!mb-1"
        title={t('map.title')}
        subtitle={t('map.subtitle')}
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={effectiveVectorMode ? 'amber' : 'active'}>
              {effectiveVectorMode ? 'Offline Vector Mode' : 'OSM + Vector Overlay'}
            </Badge>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<MapIcon className="h-3.5 w-3.5" />}
              onClick={() => setBasemapMode((m) => (m === 'osm' ? 'vector' : 'osm'))}
            >
              {basemapMode === 'osm' ? t('map.offlineVector') : t('map.onlineOsm')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setFitDistrictTrigger((n) => n + 1)}
            >
              Fit district
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={handleResetFilters}
            >
              Reset
            </Button>
          </div>
        }
      />

      {/* Offline / Degraded status */}
      {(effectiveVectorMode || geoError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
          <p>
            {geoError ? (
              <>GeoJSON load warning: {geoError}</>
            ) : !browserOnline ? (
              <>
                <strong>Offline mode active:</strong> Internet connection unavailable. Displaying
                locally stored Shivamogga district boundaries, taluks, roads, water bodies,
                configured checkposts, and cached route estimates.
              </>
            ) : tileError ? (
              <>
                <strong>Basemap tiles unavailable:</strong> Switched automatically to the local
                offline vector map fallback. All boundaries, checkposts, and journey observations
                remain interactive.
              </>
            ) : (
              <>
                <strong>Offline vector basemap selected:</strong> Rendering strictly from locally
                cached GeoJSON datasets without loading external map tiles.
              </>
            )}
          </p>
        </div>
      )}

      {/* Search & Primary Filter Bar */}
      <Card padding="sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div className="relative">
            <Input
              label="Search location or post"
              placeholder="Checkpost, taluk, town, vehicle…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}
            />
            {locationMatches.length > 0 && (
              <ul className="absolute left-0 right-0 top-full z-[600] mt-1 rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100 text-xs">
                {locationMatches.map((m) => (
                  <li key={`${m.kind}-${m.label}`}>
                    <button
                      type="button"
                      onClick={() => {
                        if (m.taluk) {
                          handleSelectTaluk(m.taluk);
                        } else {
                          setFlyTarget({ lat: m.lat, lng: m.lng, zoom: 12, nonce: Date.now() });
                        }
                        setSearchQuery(m.label.replace(/\s+Taluk$/, ''));
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-navy-50 cursor-pointer"
                    >
                      <span className="font-semibold text-navy-900">{m.label}</span>
                      <span className="text-[10px] uppercase text-slate-500">{m.kind}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Select
            label="Taluk"
            value={talukFilter}
            onChange={(e) => handleSelectTaluk(e.target.value)}
            options={[
              { value: 'all', label: 'All 7 taluks' },
              ...SHIVAMOGGA_TALUKS.map((t) => ({ value: t, label: t })),
            ]}
          />
          <Select
            label="Checkpost Status"
            value={postStatusFilter}
            onChange={(e) => setPostStatusFilter(e.target.value as PostStatusFilter)}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'active', label: 'Active only' },
              { value: 'inactive', label: 'Inactive only' },
            ]}
          />
          <Select
            label="Incident Status"
            value={incidentStatusFilter}
            onChange={(e) =>
              setIncidentStatusFilter(e.target.value as IncidentStatusFilter)
            }
            options={[
              { value: 'all', label: 'Any incident status' },
              { value: 'has_open', label: 'With open incidents' },
              { value: 'reported', label: 'With Reported' },
              { value: 'acknowledged', label: 'With Acknowledged' },
              { value: 'investigating', label: 'With Investigating' },
              { value: 'closed', label: 'With Closed' },
            ]}
          />
          <Select
            label="Journey Overlay"
            value={
              layers.journeyObserved || layers.journeyEstimated
                ? selectedJourneyId
                : 'off'
            }
            onChange={(e) => {
              const val = e.target.value;
              if (val === 'off') {
                setLayers((prev) => ({
                  ...prev,
                  journeyObserved: false,
                  journeyEstimated: false,
                }));
              } else {
                setLayers((prev) => ({
                  ...prev,
                  journeyObserved: true,
                  journeyEstimated: true,
                }));
                setSelectedJourneyId(val);
                setSidebarTab('journeys');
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
      </Card>

      {/* Main Map + Right Sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start min-w-0">
        <Card padding="none" className="xl:col-span-8 min-w-0 overflow-hidden">
          <div
            ref={mapShellRef}
            className={
              isFullscreen
                ? 'fixed inset-0 z-[1150] h-screen w-screen bg-slate-100'
                : 'relative h-[62vh] min-h-[420px] w-full bg-slate-100 xl:h-[calc(100vh-17rem)] xl:min-h-[540px]'
            }
          >
            <MapContainer
              bounds={SHIVAMOGGA_DISTRICT_BOUNDS}
              boundsOptions={{ padding: [20, 20] }}
              scrollWheelZoom
              zoomControl={false}
              className="h-full w-full"
              style={{
                background: effectiveVectorMode ? '#e8eef5' : '#e2e8f0',
                cursor: repositioning ? 'crosshair' : undefined,
              }}
            >
              {!effectiveVectorMode && (
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors (ODbL)'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  eventHandlers={{
                    tileerror: () => setTileError(true),
                  }}
                />
              )}

              <MarkerDeclutter />

              <MapController
                mapRef={mapRef}
                selectedPost={repositioning ? null : selectedItem?.post ?? null}
                flyTarget={flyTarget}
                visiblePosts={filteredPosts.map((i) => i.post)}
                fitPostsTrigger={fitPostsTrigger}
                fitDistrictTrigger={fitDistrictTrigger}
              />

              <AdminRepositionClickHandler
                active={isAdmin && repositioning}
                onPick={(lat, lng) => {
                  setDraftLat(lat.toFixed(6));
                  setDraftLng(lng.toFixed(6));
                  const detected = findTalukForCoordinates(lat, lng, geoBundle);
                  if (detected) setDraftTaluk(detected);
                }}
              />

              {/* 1. Neighbouring Districts Context */}
              {geoBundle && layers.neighbouringDistricts && (
                <Fragment>
                  <GeoJSON
                    key={`nbr-${effectiveVectorMode}`}
                    data={geoBundle.neighbours as unknown as GeoJSON.GeoJsonObject}
                    interactive={false}
                    style={{
                      color: '#94a3b8',
                      weight: 1,
                      dashArray: '3 4',
                      fillColor: effectiveVectorMode ? '#dde5ee' : '#f1f5f9',
                      fillOpacity: effectiveVectorMode ? 0.72 : 0.14,
                    }}
                  />
                  {geoBundle.neighbours.features.map((nf) => {
                    const p = nf.properties as NeighbourDistrictProps;
                    return (
                      <Marker
                        key={`lbl-${p.id}`}
                        position={p.center}
                        icon={createLabelIcon(p.name, 'neighbour')}
                        interactive={false}
                      />
                    );
                  })}
                </Fragment>
              )}

              {/* 2. Taluk Boundaries (clickable selection + choropleth shading!) */}
              {geoBundle && layers.talukBoundaries && (
                <Fragment>
                  <GeoJSON
                    key={`tlk-${talukFilter}-${analyticsCategory}-${layers.inspectionStats}-${layers.discrepancyStats}-${effectiveVectorMode}`}
                    data={geoBundle.taluks as unknown as GeoJSON.GeoJsonObject}
                    style={(feat) => {
                      const tName = (feat?.properties as TalukProps | undefined)?.name ?? '';
                      const fill = getTalukFill(tName);
                      const isSel = talukFilter === tName;
                      return {
                        color: isSel ? '#0f1f3d' : '#475569',
                        weight: isSel ? 2.4 : 1.1,
                        dashArray: isSel ? undefined : '4 3',
                        ...fill,
                      };
                    }}
                    onEachFeature={(feat, layer) => {
                      const props = feat.properties as TalukProps;
                      const stat = talukStatMap.get(props.name);
                      layer.bindTooltip(
                        `<div style="font-size:11px;font-family:'IBM Plex Sans',sans-serif;">
                          <strong>${escapeHtml(props.name)} Taluk</strong><br/>
                          Posts: ${stat?.checkPostCount ?? 0} • Insp: ${stat?.inspectionsTotal ?? 0}<br/>
                          Inc: ${stat?.incidentsTotal ?? 0} • Disc/Anom: ${(stat?.routeDiscrepancies ?? 0) + (stat?.travelTimeAnomalies ?? 0)}
                        </div>`,
                        { sticky: true, direction: 'top' }
                      );
                      layer.on('click', () => {
                        if (repositioning) return;
                        handleSelectTaluk(talukFilter === props.name ? 'all' : props.name);
                      });
                    }}
                  />
                  {geoBundle.taluks.features.map((tf) => {
                    const p = tf.properties as TalukProps;
                    const stat = talukStatMap.get(p.name);
                    const badgeTxt =
                      layers.inspectionStats && stat
                        ? `${p.name} (${stat.inspectionsTotal})`
                        : p.name;
                    return (
                      <Marker
                        key={`tlbl-${p.id}`}
                        position={p.center}
                        icon={createLabelIcon(badgeTxt, 'taluk')}
                        interactive={false}
                      />
                    );
                  })}
                </Fragment>
              )}

              {/* 3. Rivers & Reservoirs */}
              {geoBundle && layers.water && (
                <GeoJSON
                  key="water-layer"
                  data={geoBundle.water as unknown as GeoJSON.GeoJsonObject}
                  style={(feat) => {
                    const isRiver = feat?.geometry.type === 'LineString';
                    return isRiver
                      ? { color: '#3b82f6', weight: 1.7, opacity: 0.72 }
                      : {
                          color: '#2563eb',
                          weight: 0.9,
                          fillColor: '#60a5fa',
                          fillOpacity: 0.42,
                        };
                  }}
                  onEachFeature={(feat, layer) => {
                    const props = feat.properties as WaterProps;
                    if (props.name) {
                      layer.bindTooltip(
                        `${escapeHtml(props.name)} (${escapeHtml(props.kind)})`,
                        { sticky: true }
                      );
                    }
                  }}
                />
              )}

              {/* 4. Road Network (NH / SH / MDR) */}
              {geoBundle && layers.roads && (
                <GeoJSON
                  key={`roads-${effectiveVectorMode}`}
                  data={geoBundle.roads as unknown as GeoJSON.GeoJsonObject}
                  style={(feat) => {
                    const rc = (feat?.properties as RoadProps | undefined)?.roadClass;
                    if (rc === 'NH') {
                      return {
                        color: '#c2410c',
                        weight: effectiveVectorMode ? 2.6 : 2.1,
                        opacity: effectiveVectorMode ? 0.92 : 0.78,
                      };
                    }
                    if (rc === 'SH') {
                      return {
                        color: '#1d4ed8',
                        weight: effectiveVectorMode ? 1.8 : 1.35,
                        opacity: effectiveVectorMode ? 0.75 : 0.55,
                      };
                    }
                    return {
                      color: '#64748b',
                      weight: effectiveVectorMode ? 1.0 : 0.7,
                      opacity: effectiveVectorMode ? 0.52 : 0.34,
                    };
                  }}
                  onEachFeature={(feat, layer) => {
                    const p = feat.properties as RoadProps;
                    if (p.ref || p.name) {
                      const rawRoadLabel = `${p.roadClass}: ${p.ref ?? ''}${p.ref && p.name && p.name !== p.ref ? ` — ${p.name}` : !p.ref ? p.name ?? '' : ''}`;
                      layer.bindTooltip(escapeHtml(rawRoadLabel), { sticky: true });
                    }
                  }}
                />
              )}

              {/* 5. Shivamogga District Outer Boundary */}
              {geoBundle && layers.districtBoundary && (
                <GeoJSON
                  key="dist-outline"
                  data={geoBundle.district as unknown as GeoJSON.GeoJsonObject}
                  interactive={false}
                  style={{
                    color: '#0f1f3d',
                    weight: 3.0,
                    opacity: 0.95,
                    fill: false,
                  }}
                />
              )}

              {/* 6. Major Towns & Notable Villages */}
              {geoBundle &&
                layers.places &&
                geoBundle.places.features.map((pf) => {
                  const p = pf.properties as PlaceProps;
                  const pos: [number, number] = [
                    pf.geometry.coordinates[1],
                    pf.geometry.coordinates[0],
                  ];
                  const variant =
                    p.place === 'city' ? 'city' : p.place === 'town' ? 'town' : 'village';
                  return (
                    <Fragment key={p.id}>
                      <CircleMarker
                        center={pos}
                        radius={p.place === 'city' ? 4 : p.place === 'town' ? 3 : 2}
                        pathOptions={{
                          color: '#0f172a',
                          weight: 1,
                          fillColor: '#ffffff',
                          fillOpacity: 0.95,
                        }}
                      >
                        <LeafletTooltip direction="top" offset={[0, -4]}>
                          {p.name} ({p.place}{p.taluk ? `, ${p.taluk}` : ''})
                        </LeafletTooltip>
                      </CircleMarker>
                      {p.place !== 'village' && (
                        <Marker
                          position={[pos[0] + 0.012, pos[1]]}
                          icon={createLabelIcon(p.name, variant)}
                          interactive={false}
                        />
                      )}
                    </Fragment>
                  );
                })}

              {/* 7. Journey Observed Visits (Solid) vs Declared/Estimated Routes (Dashed) */}
              {visibleJourneys.map((journey) => {
                const effStatus = getEffectiveJourneyStatus(
                  journey,
                  Date.now(),
                  journeyGraceMinutes
                );
                const isDiscOrOverdue =
                  effStatus === 'DISCREPANCY' || effStatus === 'OVERDUE';
                const obsSeq = getObservedCheckpostSequence(journey, journeyEvents);
                const obsCoords = obsSeq
                  .map((id) => cpMap.get(id))
                  .filter((cp): cp is CheckPost => Boolean(cp))
                  .map((cp) => [cp.lat, cp.lng] as [number, number]);

                const cachedLegEst =
                  journey.expectedNextCheckpostId &&
                  journey.lastSeenCheckpostId !== journey.expectedNextCheckpostId
                    ? findLocalRouteEstimate(
                        journey.lastSeenCheckpostId,
                        journey.expectedNextCheckpostId,
                        routeEstimates
                      )
                    : null;

                const lastCp = cpMap.get(journey.lastSeenCheckpostId);
                const nextCp = journey.expectedNextCheckpostId
                  ? cpMap.get(journey.expectedNextCheckpostId)
                  : undefined;

                const declaredPositions: [number, number][] | null =
                  lastCp &&
                  nextCp &&
                  lastCp.id !== nextCp.id &&
                  journey.status !== 'COMPLETED' &&
                  journey.status !== 'CANCELLED'
                    ? cachedLegEst?.optionalRouteGeometry?.length
                      ? cachedLegEst.optionalRouteGeometry
                      : [
                          [lastCp.lat, lastCp.lng],
                          [nextCp.lat, nextCp.lng],
                        ]
                    : null;

                const hasRoadGeom = Boolean(cachedLegEst?.optionalRouteGeometry?.length);

                return (
                  <Fragment key={`jrn-layer-${journey.id}`}>
                    {layers.journeyObserved && obsCoords.length >= 2 && (
                      <Polyline
                        positions={obsCoords}
                        pathOptions={{
                          color: isDiscOrOverdue ? '#b45309' : '#1e3a6d',
                          weight: 3.5,
                          opacity: 0.88,
                        }}
                      >
                        <Popup>
                          <div className="text-xs space-y-1">
                            <p className="font-bold text-navy-900">
                              Recorded observations: {journey.displayVehicleNumber ?? journey.vehicleNumber}
                            </p>
                            <p>Status: <strong>{JOURNEY_STATUS_META[effStatus].label}</strong></p>
                            <p className="text-[10px] text-slate-600">
                              Solid line links recorded checkpost visits only — NOT continuous GPS tracking.
                            </p>
                          </div>
                        </Popup>
                      </Polyline>
                    )}
                    {layers.journeyObserved &&
                      obsCoords.map((pos, idx) => (
                        <CircleMarker
                          key={`obs-dot-${journey.id}-${idx}`}
                          center={pos}
                          radius={isDiscOrOverdue ? 7 : 5.5}
                          pathOptions={{
                            color: '#ffffff',
                            weight: 2,
                            fillColor: isDiscOrOverdue ? '#d97706' : '#334155',
                            fillOpacity: 0.95,
                          }}
                        />
                      ))}
                    {layers.journeyEstimated && declaredPositions && (
                      <Polyline
                        positions={declaredPositions}
                        pathOptions={{
                          color: isDiscOrOverdue ? '#d97706' : '#274b8c',
                          weight: 2.8,
                          dashArray: '8 6',
                          opacity: 0.88,
                        }}
                      >
                        <Popup>
                          <div className="text-xs space-y-1">
                            <p className="font-bold text-amber-900">
                              {hasRoadGeom ? 'Estimated road route' : 'Declared next checkpoint'} —{' '}
                              {journey.displayVehicleNumber ?? journey.vehicleNumber}
                            </p>
                            {cachedLegEst && (
                              <p>
                                {cachedLegEst.roadDistanceKm ?? '—'} km •{' '}
                                {cachedLegEst.estimatedDurationMinutes} min (
                                {ROUTE_SOURCE_META[cachedLegEst.source].label})
                              </p>
                            )}
                            <p className="text-[10px] rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-amber-900">
                              {hasRoadGeom
                                ? 'Estimated road path between checkpoints — NOT actual vehicle movement or GPS track.'
                                : 'Direct dashed link to declared checkpoint (no road geometry cached) — NOT GPS tracking.'}
                            </p>
                          </div>
                        </Popup>
                      </Polyline>
                    )}
                  </Fragment>
                );
              })}

              {/* 8. Active Route Estimator Preview Polyline */}
              {previewEstimate && (() => {
                const orig = cpMap.get(previewEstimate.originCheckpostId);
                const dest = cpMap.get(previewEstimate.destinationCheckpostId);
                if (!orig || !dest) return null;
                const pts = previewEstimate.optionalRouteGeometry?.length
                  ? previewEstimate.optionalRouteGeometry
                  : ([
                      [orig.lat, orig.lng],
                      [dest.lat, dest.lng],
                    ] as [number, number][]);
                return (
                  <Polyline
                    positions={pts}
                    pathOptions={{
                      color: '#0d9488',
                      weight: 4,
                      dashArray: '10 6',
                      opacity: 0.92,
                    }}
                  >
                    <Popup>
                      <div className="text-xs space-y-1">
                        <p className="font-bold text-teal-900">Route estimate preview</p>
                        <p>
                          {previewEstimate.roadDistanceKm ?? '—'} km •{' '}
                          {previewEstimate.estimatedDurationMinutes} min (
                          {ROUTE_SOURCE_META[previewEstimate.source].label})
                        </p>
                        <p className="text-[10px] text-slate-600">
                          Coordinates-only routing estimate — NOT live GPS tracking.
                        </p>
                      </div>
                    </Popup>
                  </Polyline>
                );
              })()}

              {sidebarTab === 'workload' &&
                workload.rows.map((row) => (
                  <CircleMarker
                    key={`wl-${row.post.id}`}
                    center={[row.post.lat, row.post.lng]}
                    radius={14 + row.intensity * 7}
                    pathOptions={{
                      color: row.overloaded ? '#b91c1c' : '#14243d',
                      weight: row.overloaded ? 4 : 1,
                      fillColor: INTENSITY_COLOR[row.intensity],
                      fillOpacity: 0.7,
                    }}
                    eventHandlers={{ click: () => setSelectedPostId(row.post.id) }}
                  />
                ))}

              {/* 9. Configured Checkposts */}
              {layers.checkposts &&
                filteredPosts.map((item) => {
                  const { post } = item;
                  const isSelected = selectedPostId === post.id;
                  const vMeta = VERIFICATION_META[post.verificationStatus ?? 'unverified'];
                  return (
                    <Marker
                      key={post.id}
                      position={[post.lat, post.lng]}
                      icon={createCheckPostIcon(
                        item,
                        isSelected,
                        layers.inspectionStats,
                        layers.discrepancyStats
                      )}
                      eventHandlers={{
                        click: () => {
                          setSelectedPostId(post.id);
                          setSidebarTab('posts');
                        },
                      }}
                    >
                      <Popup maxWidth={290}>
                        <div className="space-y-2 text-xs text-slate-800 min-w-[215px]">
                          <div>
                            <p className="font-bold text-sm text-navy-900 leading-snug">
                              {post.name}
                            </p>
                            <p className="text-slate-600">
                              {item.talukName} Taluk • {post.category}
                            </p>
                            {post.roadName && (
                              <p className="text-[11px] text-slate-600">Road: {post.roadName}</p>
                            )}
                            <p className="text-[10px] text-slate-500 mt-0.5">
                              {vMeta.label} • {post.status === 'active' ? 'Active' : 'Inactive'}
                            </p>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 text-center border-y border-slate-200 py-1.5">
                            <div>
                              <p className="font-bold text-navy-900">{item.todayInspections}</p>
                              <p className="text-[9.5px] text-slate-500">Today</p>
                            </div>
                            <div>
                              <p className="font-bold text-emerald-800">{item.recordedArrivals}</p>
                              <p className="text-[9.5px] text-slate-500">Arrivals</p>
                            </div>
                            <div>
                              <p className="font-bold text-amber-800">
                                {item.unresolvedDiscrepancies + item.travelTimeAnomalies}
                              </p>
                              <p className="text-[9.5px] text-slate-500">Disc./TTAD</p>
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            Officers: <strong>{item.officerNames.length}</strong> • Expected arrivals:{' '}
                            <strong>{item.expectedArrivals}</strong> • Overdue:{' '}
                            <strong>{item.overdueJourneys}</strong>
                          </p>
                        </div>
                      </Popup>
                    </Marker>
                  );
                })}

              {/* Admin reposition draft marker */}
              {validDraftCoords && (
                <Marker
                  position={[draftLatNum, draftLngNum]}
                  icon={L.divIcon({
                    className: '',
                    html: `<div style="width:28px;height:28px;border-radius:9999px;background:#0f1f3d;border:3px solid #f59e0b;display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;box-shadow:0 3px 10px rgba(0,0,0,0.4);">NEW</div>`,
                    iconSize: [28, 28],
                    iconAnchor: [14, 14],
                  })}
                />
              )}

              {/* 10. Linked Incident Markers */}
              {layers.incidents &&
                filteredPosts.flatMap((item) =>
                  item.filteredIncidents.map((inc, idx) => {
                    const pos = getIncidentDisplayCoords(item.post, idx);
                    const linkedIns = inspectionMap.get(inc.inspectionId);
                    return (
                      <Fragment key={inc.id}>
                        <Polyline
                          positions={[[item.post.lat, item.post.lng], pos]}
                          pathOptions={{
                            color: inc.status === 'closed' ? '#64748b' : '#dc2626',
                            weight: 1.4,
                            dashArray: '4 5',
                            opacity: 0.72,
                          }}
                        />
                        <Marker position={pos} icon={createIncidentPinIcon(inc)}>
                          <Popup maxWidth={270}>
                            <div className="space-y-1.5 text-xs">
                              <p className="font-bold text-red-800">
                                {CATEGORY_LABELS[inc.category]} ({INCIDENT_STATUS_META[inc.status].label})
                              </p>
                              <p className="text-slate-700 leading-snug">{inc.description}</p>
                              <p className="text-[11px] text-slate-500">
                                {item.post.name}{linkedIns ? ` • ${linkedIns.vehicleNo}` : ''}
                              </p>
                              <p className="text-[10px] rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-amber-900">
                                Offset near associated checkpost (not incident GPS coordinates).
                              </p>
                              <Link
                                to={`/incidents/${inc.id}`}
                                className="inline-flex items-center gap-1 font-semibold text-navy-700 underline"
                              >
                                Open incident →
                              </Link>
                            </div>
                          </Popup>
                        </Marker>
                      </Fragment>
                    );
                  })
                )}
            </MapContainer>

            {/* Admin reposition banner */}
            {isAdmin && repositioning && selectedItem && (
              <div className="absolute top-3 left-14 right-14 z-[500] mx-auto max-w-md rounded-lg border border-amber-400 bg-amber-50/95 px-3 py-2 text-xs font-semibold text-amber-950 shadow-md flex items-center justify-center gap-2">
                <Crosshair className="h-4 w-4 text-amber-700 shrink-0" />
                <span>
                  Click anywhere on the map to reposition {selectedItem.post.name.split(',')[0]}
                </span>
              </div>
            )}

            {/* Collapsible Layer Control Button & Drawer */}
            <div className="absolute top-3 left-3 z-[450]">
              <button
                type="button"
                aria-expanded={layerDrawerOpen}
                onClick={() => setLayerDrawerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-navy-900 shadow-sm hover:bg-slate-50 cursor-pointer"
              >
                <Layers className="h-4 w-4 text-navy-700" aria-hidden="true" />
                Layers
              </button>
              {layerDrawerOpen && (
                <div className="mt-2 w-60 max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 bg-white/95 backdrop-blur-xs p-3 shadow-lg space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-navy-900">GIS Operational Layers</span>
                    <button
                      type="button"
                      aria-label="Close layers drawer"
                      onClick={() => setLayerDrawerOpen(false)}
                      className="rounded p-0.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {['Base Geography', 'Operations', 'Journeys', 'Analytics'].map((grp) => (
                    <div key={grp} className="space-y-1.5">
                      <p className="text-[10px] font-bold text-slate-500">
                        {grp}
                      </p>
                      {layerItems
                        .filter((li) => li.group === grp)
                        .map((li) => (
                          <label
                            key={li.key}
                            className="flex items-center gap-2 text-slate-700 cursor-pointer select-none"
                          >
                            <input
                              type="checkbox"
                              checked={layers[li.key]}
                              onChange={() => toggleLayer(li.key)}
                              className="h-3.5 w-3.5 accent-navy-800 rounded"
                            />
                            <span>{li.label}</span>
                          </label>
                        ))}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Right Map Controls: Zoom, Fit District, Fit Posts, Fullscreen */}
            <div className="absolute top-3 right-3 z-[450] flex flex-col gap-1.5" aria-label="Map controls">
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
                aria-label="Fit to Shivamogga district"
                title="Fit to Shivamogga district"
                onClick={() => setFitDistrictTrigger((n) => n + 1)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-navy-900 shadow-sm hover:bg-slate-50 cursor-pointer"
              >
                <MapPin className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Fit visible checkposts"
                title="Fit visible checkposts"
                onClick={() => setFitPostsTrigger((n) => n + 1)}
                disabled={filteredPosts.length === 0}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-navy-900 shadow-sm hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <Navigation className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen map'}
                onClick={toggleFullscreen}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-navy-900 shadow-sm hover:bg-slate-50 cursor-pointer"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Always-visible attribution badge in Vector mode */}
            {effectiveVectorMode && (
              <div className="pointer-events-none absolute bottom-2 left-2 z-[450] rounded bg-white/90 px-2 py-0.5 text-[10px] text-slate-600 border border-slate-200">
                Vector data: © OpenStreetMap contributors (ODbL 1.0) • Local cache
              </div>
            )}
          </div>

          {/* Compact Command Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] text-slate-700">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-3.5 border-t-[3px] border-navy-900" />
              District boundary
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-3.5 border-t border-dashed border-slate-600" />
              Taluk boundary
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-3.5 border-t-2 border-orange-700" />
              NH
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-3.5 border-t-2 border-blue-700" />
              SH
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-3.5 border-t border-slate-500" />
              MDR
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
              Active CP
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
              Discrepancy / Anomaly
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-4 border-t-2 border-navy-800" />
              Recorded visits
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="inline-block w-4 border-t-2 border-dashed border-amber-600" />
              Declared / est. route
            </span>
          </div>
        </Card>

        {/* Right Column: Tabbed Info / Journeys / Routing Panel */}
        <div className="min-w-0 space-y-3 xl:col-span-4 xl:max-h-[max(calc(100vh-14rem),600px)] xl:overflow-y-auto">
          <div className="grid grid-cols-4 rounded-xl border border-slate-200 bg-white p-1 shadow-xs text-xs font-semibold">
            {(
              [
                { id: 'posts', label: 'Checkposts' },
                { id: 'workload', label: t('wl.tab') },
                { id: 'journeys', label: 'Journeys' },
                { id: 'routing', label: 'Routing' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSidebarTab(tab.id)}
                className={`rounded-lg py-2 transition-colors cursor-pointer ${
                  sidebarTab === tab.id
                    ? 'bg-navy-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-navy-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {sidebarTab === 'workload' && (
            <WorkloadPanel compact workload={workload} selectedId={selectedPostId} onSelect={setSelectedPostId} />
          )}

          {sidebarTab === 'routing' && (
            <Card
              title="Road Network Routing"
              subtitle="OSRM adapter (coordinates only) with offline cache & fallback."
            >
              <RouteEstimatorPanel
                isAdmin={isAdmin}
                previewEstimate={previewEstimate}
                onPreviewEstimate={setPreviewEstimate}
              />
            </Card>
          )}

          {sidebarTab === 'journeys' && <JourneyReplayButton className="w-full" />}

          {sidebarTab === 'journeys' && (
            <Card
              title="Journey Observations"
              subtitle="Recorded checkpoint visits vs declared/estimated routes."
            >
              <div className="space-y-3 text-xs">
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950">
                  Estimated routes and dashed connectors represent declared targets or road
                  estimates — <strong>never</strong> actual vehicle movements or GPS tracking.
                </p>
                <Select
                  label="Select journey"
                  value={selectedJourneyId}
                  onChange={(e) => {
                    setSelectedJourneyId(e.target.value);
                    setLayers((prev) => ({
                      ...prev,
                      journeyObserved: true,
                      journeyEstimated: true,
                    }));
                  }}
                  options={[
                    { value: 'all_active', label: 'All active & alert journeys' },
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

                {selectedJourney ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono font-bold text-navy-900">
                        {selectedJourney.displayVehicleNumber ?? selectedJourney.vehicleNumber}
                      </span>
                      <Badge
                        variant={
                          JOURNEY_STATUS_META[
                            getEffectiveJourneyStatus(
                              selectedJourney,
                              Date.now(),
                              journeyGraceMinutes
                            )
                          ].variant
                        }
                      >
                        {
                          JOURNEY_STATUS_META[
                            getEffectiveJourneyStatus(
                              selectedJourney,
                              Date.now(),
                              journeyGraceMinutes
                            )
                          ].label
                        }
                      </Badge>
                    </div>
                    <p className="text-slate-700">
                      Declared next:{' '}
                      <strong>
                        {selectedJourney.expectedNextCheckpostId
                          ? cpMap.get(selectedJourney.expectedNextCheckpostId)?.name ??
                            selectedJourney.expectedNextCheckpostId
                          : 'None (local destination)'}
                      </strong>
                    </p>
                    <p className="text-slate-700">
                      Last observed:{' '}
                      <strong>
                        {cpMap.get(selectedJourney.lastSeenCheckpostId)?.name ??
                          selectedJourney.lastSeenCheckpostId}
                      </strong>
                    </p>
                    <p className="text-slate-600">
                      Expected arrival: {formatDateTime(selectedJourney.expectedArrivalAt ?? '')}
                      <br />
                      Last seen: {formatDateTime(selectedJourney.lastSeenAt)}
                    </p>
                    {selectedJourneyLegs.length > 0 && (
                      <div className="border-t border-slate-200 pt-2 space-y-2">
                        <p className="font-semibold text-slate-700">
                          Travel time &amp; road estimate ({selectedJourneyLegs.length} leg{selectedJourneyLegs.length === 1 ? '' : 's'}):
                        </p>
                        {selectedJourneyLegs.map((leg) => (
                          <div
                            key={leg.id}
                            className="rounded border border-slate-200 bg-white p-2 space-y-1 text-[11px]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <Badge variant={ARRIVAL_CLASSIFICATION_META[leg.arrivalClassification].variant}>
                                {ARRIVAL_CLASSIFICATION_META[leg.arrivalClassification].label}
                              </Badge>
                              <Badge variant={ROUTE_SOURCE_META[leg.estimateSource].variant} dot={false}>
                                {ROUTE_SOURCE_META[leg.estimateSource].label}
                              </Badge>
                            </div>
                            <p className="text-slate-700">
                              {leg.actualDestinationCheckpostId &&
                              leg.expectedDestinationCheckpostId &&
                              leg.actualDestinationCheckpostId !==
                                leg.expectedDestinationCheckpostId
                                ? 'Declared est.: '
                                : 'Distance: '}
                              <strong>
                                {leg.estimatedDistanceKm !== null
                                  ? `${leg.estimatedDistanceKm.toFixed(1)} km`
                                  : 'Unavailable'}
                              </strong>{' '}
                              • Est.:{' '}
                              <strong>
                                {leg.estimatedDurationMinutes !== null
                                  ? `${leg.estimatedDurationMinutes} min`
                                  : 'Unavailable'}
                              </strong>
                            </p>
                            <p className="text-slate-600">
                              {leg.actualDurationMinutes !== null
                                ? `Actual (${leg.originCheckpostId}→${leg.actualDestinationCheckpostId ?? leg.expectedDestinationCheckpostId}): ${leg.actualDurationMinutes} min (${formatDeviationText(leg.timeDeviationMinutes)})`
                                : `Pending arrival (${formatDeviationText(leg.timeDeviationMinutes)})`}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                    {selectedJourneyAnomalies.length > 0 && (
                      <div className="rounded bg-amber-50 border border-amber-200 px-2 py-1.5 text-[11px] text-amber-950">
                        {selectedJourneyAnomalies.length} travel time anomaly record(s) require
                        review (not proof of wrongdoing).
                      </div>
                    )}
                    <Link
                      to="/dashboard"
                      className="inline-flex items-center gap-1 font-semibold text-navy-700 hover:underline pt-1"
                    >
                      Open journey monitoring →
                    </Link>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-600">
                    Showing <strong>{visibleJourneys.length}</strong> active/alert journey(s).
                    Select a specific vehicle to inspect declared vs observed checkpoints and
                    TTAD timing details.
                  </p>
                )}
              </div>
            </Card>
          )}

          {sidebarTab === 'posts' && (
            <>
              {adminFeedback && (
                <div
                  role="status"
                  className="rounded-lg border border-navy-200 bg-navy-50 px-3 py-2 text-xs text-navy-900"
                >
                  {adminFeedback}
                </div>
              )}

              {selectedItem ? (
                <Card
                  title={selectedItem.post.name}
                  subtitle={`${selectedItem.talukName} Taluk • ${selectedItem.post.policeStation}`}
                  action={
                    <Badge variant={selectedItem.post.status === 'active' ? 'active' : 'inactive'}>
                      {selectedItem.post.status === 'active' ? 'Active' : 'Inactive'}
                    </Badge>
                  }
                >
                  <div className="space-y-3.5 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          VERIFICATION_META[selectedItem.post.verificationStatus ?? 'unverified']
                            .variant
                        }
                        dot={false}
                      >
                        {
                          VERIFICATION_META[selectedItem.post.verificationStatus ?? 'unverified']
                            .label
                        }
                      </Badge>
                      <Badge variant="neutral" dot={false}>
                        {selectedItem.post.id}
                      </Badge>
                      <Badge variant="neutral" dot={false}>
                        {selectedItem.post.category}
                      </Badge>
                    </div>

                    {selectedItem.post.roadName && (
                      <p className="text-slate-700">
                        Road: <strong>{selectedItem.post.roadName}</strong>
                      </p>
                    )}

                    <p className="font-mono text-[11px] text-slate-500">
                      WGS84: {selectedItem.post.lat.toFixed(5)}, {selectedItem.post.lng.toFixed(5)}
                      {selectedItem.post.updatedAt
                        ? ` • Updated ${formatDateTime(selectedItem.post.updatedAt)}`
                        : ''}
                    </p>

                    {/* Operational Metrics Grid */}
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                        <p className="text-base font-bold text-navy-900 tabular-nums">
                          {selectedItem.todayInspections}
                        </p>
                        <p className="text-[10px] text-slate-600">Today insp.</p>
                      </div>
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
                        <p className="text-base font-bold text-emerald-800 tabular-nums">
                          {selectedItem.recordedArrivals}
                        </p>
                        <p className="text-[10px] text-emerald-900">Recorded arr.</p>
                      </div>
                      <div className="rounded-lg border border-navy-100 bg-navy-50 p-2">
                        <p className="text-base font-bold text-navy-900 tabular-nums">
                          {selectedItem.expectedArrivals}
                        </p>
                        <p className="text-[10px] text-navy-800">Expected arr.</p>
                      </div>
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2">
                        <p className="text-base font-bold text-amber-800 tabular-nums">
                          {selectedItem.overdueJourneys}
                        </p>
                        <p className="text-[10px] text-amber-900">Overdue</p>
                      </div>
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2">
                        <p className="text-base font-bold text-amber-800 tabular-nums">
                          {selectedItem.unresolvedDiscrepancies}
                        </p>
                        <p className="text-[10px] text-amber-900">Route disc.</p>
                      </div>
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2">
                        <p className="text-base font-bold text-amber-800 tabular-nums">
                          {selectedItem.travelTimeAnomalies}
                        </p>
                        <p className="text-[10px] text-amber-900">TTAD anom.</p>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <p className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        Assigned officers ({selectedItem.officerNames.length})
                      </p>
                      <p className="text-slate-600">
                        {selectedItem.officerNames.length > 0
                          ? selectedItem.officerNames.join(', ')
                          : 'None assigned'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Last activity:{' '}
                        {selectedItem.lastActivityAt
                          ? formatDateTime(selectedItem.lastActivityAt)
                          : 'No activity recorded'}
                      </p>
                    </div>

                    {/* Admin-only Map Reposition Controls */}
                    {isAdmin && (
                      <div className="border-t border-slate-200 pt-2.5 space-y-2">
                        {!repositioning ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              className="flex-1"
                              leftIcon={<Crosshair className="h-3.5 w-3.5" />}
                              onClick={() => handleStartReposition(selectedItem.post)}
                            >
                              Reposition on map
                            </Button>
                            <Link to="/checkposts">
                              <Button variant="ghost" size="sm">
                                Registry
                              </Button>
                            </Link>
                          </div>
                        ) : (
                          <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-2.5 space-y-2">
                            <p className="font-semibold text-amber-950">
                              Click map or enter coordinates
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <Input
                                label="Lat"
                                type="number"
                                step="0.000001"
                                value={draftLat}
                                onChange={(e) => setDraftLat(e.target.value)}
                              />
                              <Input
                                label="Lng"
                                type="number"
                                step="0.000001"
                                value={draftLng}
                                onChange={(e) => setDraftLng(e.target.value)}
                              />
                            </div>
                            <Select
                              label="Taluk"
                              value={draftTaluk}
                              onChange={(e) => setDraftTaluk(e.target.value)}
                              options={SHIVAMOGGA_TALUKS.map((t) => ({ value: t, label: t }))}
                            />
                            <Input
                              label="Road name"
                              value={draftRoadName}
                              onChange={(e) => setDraftRoadName(e.target.value)}
                            />
                            <Select
                              label="Verification"
                              value={draftVerification}
                              onChange={(e) =>
                                setDraftVerification(e.target.value as CheckPostVerificationStatus)
                              }
                              options={[
                                { value: 'demo_placeholder', label: 'Unverified location' },
                                { value: 'verified_official', label: 'Official verified' },
                                { value: 'unverified', label: 'Unverified' },
                              ]}
                            />
                            <div className="flex gap-2">
                              <Button size="sm" className="flex-1" onClick={handleSaveReposition}>
                                Save coords
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setRepositioning(false)}
                              >
                                Cancel
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Navigation Links */}
                    <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-slate-200 text-center text-[11px] font-semibold">
                      <Link
                        to="/history"
                        className="rounded-lg border border-slate-200 py-1.5 text-navy-800 hover:bg-slate-50"
                      >
                        Inspections
                      </Link>
                      <Link
                        to="/dashboard"
                        className="rounded-lg border border-slate-200 py-1.5 text-navy-800 hover:bg-slate-50"
                      >
                        Journeys
                      </Link>
                      <Link
                        to="/incidents"
                        className="rounded-lg border border-slate-200 py-1.5 text-navy-800 hover:bg-slate-50"
                      >
                        Incidents ({selectedItem.openIncidents.length})
                      </Link>
                    </div>
                  </div>
                </Card>
              ) : (
                <Card padding="sm">
                  <div className="flex items-start gap-2.5 text-xs text-slate-600">
                    <MapPin className="h-4 w-4 shrink-0 text-navy-700 mt-0.5" aria-hidden="true" />
                    <p>
                      Click any checkpost marker or taluk polygon on the map to inspect real-time
                      counts, arrivals, discrepancies, and officer assignments.
                    </p>
                  </div>
                </Card>
              )}

              <Card
                title={`Checkposts (${filteredPosts.length})`}
                subtitle="Select to focus map"
                padding="none"
              >
                <ul className="divide-y divide-slate-200 max-h-[290px] overflow-y-auto xl:max-h-none">
                  {filteredPosts.map((item) => {
                    const isSelected = selectedPostId === item.post.id;
                    const disc = item.unresolvedDiscrepancies + item.travelTimeAnomalies;
                    return (
                      <li key={item.post.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPostId(item.post.id);
                            setRepositioning(false);
                          }}
                          className={`w-full text-left px-4 py-2.5 transition-colors cursor-pointer space-y-1 ${
                            isSelected ? 'bg-navy-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-navy-900 leading-snug">
                              {item.post.name}
                            </span>
                            <Badge variant={item.post.status === 'active' ? 'active' : 'inactive'}>
                              {item.post.status === 'active' ? 'Active' : 'Inactive'}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            {item.talukName} • {item.post.roadName ?? item.post.category}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-600">
                            <span>{item.totalInspections} insp</span>
                            <span>• {item.officerNames.length} off.</span>
                            {item.openIncidents.length > 0 && (
                              <Badge variant="reported">{item.openIncidents.length} inc</Badge>
                            )}
                            {disc > 0 && <Badge variant="amber">{disc} disc/anom</Badge>}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                  {filteredPosts.length === 0 && (
                    <li className="px-4 py-6 text-center text-xs text-slate-500">
                      No checkposts match the active filters.
                    </li>
                  )}
                </ul>
              </Card>
            </>
          )}
        </div>
      </div>

      {/* Explicit Data Provenance & Non-GPS Notice */}
      <p role="note" className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-navy-700" aria-hidden="true" />
        <span>
          District and taluk boundaries, roads, rivers and towns are <strong>OpenStreetMap data</strong> (WGS84,
          rel/2020649, © OSM contributors, ODbL 1.0, cached locally). Check post pins labelled{' '}
          <strong>Unverified</strong> are placed on road coordinates pending official installation verification.
          Solid lines connect recorded check post visits; dashed lines are declared or estimated routes,{' '}
          <strong>never</strong> live GPS tracking.
        </span>
      </p>

      {/* District-Level Aggregate Geographical Analytics */}
      <DistrictAnalyticsPanel
        selectedTaluk={talukFilter}
        onSelectTaluk={handleSelectTaluk}
        selectedCheckPostId={selectedPostId}
        onSelectCheckPost={(id) => {
          setSelectedPostId(id);
          if (id) setSidebarTab('posts');
        }}
        category={analyticsCategory}
        onCategoryChange={setAnalyticsCategory}
      />
    </div>
  );
}
