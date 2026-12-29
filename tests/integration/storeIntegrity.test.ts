import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../src/store';
import { getRosterDates, DEFAULT_SHIFT_DEFINITIONS } from '../../src/lib/rosterEngine';
import { ALL_STAFF_ROLES } from '../../src/types';

function loginAs(role: 'admin' | 'supervisor' | 'officer' | 'station_roster_manager') {
  const user = useAppStore.getState().users.find((u) => u.role === role);
  if (!user) throw new Error(`No demo user found for role ${role}`);
  useAppStore.getState().login(user.id);
  return user;
}

describe('store integrity, RBAC, workflows, and recovery', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    useAppStore.getState().resetDemoData();
    useAppStore.getState().logout();
  });

  it('rejects unauthenticated or non-admin updateUser and addCheckPost', () => {
    const target = useAppStore.getState().users.find((u) => u.role === 'officer')!;
    // Unauthenticated must be blocked!
    expect(useAppStore.getState().updateUser(target.id, { role: 'admin' })).toBeNull();
    expect(() =>
      useAppStore.getState().addCheckPost({
        name: 'Rogue Post',
        policeStation: 'Ayanur PS',
        category: 'highway',
        lat: 14,
        lng: 75.5,
        officerIds: [],
        status: 'active',
      })
    ).toThrow(/Unauthorized/i);

    // Officer cannot promote self to admin!
    loginAs('officer');
    expect(useAppStore.getState().updateUser(target.id, { role: 'admin' })).toBeNull();
    expect(useAppStore.getState().users.find((u) => u.id === target.id)?.role).toBe('officer');

    // Admin can update user & checkpost syncs bidirectionally
    loginAs('admin');
    const updated = useAppStore.getState().updateUser(target.id, { checkPostId: 'cp-2' });
    expect(updated?.checkPostId).toBe('cp-2');
    expect(useAppStore.getState().checkPosts.find((p) => p.id === 'cp-2')?.officerIds).toContain(target.id);
  });

  it('rejects unauthorized updateIncident (officers and unauthenticated callers cannot close incidents)', () => {
    const inc = useAppStore.getState().incidents[0];
    expect(inc).toBeDefined();
    expect(useAppStore.getState().updateIncident(inc.id, { status: 'closed' })).toBeNull();
    loginAs('officer');
    expect(useAppStore.getState().updateIncident(inc.id, { status: 'closed' })).toBeNull();
    loginAs('supervisor');
    const closed = useAppStore.getState().updateIncident(inc.id, { status: 'closed' }, {
      action: 'Status changed to closed',
      note: 'Not confirmed — cleared on supervisory review',
    });
    expect(closed?.status).toBe('closed');
  });

  it('preserves cashAmount=null on Quick Inspection not_checked and logs inspection.submitted audit', () => {
    const officer = loginAs('officer');
    const { inspection } = useAppStore.getState().submitInspection({
      inspection: {
        vehicleNo: 'KA-14-QK-9001',
        vehicleType: 'Car',
        driver: { name: '' },
        passengers: [],
        purpose: '',
        destination: '',
        cashAmount: null,
        cashCheckStatus: 'not_checked',
        inspectionMode: 'quick',
        quickFindings: ['nothing_found'],
        goods: '',
        checkPostId: officer.checkPostId ?? 'cp-1',
        officerId: officer.id,
        result: 'cleared',
        photoIds: [],
        evidenceIds: [],
        remarks: '',
      },
    });
    expect(inspection.cashAmount).toBeNull();
    expect(inspection.cashCheckStatus).toBe('not_checked');
    const audit = useAppStore.getState().auditLogs.find((a) => a.entityId === inspection.id && a.action === 'inspection.submitted');
    expect(audit).toBeDefined();
    expect(audit?.source).toBe('demo_local');
  });

  it('generates collision-free SHV refNos even if inspections array length is smaller than highest sequence', () => {
    const officer = loginAs('officer');
    const existing = useAppStore.getState().inspections;
    // Simulate a record with high sequence SHV-2026-0999
    useAppStore.getState().submitInspection({
      inspection: {
        refNo: `SHV-${new Date().getFullYear()}-0999`,
        vehicleNo: 'KA-14-SEQ-0999',
        vehicleType: 'Car',
        driver: { name: 'Seed' },
        passengers: [],
        purpose: '',
        destination: '',
        cashAmount: 0,
        goods: '',
        checkPostId: officer.checkPostId ?? 'cp-1',
        officerId: officer.id,
        result: 'cleared',
        photoIds: [],
        evidenceIds: [],
        remarks: '',
      },
    });
    const { inspection: nextIns } = useAppStore.getState().submitInspection({
      inspection: {
        vehicleNo: 'KA-14-SEQ-1000',
        vehicleType: 'Car',
        driver: { name: 'Next' },
        passengers: [],
        purpose: '',
        destination: '',
        cashAmount: 0,
        goods: '',
        checkPostId: officer.checkPostId ?? 'cp-1',
        officerId: officer.id,
        result: 'cleared',
        photoIds: [],
        evidenceIds: [],
        remarks: '',
      },
    });
    expect(nextIns.refNo).toBe(`SHV-${new Date().getFullYear()}-1000`);
    expect(existing.some((i) => i.refNo === nextIns.refNo)).toBe(false);
  });

  it('enforces inspection correction workflow preserving original values', () => {
    const officer = loginAs('officer');
    const ownIns = useAppStore.getState().inspections.find((i) => i.checkPostId === officer.checkPostId)!;
    const origGoods = ownIns.goods;

    expect(() =>
      useAppStore.getState().requestInspectionCorrection({
        inspectionId: ownIns.id,
        field: 'goods',
        originalValue: origGoods,
        correctedValue: 'Corrected description',
        reason: '   ',
      })
    ).toThrow(/reason/i);

    const cor = useAppStore.getState().requestInspectionCorrection({
      inspectionId: ownIns.id,
      field: 'goods',
      originalValue: origGoods,
      correctedValue: 'Updated goods note',
      reason: 'Typo observed after weighing',
    });

    // Officer cannot approve own correction
    expect(() =>
      useAppStore.getState().reviewInspectionCorrection({
        correctionId: cor.id,
        decision: 'approved',
        approvalNote: 'Self-approve',
      })
    ).toThrow(/Unauthorized/i);

    loginAs('supervisor');
    const approved = useAppStore.getState().reviewInspectionCorrection({
      correctionId: cor.id,
      decision: 'approved',
      approvalNote: 'Verified against photo',
    });
    expect(approved?.approvalStatus).toBe('approved');
    // Original inspection record MUST remain intact
    expect(useAppStore.getState().inspections.find((i) => i.id === ownIns.id)?.goods).toBe(origGoods);
  });

  it('enforces human authorization for seizure dispositions and blocks unauthenticated seizure creation', () => {
    const inc = useAppStore.getState().incidents[0];
    expect(() =>
      useAppStore.getState().addSeizureItem({
        incidentId: inc.id,
        inspectionId: inc.inspectionId,
        checkPostId: inc.checkPostId,
        itemCategory: 'cash',
        description: 'Unauth item',
        quantity: 1,
        unit: 'bundle',
        disposition: 'reported',
        evidenceIds: [],
      })
    ).toThrow(/Authentication|Unauthorized/i);

    loginAs('officer');
    // Even if caller passes 'seized', store coerces initial entry to reported / referred_for_examination
    const item = useAppStore.getState().addSeizureItem({
      incidentId: inc.id,
      inspectionId: inc.inspectionId,
      checkPostId: inc.checkPostId,
      itemCategory: 'cash',
      description: 'Cash bundle',
      quantity: 1,
      unit: 'bundle',
      reportedAmountOrValue: 75000,
      disposition: 'seized' as 'reported',
      evidenceIds: [],
    });
    expect(item.disposition).toBe('reported');
    expect(item.authorizationStatus).toBe('pending_authorization');

    // Officer cannot record seizure as completed
    expect(() =>
      useAppStore.getState().updateSeizureDisposition({
        seizureId: item.id,
        nextDisposition: 'seized',
        note: 'Trying to self-authorize',
      })
    ).toThrow(/Human authorization/i);

    // Supervisor can authorize seizure & custody history keeps both steps
    loginAs('supervisor');
    const seized = useAppStore.getState().updateSeizureDisposition({
      seizureId: item.id,
      nextDisposition: 'seized',
      note: 'Authorized per Magistrate order ref X',
      referenceNo: 'MZ-2026-01',
      location: 'Strong room',
    });
    expect(seized?.disposition).toBe('seized');
    expect(seized?.authorizationStatus).toBe('authorized');
    expect(seized?.custodyHistory).toHaveLength(2);
  });

  it('enforces station_roster_manager jurisdiction and weekly roster rotation immutability', () => {
    const srm = loginAs('station_roster_manager');
    const allowedStation = srm.stationScope?.[0];
    const allowedPost = useAppStore.getState().checkPosts.find((p) => p.policeStation === allowedStation)!;
    const forbiddenPost = useAppStore.getState().checkPosts.find((p) => !srm.stationScope?.includes(p.policeStation))!;

    expect(() =>
      useAppStore.getState().createWeeklyRoster({
        checkPostId: forbiddenPost.id,
        weekStartDate: '2027-02-01',
      })
    ).toThrow(/outside your authorized scope/i);

    const roster = useAppStore.getState().createWeeklyRoster({
      checkPostId: allowedPost.id,
      weekStartDate: '2027-02-01',
    });
    expect(roster.status).toBe('draft');

    // Assign one person to a slot, then test overlap rejection
    const person = useAppStore.getState().personnelRecords.find((p) => p.active && p.availability === 'available')!;
    const a1 = useAppStore.getState().assignRosterShift({
      rosterId: roster.id,
      date: getRosterDates('2027-02-01')[0],
      shiftId: DEFAULT_SHIFT_DEFINITIONS[0].id,
      roleCode: ALL_STAFF_ROLES[0],
      personnelId: person.id,
    });
    expect(a1.id).toBeTruthy();

    expect(() =>
      useAppStore.getState().assignRosterShift({
        rosterId: roster.id,
        date: getRosterDates('2027-02-01')[0],
        shiftId: DEFAULT_SHIFT_DEFINITIONS[0].id,
        roleCode: ALL_STAFF_ROLES[1],
        personnelId: person.id,
      })
    ).toThrow(/overlapping/i);

    // Prepare next rotation keeps original roster intact
    const nextRot = useAppStore.getState().prepareNextRotationRoster(roster.id);
    expect(nextRot.weekStartDate).toBe('2027-02-08');
    expect(useAppStore.getState().weeklyRosters.some((r) => r.id === roster.id)).toBe(true);
  });

  it('survives Kannada UTF-8 round-trip through localStorage persistence', () => {
    const officer = loginAs('officer');
    const remarkKn = 'ಶಿವಮೊಗ್ಗ ಚೆಕ್ ಪೋಸ್ಟ್ — ತ್ವರಿತ ತಪಾಸಣೆ';
    const { inspection } = useAppStore.getState().submitInspection({
      inspection: {
        vehicleNo: 'KA-14-KN-0001',
        vehicleType: 'Car',
        driver: { name: 'ರಮೇಶ್' },
        passengers: [],
        purpose: 'ವ್ಯಾಪಾರ',
        destination: 'ಸಾಗರ',
        cashAmount: 5000,
        cashCheckStatus: 'cash_found',
        goods: 'ಕೃಷಿ ಸಾಮಗ್ರಿ',
        checkPostId: officer.checkPostId ?? 'cp-1',
        officerId: officer.id,
        result: 'cleared',
        photoIds: [],
        evidenceIds: [],
        remarks: remarkKn,
      },
    });
    const raw = window.localStorage.getItem('ecpms_shared_data_v1') ?? '';
    expect(raw).toContain(remarkKn);
    expect(inspection.driver.name).toBe('ರಮೇಶ್');
  });

  it('handles QuotaExceededError during persistence without crashing UI state, and surfaces lastSyncError', () => {
    loginAs('officer');
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      const err = new DOMException('Quota exceeded', 'QuotaExceededError');
      throw err;
    });
    try {
      expect(() =>
        useAppStore.getState().sendCoordMessage({
          type: 'operational_update',
          priority: 'normal',
          subject: 'Quota test',
          body: 'Testing quota failure handling',
          requiresAcknowledgement: false,
        })
      ).not.toThrow();
      expect(useAppStore.getState().lastSyncError).toMatch(/storage|quota/i);
    } finally {
      setItemSpy.mockRestore();
    }
  });
});
