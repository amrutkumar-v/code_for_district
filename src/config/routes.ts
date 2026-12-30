import type { UserRole } from '../types';

export const ROLE_HOME: Record<UserRole, string> = {
  revenue_officer: '/incidents',
  excise_officer: '/incidents',
  officer: '/inspect',
  station_roster_manager: '/checkposts?tab=rosters',
  supervisor: '/dashboard',
  admin: '/admin',
};

export const ROLE_LABELS: Record<UserRole, string> = {
  revenue_officer: 'Revenue Department',
  excise_officer: 'Excise Department',
  officer: 'Check Post Officer',
  station_roster_manager: 'Station Roster Manager',
  supervisor: 'Senior Officer',
  admin: 'Administrator',
};

export interface NavItemConfig {
  path: string;
  label: string;
  group: 'monitoring' | 'operations';
  roles: UserRole[];
  icon:
    | 'dashboard'
    | 'briefing'
    | 'map'
    | 'incidents'
    | 'reports'
    | 'inspect'
    | 'history'
    | 'checkposts'
    | 'admin';
}

export const NAV_ITEMS: NavItemConfig[] = [
  {
    path: '/dashboard',
    label: 'Dashboard',
    group: 'monitoring',
    roles: ['supervisor', 'admin'],
    icon: 'dashboard',
  },
  {
    path: '/briefing',
    label: 'Briefing',
    group: 'monitoring',
    roles: ['supervisor', 'admin'],
    icon: 'briefing',
  },
  {
    path: '/map',
    label: 'Check Post Map',
    group: 'monitoring',
    roles: ['supervisor', 'admin'],
    icon: 'map',
  },
  {
    path: '/incidents',
    label: 'Incidents',
    group: 'monitoring',
    roles: ['supervisor', 'admin', 'revenue_officer', 'excise_officer'],
    icon: 'incidents',
  },
  {
    path: '/reports',
    label: 'Reports',
    group: 'monitoring',
    roles: ['supervisor', 'admin', 'station_roster_manager'],
    icon: 'reports',
  },
  {
    path: '/inspect',
    label: 'New Inspection',
    group: 'operations',
    roles: ['officer', 'admin'],
    icon: 'inspect',
  },
  {
    path: '/history',
    label: 'Inspection History',
    group: 'operations',
    roles: ['officer', 'supervisor', 'admin'],
    icon: 'history',
  },
  {
    path: '/checkposts',
    label: 'Check Posts',
    group: 'operations',
    roles: ['supervisor', 'admin', 'station_roster_manager'],
    icon: 'checkposts',
  },
  {
    path: '/admin',
    label: 'Admin',
    group: 'operations',
    roles: ['admin'],
    icon: 'admin',
  },
];

export const ROUTE_ACCESS = {
  dashboard: ['supervisor', 'admin'] as UserRole[],
  briefing: ['supervisor', 'admin'] as UserRole[],
  map: ['supervisor', 'admin'] as UserRole[],
  incidents: ['supervisor', 'admin', 'revenue_officer', 'excise_officer'] as UserRole[],
  incidentDetail: ['supervisor', 'admin', 'officer', 'revenue_officer', 'excise_officer'] as UserRole[],
  reports: ['supervisor', 'admin', 'station_roster_manager'] as UserRole[],
  inspect: ['officer', 'admin'] as UserRole[],
  history: ['officer', 'supervisor', 'admin'] as UserRole[],
  checkposts: ['supervisor', 'admin', 'station_roster_manager'] as UserRole[],
  admin: ['admin'] as UserRole[],
};
