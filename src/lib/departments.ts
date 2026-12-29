import type { IncidentCategory, UserRole } from '../types';

/** Incident categories each department account may work on, at its assigned check post. */
export const DEPARTMENT_CATEGORIES: Partial<Record<UserRole, readonly IncidentCategory[]>> = {
  revenue_officer: ['cash', 'other'],
  excise_officer: ['liquor', 'drugs'],
};
