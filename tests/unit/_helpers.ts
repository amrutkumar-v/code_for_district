import { ALL_STAFF_ROLES, type UserRole } from '../../src/types';

export { ALL_STAFF_ROLES };

export const ROUTE_TYPES_EXTENDED: [
  'dashboard' | 'map' | 'incidents' | 'incidentDetail' | 'reports' | 'inspect' | 'history' | 'checkposts' | 'admin',
  UserRole[],
][] = [
  ['dashboard', ['supervisor', 'admin']],
  ['map', ['supervisor', 'admin']],
  ['incidents', ['supervisor', 'admin', 'revenue_officer', 'excise_officer']],
  ['incidentDetail', ['supervisor', 'admin', 'officer', 'revenue_officer', 'excise_officer']],
  ['reports', ['supervisor', 'admin', 'station_roster_manager']],
  ['inspect', ['officer', 'admin']],
  ['history', ['officer', 'supervisor', 'admin']],
  ['checkposts', ['supervisor', 'admin', 'station_roster_manager']],
  ['admin', ['admin']],
];
