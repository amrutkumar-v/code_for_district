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

interface StoredSharedData extends SharedData {
  users: User[];
}

function buildSeedData(): StoredSharedData {
  return {
    users: structuredClone(SAMPLE_USERS),
    checkPosts: structuredClone(SAMPLE_CHECK_POSTS),
    inspections: structuredClone(SAMPLE_INSPECTIONS),
    incidents: structuredClone(SAMPLE_INCIDENTS),
  };
}

function reconcileLegacyUsers(checkPosts: CheckPost[]): User[] {
  const assignedPostByUser = new Map<string, string>();
  for (const cp of checkPosts) {
    if (!cp || !Array.isArray(cp.officerIds)) continue;
    for (const uid of cp.officerIds) {
      if (typeof uid === 'string' && !assignedPostByUser.has(uid)) {
        assignedPostByUser.set(uid, cp.id);
      }
    }
  }

  return structuredClone(SAMPLE_USERS).map((user) => {
    const postId = assignedPostByUser.get(user.id);
    if (postId) {
      return { ...user, checkPostId: postId };
    }
    const { checkPostId: _removed, ...rest } = user;
    return rest;
  });
}

function normalizeSharedData(value: unknown): StoredSharedData | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  if (
    !Array.isArray(candidate.checkPosts) ||
    !Array.isArray(candidate.inspections) ||
    !Array.isArray(candidate.incidents)
  ) {
    return null;
  }
  if (candidate.users !== undefined && !Array.isArray(candidate.users)) {
    return null;
  }

  const checkPosts = candidate.checkPosts as CheckPost[];
  const users =
    candidate.users !== undefined
      ? (candidate.users as User[])
      : reconcileLegacyUsers(checkPosts);

  return {
    users,
    checkPosts,
    inspections: candidate.inspections as Inspection[],
    incidents: candidate.incidents as Incident[],
  };
}

function writeSharedData(data: StoredSharedData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SHARED_STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.error('Failed to persist shared data to localStorage:', err);
  }
}

function readSharedData(): StoredSharedData {
  if (typeof window === 'undefined') return buildSeedData();
  try {
    const raw = window.localStorage.getItem(SHARED_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      const normalized = normalizeSharedData(parsed);
      if (normalized) {
        return normalized;
      }
    }
  } catch (err) {
    console.warn('Corrupt shared data in localStorage; reseeding:', err);
  }
  const seed = buildSeedData();
  writeSharedData(seed);
  return seed;
}

function syncUserCheckPost(
  users: User[],
  checkPosts: CheckPost[],
  userId: string,
  nextCheckPostId: string | undefined
): { users: User[]; checkPosts: CheckPost[] } {
  const validCheckPostId =
    nextCheckPostId && checkPosts.some((cp) => cp.id === nextCheckPostId)
      ? nextCheckPostId
      : undefined;

  const nextCheckPosts = checkPosts.map((cp) => {
    const hasUser = cp.officerIds.includes(userId);
    if (cp.id === validCheckPostId) {
      return hasUser ? cp : { ...cp, officerIds: [...cp.officerIds, userId] };
    }
    if (hasUser) {
      return { ...cp, officerIds: cp.officerIds.filter((uid) => uid !== userId) };
    }
    return cp;
  });

  const nextUsers = users.map((user) => {
    if (user.id !== userId) return user;
    if (validCheckPostId) {
      return user.checkPostId === validCheckPostId
        ? user
        : { ...user, checkPostId: validCheckPostId };
    }
    if ('checkPostId' in user) {
      const { checkPostId: _removed, ...rest } = user;
      return rest;
    }
    return user;
  });

  return { users: nextUsers, checkPosts: nextCheckPosts };
}

function syncCheckPostAssignment(
  users: User[],
  checkPosts: CheckPost[],
  targetPostId: string,
  rawOfficerIds: string[]
): { users: User[]; checkPosts: CheckPost[] } {
  const officerIds = Array.from(new Set(rawOfficerIds));
  const assignedSet = new Set(officerIds);

  const nextCheckPosts = checkPosts.map((cp) => {
    if (cp.id === targetPostId) {
      return cp.officerIds.length === officerIds.length &&
        cp.officerIds.every((uid, i) => uid === officerIds[i])
        ? cp
        : { ...cp, officerIds };
    }
    const filtered = cp.officerIds.filter((uid) => !assignedSet.has(uid));
    return filtered.length === cp.officerIds.length
      ? cp
      : { ...cp, officerIds: filtered };
  });

  const nextUsers = users.map((user) => {
    if (assignedSet.has(user.id)) {
      return user.checkPostId === targetPostId
        ? user
        : { ...user, checkPostId: targetPostId };
    }
    if (user.checkPostId === targetPostId) {
      const { checkPostId: _removed, ...rest } = user;
      return rest;
    }
    return user;
  });

  return { users: nextUsers, checkPosts: nextCheckPosts };
}

