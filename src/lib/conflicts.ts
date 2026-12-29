/** BACKEND mode: versions held by open edit forms, and writes the server refused as out of date. */
import { useEffect } from 'react';
import { create } from 'zustand';
import { useAppStore } from '../store';

const pins = new Map<string, number>();
export const pinnedVersion = (target: string) => pins.get(target);
export const releasePin = (target: string) => pins.delete(target);

/** Call from an edit form with the record it copied its fields from (`table/id`), or null when closed. */
export function useEditVersion(target: string | null | undefined): void {
  useEffect(() => {
    if (!target) return;
    pins.set(target, useAppStore.getState().recordVersions?.[target] ?? 0);
    return () => void pins.delete(target);
  }, [target]);
}

export interface Conflict {
  command: string;
  args: unknown[];
  current: Record<string, unknown> | null;
  currentVersion: number;
}

export const useConflictStore = create<{ conflict: Conflict | null; raise: (c: Conflict) => void; clear: () => void }>(
  (set) => ({
    conflict: null,
    raise: (conflict) => set({ conflict }),
    clear: () => set({ conflict: null }),
  })
);
