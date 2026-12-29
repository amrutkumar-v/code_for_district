import { create } from 'zustand';
import {
  SAMPLE_CHECK_POSTS,
  SAMPLE_INCIDENTS,
  SAMPLE_INSPECTIONS,
  SAMPLE_USERS,
} from './data/sample';
import type {
  CheckPost,
  Incident,
  Inspection,
  SharedData,
  TimelineEntry,
  User,
} from './types';

// ---------------------------------------------------------------------------
// Storage adapter (swap these helpers for REST/WebSocket calls later)
// ---------------------------------------------------------------------------
const SHARED_STORAGE_KEY = 'ecpms_shared_data_v1';
const SESSION_USER_KEY = 'ecpms_session_user_v1';

function buildSeedData(): SharedData {
  return {
    checkPosts: structuredClone(SAMPLE_CHECK_POSTS),
    inspections: structuredClone(SAMPLE_INSPECTIONS),
    incidents: structuredClone(SAMPLE_INCIDENTS),
  };
}

function isValidSharedData(value: unknown): value is SharedData {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    Array.isArray(candidate.checkPosts) &&
    Array.isArray(candidate.inspections) &&
    Array.isArray(candidate.incidents)
  );
}

function writeSharedData(data: SharedData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SHARED_STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.error('Failed to persist shared data to localStorage:', err);
  }
}

function readSharedData(): SharedData {
  if (typeof window === 'undefined') return buildSeedData();
  try {
    const raw = window.localStorage.getItem(SHARED_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isValidSharedData(parsed)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Corrupt shared data in localStorage; reseeding:', err);
  }
  const seed = buildSeedData();
  writeSharedData(seed);
  return seed;
}

function readSessionUser(users: User[]): User | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<User>;
    if (typeof parsed?.id !== 'string') return null;
    const matched = users.find((u) => u.id === parsed.id);
    if (matched) return matched;
    if (
      typeof parsed.name === 'string' &&
      (parsed.role === 'officer' ||
        parsed.role === 'supervisor' ||
        parsed.role === 'admin')
    ) {
      return parsed as User;
    }
    return null;
  } catch {
    return null;
  }
}

function writeSessionUser(user: User | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (user) {
      window.sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(user));
    } else {
      window.sessionStorage.removeItem(SESSION_USER_KEY);
    }
  } catch (err) {
    console.error('Failed to persist session user:', err);
  }
}