function syncCurrentUser(
  currentUser: User | null,
  users: User[]
): User | null {
  if (!currentUser) return null;
  const matched = users.find((u) => u.id === currentUser.id);
  if (!matched) return currentUser;
  if (
    matched.name === currentUser.name &&
    matched.role === currentUser.role &&
    matched.checkPostId === currentUser.checkPostId
  ) {
    return currentUser;
  }
  writeSessionUser(matched);
  return matched;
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

export type UserPatch = Partial<Omit<User, 'id'>>;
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
  updateUser: (id: string, patch: UserPatch) => User | null;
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
const initialShared = readSharedData();
const initialSessionUser = readSessionUser(initialShared.users);

export const useAppStore = create<AppStoreState>((set, get) => {
  const commitSharedData = (next: StoredSharedData) => {
    writeSharedData(next);
    set({
      ...next,
      currentUser: syncCurrentUser(get().currentUser, next.users),
    });
  };

  return {
    currentUser: initialSessionUser,
    users: initialShared.users,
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

    updateUser: (id, patch) => {
      const latest = readSharedData();
      const idx = latest.users.findIndex((u) => u.id === id);
      if (idx === -1) return null;

      const existing = latest.users[idx];
      const baseUpdated: User = {
        ...existing,
        ...patch,
        id: existing.id,
      };

      let nextUsers = [...latest.users];
      nextUsers[idx] = baseUpdated;
      let nextCheckPosts = latest.checkPosts;

      if ('checkPostId' in patch) {
        const synced = syncUserCheckPost(
          nextUsers,
          latest.checkPosts,
          existing.id,
          patch.checkPostId
        );
        nextUsers = synced.users;
        nextCheckPosts = synced.checkPosts;
      }

      const next: StoredSharedData = {
        ...latest,
        users: nextUsers,
        checkPosts: nextCheckPosts,
      };
      commitSharedData(next);
      return nextUsers[idx];
    },

    addInspection: (input) => {
      const latest = readSharedData();
      const record: Inspection = {
        ...input,
        id: input.id ?? createId('ins'),
        refNo: input.refNo ?? generateInspectionRefNo(latest.inspections.length),
        createdAt: input.createdAt ?? new Date().toISOString(),
      };
      const next: StoredSharedData = {
        ...latest,
        inspections: [record, ...latest.inspections],
      };
      commitSharedData(next);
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
      const next: StoredSharedData = {
        ...latest,
        incidents: [record, ...latest.incidents],
      };
      commitSharedData(next);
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
          const assignee = latest.users.find((u) => u.id === patch.assignedTo);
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

      const next: StoredSharedData = {
        ...latest,
        incidents: nextIncidents,
      };
      commitSharedData(next);
      return updated;
    },

    addCheckPost: (input) => {
      const latest = readSharedData();
      const id = input.id ?? createId('cp');
      const officerIds = Array.from(new Set(input.officerIds ?? []));
      const record: CheckPost = {
        ...input,
        id,
        officerIds,
      };
      const synced = syncCheckPostAssignment(
        latest.users,
        [...latest.checkPosts, record],
        id,
        officerIds
      );
      const next: StoredSharedData = {
        ...latest,
        users: synced.users,
        checkPosts: synced.checkPosts,
      };
      commitSharedData(next);
      return synced.checkPosts[synced.checkPosts.length - 1];
    },

    updateCheckPost: (id, patch) => {
      const latest = readSharedData();
      const idx = latest.checkPosts.findIndex((cp) => cp.id === id);
      if (idx === -1) return null;

      const existing = latest.checkPosts[idx];
      const updated: CheckPost = {
        ...existing,
        ...patch,
        id,
        officerIds: patch.officerIds ?? existing.officerIds,
      };

      let nextCheckPosts = [...latest.checkPosts];
      nextCheckPosts[idx] = updated;
      let nextUsers = latest.users;

      if (patch.officerIds !== undefined) {
        const synced = syncCheckPostAssignment(
          latest.users,
          nextCheckPosts,
          id,
          patch.officerIds
        );
        nextUsers = synced.users;
        nextCheckPosts = synced.checkPosts;
      }

      const next: StoredSharedData = {
        ...latest,
        users: nextUsers,
        checkPosts: nextCheckPosts,
      };
      commitSharedData(next);
      return nextCheckPosts[idx];
    },

    resetDemoData: () => {
      const seed = buildSeedData();
      commitSharedData(seed);
    },
  };
});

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
        const normalized = normalizeSharedData(parsed);
        if (normalized) {
          useAppStore.setState((state) => ({
            ...normalized,
            currentUser: syncCurrentUser(state.currentUser, normalized.users),
          }));
          return;
        }
      } catch (err) {
        console.warn('Failed to parse cross-tab storage update:', err);
      }
    }
    const refreshed = readSharedData();
    useAppStore.setState((state) => ({
      ...refreshed,
      currentUser: syncCurrentUser(state.currentUser, refreshed.users),
    }));
  });
}

attachCrossTabSync();
