/**
 * Real Shivamogga District WGS84 GeoJSON loader, cache, and spatial utilities.
 * Datasets are served locally from /geo/*.geojson (ODbL 1.0 © OpenStreetMap contributors)
 * so administrative boundaries, taluks, roads, water bodies, and towns remain
 * usable even when internet connectivity fails.
 */

export interface GeoMetadata {
  source: string;
  license: string;
  attribution: string;
  crs: string;
  fetchedAt: string;
  osmRelationId?: number;
  simplificationDeg?: number;
  note?: string;
  counts?: Record<string, number>;
}

export interface GeoPolygon {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface GeoMultiPolygon {
  type: 'MultiPolygon';
  coordinates: number[][][][];
}

export interface GeoLineString {
  type: 'LineString';
  coordinates: number[][];
}

export interface GeoPoint {
  type: 'Point';
  coordinates: [number, number];
}

export interface GeoFeature<P = Record<string, unknown>, G = GeoPolygon | GeoMultiPolygon | GeoLineString | GeoPoint> {
  type: 'Feature';
  properties: P;
  geometry: G;
}

export interface GeoFeatureCollection<P = Record<string, unknown>, G = GeoPolygon | GeoMultiPolygon | GeoLineString | GeoPoint> {
  type: 'FeatureCollection';
  metadata?: GeoMetadata;
  features: GeoFeature<P, G>[];
}

export interface DistrictProps {
  id: string;
  name: string;
  osmName: string;
  officialName: string;
  nameKn?: string;
  state: string;
  lgdCode?: string;
  wikidata?: string;
  osmId: number;
  center: [number, number]; // [lat, lng]
  areaNote?: string;
}

export interface TalukProps {
  id: string;
  name: string;
  osmName: string;
  nameKn?: string | null;
  headquarters: string;
  lgdCode?: string | null;
  wikidata?: string | null;
  osmId: number;
  center: [number, number]; // [lat, lng]
}

export interface NeighbourDistrictProps {
  id: string;
  name: string;
  nameKn?: string | null;
  lgdCode?: string | null;
  osmId: number;
  center: [number, number]; // [lat, lng]
}

export interface PlaceProps {
  id: string;
  osmId: number;
  name: string;
  nameKn?: string | null;
  place: 'city' | 'town' | 'village' | string;
  population?: number | null;
  taluk?: string | null;
}

export interface RoadProps {
  id: string;
  osmId: number;
  roadClass: 'NH' | 'SH' | 'MDR';
  highway: string;
  ref?: string | null;
  name?: string | null;
  surface?: string | null;
}

export interface WaterProps {
  id: string;
  kind: 'river' | 'reservoir' | 'lake' | string;
  name: string;
  nameKn?: string | null;
  osmId: number;
}

export interface ShivamoggaGeoBundle {
  district: GeoFeatureCollection<DistrictProps, GeoPolygon | GeoMultiPolygon>;
  taluks: GeoFeatureCollection<TalukProps, GeoPolygon | GeoMultiPolygon>;
  neighbours: GeoFeatureCollection<NeighbourDistrictProps, GeoPolygon | GeoMultiPolygon>;
  places: GeoFeatureCollection<PlaceProps, GeoPoint>;
  roads: GeoFeatureCollection<RoadProps, GeoLineString>;
  water: GeoFeatureCollection<WaterProps, GeoLineString | GeoPolygon | GeoMultiPolygon>;
  loadedAt: string;
}

/** Verified Shivamogga district bounding box [[south, west], [north, east]] (OSM rel/2020649). */
export const SHIVAMOGGA_DISTRICT_BOUNDS: [[number, number], [number, number]] = [
  [13.4568, 74.6252],
  [14.6544, 75.8788],
];

/** Approximate geographic centre of Shivamogga district (OSM rel/2020649). */
export const SHIVAMOGGA_DISTRICT_CENTER: [number, number] = [14.0557, 75.2381];

let cachedBundle: ShivamoggaGeoBundle | null = null;
let inflightBundle: Promise<ShivamoggaGeoBundle> | null = null;

async function fetchJson<T>(url: string): Promise<T> {
  const resp = await fetch(url, { cache: 'force-cache' });
  if (!resp.ok) {
    throw new Error(`Failed to load ${url} (HTTP ${resp.status})`);
  }
  return (await resp.json()) as T;
}

export async function loadShivamoggaGeoBundle(): Promise<ShivamoggaGeoBundle> {
  if (cachedBundle) return cachedBundle;
  if (inflightBundle) return inflightBundle;

  inflightBundle = Promise.all([
    fetchJson<ShivamoggaGeoBundle['district']>('/geo/shivamogga-district.geojson'),
    fetchJson<ShivamoggaGeoBundle['taluks']>('/geo/shivamogga-taluks.geojson'),
    fetchJson<ShivamoggaGeoBundle['neighbours']>('/geo/neighbouring-districts.geojson'),
    fetchJson<ShivamoggaGeoBundle['places']>('/geo/shivamogga-places.geojson'),
    fetchJson<ShivamoggaGeoBundle['roads']>('/geo/shivamogga-roads.geojson'),
    fetchJson<ShivamoggaGeoBundle['water']>('/geo/shivamogga-water.geojson'),
  ])
    .then(([district, taluks, neighbours, places, roads, water]) => {
      const bundle: ShivamoggaGeoBundle = {
        district,
        taluks,
        neighbours,
        places,
        roads,
        water,
        loadedAt: new Date().toISOString(),
      };
      cachedBundle = bundle;
      return bundle;
    })
    .finally(() => {
      inflightBundle = null;
    });

  return inflightBundle;
}

export function getCachedGeoBundle(): ShivamoggaGeoBundle | null {
  return cachedBundle;
}

function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInPolygonGeometry(
  lat: number,
  lng: number,
  geom: GeoPolygon | GeoMultiPolygon
): boolean {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    if (!poly[0]) continue;
    if (pointInRing(lng, lat, poly[0])) {
      const inHole = poly.slice(1).some((hole) => pointInRing(lng, lat, hole));
      if (!inHole) return true;
    }
  }
  return false;
}

export function isPointInShivamoggaDistrict(
  lat: number,
  lng: number,
  bundle: ShivamoggaGeoBundle | null
): boolean | null {
  if (!bundle || bundle.district.features.length === 0) return null;
  return pointInPolygonGeometry(lat, lng, bundle.district.features[0].geometry);
}

export function findTalukForCoordinates(
  lat: number,
  lng: number,
  bundle: ShivamoggaGeoBundle | null
): string | null {
  if (!bundle) return null;
  for (const feature of bundle.taluks.features) {
    if (pointInPolygonGeometry(lat, lng, feature.geometry)) {
      return feature.properties.name;
    }
  }
  return null;
}

export function getFeatureLatLngBounds(
  geom: GeoPolygon | GeoMultiPolygon
): [[number, number], [number, number]] {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    for (const ring of poly) {
      for (const [lng, lat] of ring) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }
    }
  }
  return [
    [minLat, minLng],
    [maxLat, maxLng],
  ];
}