function createId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${randomPart}`;
}

function generateInspectionRefNo(existingCount: number): string {
  const year = new Date().getFullYear();
  const seq = String(existingCount + 1).padStart(4, '0');
  return `SHV-${year}-${seq}`;
}

// ---------------------------------------------------------------------------
// Store types
// ---------------------------------------------------------------------------
export type NewInspectionInput = Omit<Inspection, 'id' | 'refNo' | 'createdAt'> &
  Partial<Pick<Inspection, 'id' | 'refNo' | 'createdAt'>>;

export type NewIncidentInput = Omit<Incident, 'id' | 'createdAt' | 'timeline'> &
  Partial<Pick<Incident, 'id' | 'createdAt' | 'timeline'>>;

export type NewCheckPostInput = Omit<CheckPost, 'id'> &
  Partial<Pick<CheckPost, 'id'>>;

export type IncidentPatch = Partial<Omit<Incident, 'id'>>;
export type CheckPostPatch = Partial<Omit<CheckPost, 'id'>>;

export interface TimelineEntryInput {
  time?: string;
  userId?: string;
  action: string;
  note?: string;
}

export interface AppStoreState {
  currentUser: User | null;
  users: User[];
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];

  // Auth actions (sessionStorage — isolated per browser tab)
  login: (userId: string) => User | null;
  logout: () => void;

  // Shared record actions (localStorage — synced live across browser tabs)
  addInspection: (input: NewInspectionInput) => Inspection;
  addIncident: (input: NewIncidentInput) => Incident;
  updateIncident: (
    id: string,
    patch: IncidentPatch,
    timelineEntry?: TimelineEntryInput
  ) => Incident | null;
  addCheckPost: (input: NewCheckPostInput) => CheckPost;
  updateCheckPost: (id: string, patch: CheckPostPatch) => CheckPost | null;

  // Utility
  resetDemoData: () => void;
}

// ---------------------------------------------------------------------------
// Zustand store
// ---------------------------------------------------------------------------
const initialUsers = structuredClone(SAMPLE_USERS);
const initialShared = readSharedData();
const initialSessionUser = readSessionUser(initialUsers);

export const useAppStore = create<AppStoreState>((set, get) => ({
  currentUser: initialSessionUser,
  users: initialUsers,
  checkPosts: initialShared.checkPosts,
  inspections: initialShared.inspections,
  incidents: initialShared.incidents,

  login: (userId) => {
    const user = get().users.find((u) => u.id === userId) ?? null;
    if (!user) return null;
    writeSessionUser(user);
    set({ currentUser: user });
    return user;
  },

  logout: () => {
    writeSessionUser(null);
    set({ currentUser: null });
  },

  addInspection: (input) => {
    const latest = readSharedData();
    const record: Inspection = {
      ...input,
      id: input.id ?? createId('ins'),
      refNo: input.refNo ?? generateInspectionRefNo(latest.inspections.length),
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    const next: SharedData = {
      ...latest,
      inspections: [record, ...latest.inspections],
    };
    writeSharedData(next);
    set(next);
    return record;
  },

  addIncident: (input) => {
    const latest = readSharedData();
    const createdAt = input.createdAt ?? new Date().toISOString();
    const actorId = get().currentUser?.id ?? 'system';
    const defaultTimeline: TimelineEntry[] = [
      {
        time: createdAt,
        userId: actorId,
        action: 'Incident reported',
        note: 'Logged as suspected violation pending officer review.',
      },
    ];
    const record: Incident = {
      ...input,
      id: input.id ?? createId('inc'),
      createdAt,
      timeline:
        input.timeline && input.timeline.length > 0
          ? input.timeline
          : defaultTimeline,
    };
    const next: SharedData = {
      ...latest,
      incidents: [record, ...latest.incidents],
    };
    writeSharedData(next);
    set(next);
    return record;
  },

  updateIncident: (id, patch, timelineEntry) => {
    const latest = readSharedData();
    const idx = latest.incidents.findIndex((inc) => inc.id === id);
    if (idx === -1) return null;

    const existing = latest.incidents[idx];
    const now = new Date().toISOString();
    const actorId = timelineEntry?.userId ?? get().currentUser?.id ?? 'system';

    const baseTimeline = patch.timeline ?? existing.timeline;
    const appendedEntries: TimelineEntry[] = [];

    if (timelineEntry) {
      appendedEntries.push({
        time: timelineEntry.time ?? now,
        userId: actorId,
        action: timelineEntry.action,
        note: timelineEntry.note,
      });
    } else if (!patch.timeline) {
      if (patch.assignedTo !== undefined && patch.assignedTo !== existing.assignedTo) {
        const assignee = get().users.find((u) => u.id === patch.assignedTo);
        appendedEntries.push({
          time: now,
          userId: actorId,
          action: assignee
            ? `Assigned to ${assignee.name}`
            : patch.assignedTo
              ? `Assigned to ${patch.assignedTo}`
              : 'Assignment cleared',
        });
      }
      if (patch.status !== undefined && patch.status !== existing.status) {
        appendedEntries.push({
          time: now,
          userId: actorId,
          action: `Status changed to ${patch.status}`,
        });
      }
    }

    const updated: Incident = {
      ...existing,
      ...patch,
      id: existing.id,
      timeline: [...baseTimeline, ...appendedEntries],
    };

    const nextIncidents = [...latest.incidents];
    nextIncidents[idx] = updated;

    const next: SharedData = {
      ...latest,
      incidents: nextIncidents,
    };
    writeSharedData(next);
    set(next);
    return updated;
  },

  addCheckPost: (input) => {
    const latest = readSharedData();
    const record: CheckPost = {
      ...input,
      id: input.id ?? createId('cp'),
    };
    const next: SharedData = {
      ...latest,
      checkPosts: [...latest.checkPosts, record],
    };
    writeSharedData(next);
    set(next);
    return record;
  },

  updateCheckPost: (id, patch) => {
    const latest = readSharedData();
    const idx = latest.checkPosts.findIndex((cp) => cp.id === id);
    if (idx === -1) return null;

    const updated: CheckPost = {
      ...latest.checkPosts[idx],
      ...patch,
      id,
    };

    const nextCheckPosts = [...latest.checkPosts];
    nextCheckPosts[idx] = updated;

    const next: SharedData = {
      ...latest,
      checkPosts: nextCheckPosts,
    };
    writeSharedData(next);
    set(next);
    return updated;
  },

  resetDemoData: () => {
    const seed = buildSeedData();
    writeSharedData(seed);
    set(seed);
  },
}));

// Cross-tab live synchronization for shared records (localStorage storage event)
let crossTabListenerAttached = false;

export function attachCrossTabSync(): void {
  if (typeof window === 'undefined' || crossTabListenerAttached) return;
  crossTabListenerAttached = true;

  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== SHARED_STORAGE_KEY && event.key !== null) return;
    if (event.newValue) {
      try {
        const parsed: unknown = JSON.parse(event.newValue);
        if (isValidSharedData(parsed)) {
          useAppStore.setState({
            checkPosts: parsed.checkPosts,
            inspections: parsed.inspections,
            incidents: parsed.incidents,
          });
          return;
        }
      } catch (err) {
        console.warn('Failed to parse cross-tab storage update:', err);
      }
    }
    const refreshed = readSharedData();
    useAppStore.setState({
      checkPosts: refreshed.checkPosts,
      inspections: refreshed.inspections,
      incidents: refreshed.incidents,
    });
  });
}

attachCrossTabSync();
