import { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import {
  GeoJSON,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  SHIVAMOGGA_DISTRICT_BOUNDS,
  SHIVAMOGGA_DISTRICT_CENTER,
  loadShivamoggaGeoBundle,
  type ShivamoggaGeoBundle,
} from '../../lib/geoData';
import type { CheckPost } from '../../types';

export const SHIVAMOGGA_CENTER: [number, number] = SHIVAMOGGA_DISTRICT_CENTER;

function makePinIcon(color: string, label: string, selected = false): L.DivIcon {
  const size = selected ? 32 : 24;
  return L.divIcon({
    className: '',
    html: `<div style="
      width:${size}px;
      height:${size}px;
      border-radius:9999px;
      background:${color};
      border:3px solid #ffffff;
      box-shadow:0 2px 8px rgba(15,31,61,0.45);
      display:flex;
      align-items:center;
      justify-content:center;
      color:#ffffff;
      font-size:${selected ? 11 : 10}px;
      font-weight:700;
      font-family:'IBM Plex Sans',sans-serif;
    ">${label}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function ResizeInvalidator() {
  const map = useMap();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [map]);
  return null;
}

function RecenterController({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      map.setView([lat, lng], map.getZoom(), { animate: true });
    }
  }, [lat, lng, map]);
  return null;
}

function ClickPicker({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(event) {
      onPick(
        Number(event.latlng.lat.toFixed(6)),
        Number(event.latlng.lng.toFixed(6))
      );
    },
  });
  return null;
}

function DistrictBoundaryOverlay({ bundle }: { bundle: ShivamoggaGeoBundle | null }) {
  if (!bundle) return null;
  return (
    <>
      <GeoJSON
        key="picker-neighbours"
        data={bundle.neighbours as unknown as GeoJSON.GeoJsonObject}
        interactive={false}
        style={{
          color: '#cbd5e1',
          weight: 1,
          fillColor: '#f1f5f9',
          fillOpacity: 0.45,
        }}
      />
      <GeoJSON
        key="picker-taluks"
        data={bundle.taluks as unknown as GeoJSON.GeoJsonObject}
        interactive={false}
        style={{
          color: '#64748b',
          weight: 1,
          dashArray: '4 3',
          fillColor: '#ffffff',
          fillOpacity: 0.25,
        }}
      />
      <GeoJSON
        key="picker-district"
        data={bundle.district as unknown as GeoJSON.GeoJsonObject}
        interactive={false}
        style={{
          color: '#0f1f3d',
          weight: 2.2,
          fill: false,
        }}
      />
    </>
  );
}

export interface CheckPostLocationPickerProps {
  lat: number;
  lng: number;
  status: 'active' | 'inactive';
  onChange: (lat: number, lng: number) => void;
  existingPosts?: CheckPost[];
  editingPostId?: string;
}

/**
 * Interactive Leaflet coordinate picker for creating/editing check posts.
 * Displays verified local Shivamogga district & taluk boundaries so picking
 * works offline even when background OSM tiles fail.
 */
export function CheckPostLocationPicker({
  lat,
  lng,
  status,
  onChange,
  existingPosts = [],
  editingPostId,
}: CheckPostLocationPickerProps) {
  const [geoBundle, setGeoBundle] = useState<ShivamoggaGeoBundle | null>(null);
  const [tileError, setTileError] = useState(false);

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

  const validCoords =
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  const displayLat = validCoords ? lat : SHIVAMOGGA_CENTER[0];
  const displayLng = validCoords ? lng : SHIVAMOGGA_CENTER[1];

  const selectedIcon = useMemo(
    () => makePinIcon(status === 'active' ? '#059669' : '#475569', 'CP', true),
    [status]
  );

  const otherActiveIcon = useMemo(() => makePinIcon('#1e3a6d', '•', false), []);
  const otherInactiveIcon = useMemo(() => makePinIcon('#94a3b8', '•', false), []);

  const otherPosts = useMemo(
    () => existingPosts.filter((cp) => cp.id !== editingPostId),
    [existingPosts, editingPostId]
  );

  return (
    <div className="relative rounded-xl border border-slate-300 overflow-hidden bg-slate-100 h-64 sm:h-72 w-full">
      {tileError && (
        <div className="pointer-events-none absolute top-2 left-2 z-[450] rounded bg-amber-50/95 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
          Vector fallback active (tiles offline)
        </div>
      )}
      <MapContainer
        center={[displayLat, displayLng]}
        zoom={9}
        className="h-full w-full"
        scrollWheelZoom
        style={{ background: '#e2e8f0' }}
      >
        <ResizeInvalidator />
        <RecenterController lat={displayLat} lng={displayLng} />
        <ClickPicker onPick={onChange} />
        {!tileError && (
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{ tileerror: () => setTileError(true) }}
          />
        )}
        <DistrictBoundaryOverlay bundle={geoBundle} />

        {otherPosts.map((cp) => (
          <Marker
            key={cp.id}
            position={[cp.lat, cp.lng]}
            icon={cp.status === 'active' ? otherActiveIcon : otherInactiveIcon}
          >
            <Popup>
              <div className="text-xs">
                <p className="font-semibold text-navy-900">{cp.name}</p>
                <p className="text-slate-600">
                  {cp.taluk ? `${cp.taluk} • ` : ''}
                  {cp.policeStation} • {cp.status === 'active' ? 'Active' : 'Inactive'}
                </p>
              </div>
            </Popup>
          </Marker>
        ))}

        {validCoords && (
          <Marker
            position={[displayLat, displayLng]}
            icon={selectedIcon}
            draggable
            eventHandlers={{
              dragend(event) {
                const marker = event.target as L.Marker;
                const pos = marker.getLatLng();
                onChange(
                  Number(pos.lat.toFixed(6)),
                  Number(pos.lng.toFixed(6))
                );
              },
            }}
          >
            <Popup>
              <div className="text-xs">
                <p className="font-semibold text-navy-900">Selected location</p>
                <p className="font-mono text-slate-700">
                  {displayLat.toFixed(5)}, {displayLng.toFixed(5)}
                </p>
                <p className="text-slate-500 mt-0.5">Click map or drag pin to adjust.</p>
              </div>
            </Popup>
          </Marker>
        )}
      </MapContainer>
    </div>
  );
}

export interface CheckPostOverviewMapProps {
  posts: CheckPost[];
  onSelectPost?: (post: CheckPost) => void;
}

export function CheckPostOverviewMap({
  posts,
  onSelectPost,
}: CheckPostOverviewMapProps) {
  const [geoBundle, setGeoBundle] = useState<ShivamoggaGeoBundle | null>(null);
  const [tileError, setTileError] = useState(false);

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

  const activeIcon = useMemo(() => makePinIcon('#059669', 'A', false), []);
  const inactiveIcon = useMemo(() => makePinIcon('#64748b', 'I', false), []);

  return (
    <div className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-72 w-full">
      {tileError && (
        <div className="pointer-events-none absolute top-2 left-2 z-[450] rounded bg-amber-50/95 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
          Offline vector boundaries active
        </div>
      )}
      <MapContainer
        bounds={SHIVAMOGGA_DISTRICT_BOUNDS}
        boundsOptions={{ padding: [16, 16] }}
        className="h-full w-full"
        scrollWheelZoom={false}
        style={{ background: '#e2e8f0' }}
      >
        <ResizeInvalidator />
        {!tileError && (
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{ tileerror: () => setTileError(true) }}
          />
        )}
        <DistrictBoundaryOverlay bundle={geoBundle} />
        {posts.map((post) => (
          <Marker
            key={post.id}
            position={[post.lat, post.lng]}
            icon={post.status === 'active' ? activeIcon : inactiveIcon}
            eventHandlers={
              onSelectPost
                ? {
                    click: () => onSelectPost(post),
                  }
                : undefined
            }
          >
            <Popup>
              <div className="text-xs space-y-1">
                <p className="font-semibold text-navy-900">{post.name}</p>
                <p className="text-slate-600">
                  {post.taluk ? `${post.taluk} • ` : ''}
                  {post.policeStation} • {post.category}
                </p>
                {post.roadName && (
                  <p className="text-[11px] text-slate-600">Road: {post.roadName}</p>
                )}
                <p className="font-medium">
                  Status: {post.status === 'active' ? 'Active' : 'Inactive'}
                  {post.verificationStatus === 'demo_placeholder'
                    ? ' (Unverified location)'
                    : post.verificationStatus === 'verified_official'
                      ? ' (Official verified)'
                      : ''}
                </p>
                <p className="font-mono text-[11px] text-slate-500">
                  {post.lat.toFixed(5)}, {post.lng.toFixed(5)}
                </p>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
