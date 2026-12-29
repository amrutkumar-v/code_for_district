import { beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../../src/store';

function loginAs(role: 'admin' | 'supervisor' | 'officer' | 'station_roster_manager') {
  const user = useAppStore.getState().users.find((u) => u.role === role)!;
  useAppStore.getState().login(user.id);
  return user;
}

describe('Phase 21 integration workflows — post-submission amendments & strict roster publication gate', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    useAppStore.getState().resetDemoData();
    useAppStore.getState().logout();
  });

  it('appends audited post-submission inspection amendment without mutating original record', () => {
    const officer = loginAs('officer');
    const target = useAppStore.getState().inspections.find((i) => i.checkPostId === officer.checkPostId)!;
    const origRemarks = target.remarks;

    // Unauthenticated blocked
    useAppStore.getState().logout();
    expect(() =>
      useAppStore.getState().addInspectionAmendment({
        inspectionId: target.id,
        note: 'Unauth note',
      })
    ).toThrow(/Authentication/i);

    // Empty amendment blocked
    loginAs('officer');
    expect(() =>
      useAppStore.getState().addInspectionAmendment({
        inspectionId: target.id,
        note: '   ',
      })
    ).toThrow(/supplementary/i);

    // Valid officer amendment succeeds & preserves original record
    const entry = useAppStore.getState().addInspectionAmendment({
      inspectionId: target.id,
      note: 'Added follow-up invoice reference #INV-2026-99.',
      evidenceIds: ['media-doc-followup1'],
    });
    expect(entry.action).toBe('inspection.amended');
    expect(entry.newValue).toContain('media-doc-followup1');
    expect(useAppStore.getState().inspections.find((i) => i.id === target.id)?.remarks).toBe(origRemarks);
  });

  it('blocks officer amendment outside assigned checkpost scope', () => {
    const officer = loginAs('officer');
    const otherPostIns = useAppStore.getState().inspections.find((i) => i.checkPostId !== officer.checkPostId);
    if (otherPostIns) {
      expect(() =>
        useAppStore.getState().addInspectionAmendment({
          inspectionId: otherPostIns.id,
          note: 'Cross-post amendment attempt',
        })
      ).toThrow(/Unauthorized/i);
    }
  });

  it('blocks incomplete weekly roster publication by default under Phase 21 policy gate', () => {
    const admin = loginAs('admin');
    expect(admin.role).toBe('admin');
    const post = useAppStore.getState().checkPosts[0];
    const draft = useAppStore.getState().createWeeklyRoster({
      checkPostId: post.id,
      weekStartDate: '2027-04-05',
      notes: 'Incomplete test roster',
    });
    expect(() =>
      useAppStore.getState().publishWeeklyRoster({
        rosterId: draft.id,
        exceptionReason: 'Trying exception while VITE_ALLOW_ROSTER_EXCEPTIONS is false',
      })
    ).toThrow(/blocked by policy/i);
    expect(useAppStore.getState().weeklyRosters.find((r) => r.id === draft.id)?.status).toBe('draft');
  });
});
