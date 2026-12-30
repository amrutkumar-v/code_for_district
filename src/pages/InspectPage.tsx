import { QueuedOfflineError } from '../lib/offline';
import { VoiceInput, appendSpoken } from '../components/voice/VoiceInput';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileText,
  HardDrive,
  History,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Timer,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import {
  JourneyLookupPanel,
  type InspectJourneyMode,
  type TravelTimePreview,
} from '../components/journey/JourneyLookupPanel';
import { OfficerMyDeploymentCard } from '../components/checkposts/OfficerMyDeploymentCard';
import { CoordinationPanel } from '../components/coordination/CoordinationPanel';
import { PlateOcrPanel } from '../components/field/PlateOcrPanel';
import { QuickInspectionView } from '../components/field/QuickInspectionView';
import {
  RelevantDocumentsPanel,
  type DocumentAttachmentPreview,
  type DocumentDraftRow,
} from '../components/field/RelevantDocumentsPanel';
import { ENV_CONFIG, isBackendMode } from '../config/env';
import { useI18n } from '../i18n';
import {
  detectDuplicateInspections,
  type DuplicateDetectionResult,
} from '../lib/duplicateDetection';
import { isMeaningfulDocumentCheck } from '../lib/documentUtils';
import {
  findDuplicateEvidenceInScope,
  formatShortHash,
} from '../lib/evidenceIntegrity';
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  PageHeader,
  Select,
  type BadgeVariant, PlateNumber } from '../components/ui';
import {
  JOURNEY_STATUS_META,
  evaluateArrivalOutcome,
  formatDurationMinutes,
  getVehicleJourneyIntelligence,
} from '../lib/journeyEngine';
import {
  findLocalRouteEstimate,
  resolveRouteEstimate,
} from '../lib/routingService';
import {
  ROUTE_SOURCE_META,
  calculateExpectedArrivalIso,
  classifyArrivalTiming,
  computeEarlyToleranceMinutes,
  computeLateToleranceMinutes,
  formatDeviationText,
  isEstimateStale,
} from '../lib/travelTimeEngine';
import {
  deleteMediaFile,
  deleteMediaFiles,
  formatFileSize,
  getMediaFile,
  saveMediaFile,
  validateDocumentFile,
  validateInspectionVideo,
  validateVehiclePhoto,
} from '../lib/mediaDb';
import {
  getVehicleHistory,
  normalizeVehicleNo,
  useAppStore,
  type JourneyActionOutcome,
  type SubmitJourneyAction,
} from '../store';
import {
  INCIDENT_CATEGORIES,
  VEHICLE_TYPES,
  inspectionOutcome,
  violationIssues,
  type CheckpostRouteEstimate,
  type CashCheckStatus,
  type ConsistencyObservation,
  type DocumentCheck,
  type DocumentStatus,
  type DocumentType,
  type DuplicateReviewAcknowledgement,
  type EvidenceMetadataRecord,
  type Incident,
  type IncidentCategory,
  type Inspection,
  type InspectionMode,
  type OcrReviewRecord,
  type Person,
  type QuickFindingCode,
  type TravelTimeExplanationCategory,
  type VehicleType,
} from '../types';

const FULL_PLATE_RE =
  /^(?:[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/;

const PHONE_RE = /^\+?\d{10,13}$/;

const DRAFT_STORAGE_PREFIX = 'ecpms_inspect_draft_v1:';

const ISSUE_LABEL_MAP = new Map<IncidentCategory, string>(
  INCIDENT_CATEGORIES.map((i) => [i.value, i.label])
);

const ID_TYPE_OPTIONS = [
  { value: 'Simulated ID', label: 'Simulated ID' },
  { value: 'Driving Licence', label: 'Driving Licence' },
  { value: 'Voter ID', label: 'Voter ID' },
  { value: 'Aadhaar (Last 4)', label: 'Aadhaar (Last 4)' },
  { value: 'PAN', label: 'PAN' },
  { value: 'Other', label: 'Other' },
];

interface MediaPreviewItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
  durationSec?: number;
  sha256?: string;
  duplicateOfMediaId?: string;
  duplicateOfRef?: string;
}

interface PreviewModalState {
  title: string;
  url: string;
  mimeType: string;
  size: number;
}

type FinalDecision = 'clear' | 'problem' | null;

interface PersistedDraft {
  savedAt: string;
  checkPostId: string;
  vehicleNo: string;
  allowNonStandardPlate: boolean;
  vehicleType: VehicleType;
  make: string;
  purpose: string;
  destination: string;
  driverName: string;
  driverPhone: string;
  driverIdType: string;
  driverIdNumber: string;
  passengers: Person[];
  cashAmount: string;
  cashPurpose: string;
  goods: string;
  remarks: string;
  transportDocObservation?: string;
  documents?: {
    localId: string;
    type: DocumentType;
    number: string;
    expiryDate: string;
    status: DocumentStatus;
    remarks: string;
    notRequiredReason?: string;
    attachmentIds: string[];
  }[];
  photoIds: string[];
  videoId: string | null;
  evidenceIds?: string[];
  decision: FinalDecision;
  selectedIssues: IncidentCategory[];
  issueDescription: string;
  // Phase 19 — Quick Inspection draft fields (additive, backward-compatible)
  inspectionMode?: InspectionMode;
  cashCheckStatus?: CashCheckStatus;
  cashNote?: string;
  quickFindings?: QuickFindingCode[];
  quickFindingsNote?: string;
  // Optional additive journey draft fields (backward-compatible with older drafts)
  journey?: {
    recordJourney: boolean;
    journeyOrigin: string;
    expectedNextCheckpostId: string;
    expectedArrivalAt: string;
    estimatedDurationMinutes: string;
    routeNotes: string;
    journeyOfficerRemarks: string;
    routeUpdateReason: string;
    journeyClosureReason: string;
  };
}

import { formatDateTime } from '../components/command/commandUtils';

function resultBadgeMeta(result: Inspection['result']): {
  label: string;
  variant: BadgeVariant;
} {
  if (result === 'suspected') {
    return { label: 'Suspected violation', variant: 'suspected' };
  }
  return { label: 'Cleared', variant: 'cleared' };
}

function draftStorageKey(userId: string | undefined): string {
  return `${DRAFT_STORAGE_PREFIX}${userId ?? 'anon'}`;
}

function readDraft(key: string): PersistedDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDraft>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.vehicleNo !== 'string') {
      return null;
    }
    return parsed as PersistedDraft;
  } catch {
    return null;
  }
}

function writeDraft(key: string, draft: PersistedDraft): boolean {
  // BACKEND mode keeps no operational data on the device until an offline policy is approved.
  if (isBackendMode()) return false;
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function removeDraft(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage cleanup errors.
  }
}

export function InspectPage() {
  const { t } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const evidenceRecords = useAppStore((s) => s.evidenceRecords);
  const registerEvidenceMetadata = useAppStore((s) => s.registerEvidenceMetadata);
  const journeys = useAppStore((s) => s.journeys);
  const journeyEvents = useAppStore((s) => s.journeyEvents);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const journeyLegs = useAppStore((s) => s.journeyLegs);
  const routeEstimates = useAppStore((s) => s.routeEstimates);
  const journeyGraceMinutes = useAppStore((s) => s.journeyGraceMinutes);
  const duplicateWindowMinutes = useAppStore((s) => s.duplicateWindowMinutes);
  const upsertRouteEstimate = useAppStore((s) => s.upsertRouteEstimate);
  const submitInspection = useAppStore((s) => s.submitInspection);

  const storageKey = draftStorageKey(currentUser?.id);

  const canChooseCheckPost =
    currentUser?.role === 'admin' || !currentUser?.checkPostId;

  const defaultCheckPostId = useMemo(() => {
    if (
      currentUser?.checkPostId &&
      checkPosts.some((cp) => cp.id === currentUser.checkPostId)
    ) {
      return currentUser.checkPostId;
    }
    return checkPosts.find((cp) => cp.status === 'active')?.id ?? checkPosts[0]?.id ?? '';
  }, [currentUser?.checkPostId, checkPosts]);

  // Form state
  const [checkPostId, setCheckPostId] = useState<string>(defaultCheckPostId);
  const [vehicleNo, setVehicleNo] = useState<string>('');
  const [allowNonStandardPlate, setAllowNonStandardPlate] = useState<boolean>(false);
  const [vehicleType, setVehicleType] = useState<VehicleType>('Car');
  const [make, setMake] = useState<string>('');
  const [purpose, setPurpose] = useState<string>('');
  const [destination, setDestination] = useState<string>('');

  const [driverName, setDriverName] = useState<string>('');
  const [driverPhone, setDriverPhone] = useState<string>('');
  const [driverIdType, setDriverIdType] = useState<string>('Simulated ID');
  const [driverIdNumber, setDriverIdNumber] = useState<string>('');
  const [passengers, setPassengers] = useState<Person[]>([]);
  const [docRows, setDocRows] = useState<DocumentDraftRow[]>([]);
  const [docUploading, setDocUploading] = useState<boolean>(false);

  const [cashAmount, setCashAmount] = useState<string>('0');
  const [cashPurpose, setCashPurpose] = useState<string>('');
  const [cashNote, setCashNote] = useState<string>('');
  const [goods, setGoods] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [transportDocObservation, setTransportDocObservation] = useState<string>('');

  // Phase 19 — Rapid Inspection Mode & Progressive Entry state (shared form state!)
  const [inspectionMode, setInspectionMode] = useState<InspectionMode>('quick');
  const [cashCheckStatus, setCashCheckStatus] = useState<CashCheckStatus>('not_checked');
  const [quickFindings, setQuickFindings] = useState<QuickFindingCode[]>([]);
  const [quickFindingsNote, setQuickFindingsNote] = useState<string>('');
  const [quickConfirmed, setQuickConfirmed] = useState<boolean>(false);

  const [vehiclePhotos, setVehiclePhotos] = useState<MediaPreviewItem[]>([]);
  const [photoError, setPhotoError] = useState<string>('');
  const [photoUploading, setPhotoUploading] = useState<boolean>(false);

  const [videoItem, setVideoItem] = useState<MediaPreviewItem | null>(null);
  const [videoError, setVideoError] = useState<string>('');
  const [videoUploading, setVideoUploading] = useState<boolean>(false);

  const [pdfFiles, setPdfFiles] = useState<MediaPreviewItem[]>([]);
  const [pdfError, setPdfError] = useState<string>('');
  const [pdfUploading, setPdfUploading] = useState<boolean>(false);

  const [decision, setDecision] = useState<FinalDecision>(null);
  const [selectedIssues, setSelectedIssues] = useState<IncidentCategory[]>([]);
  const [issueDescription, setIssueDescription] = useState<string>('');

  // Journey Details & Discrepancy state
  const [recordJourney, setRecordJourney] = useState<boolean>(true);
  const [journeyMode, setJourneyMode] = useState<InspectJourneyMode>('new');
  const [journeyOrigin, setJourneyOrigin] = useState<string>('');
  const [expectedNextCheckpostId, setExpectedNextCheckpostId] = useState<string>('');
  const [expectedArrivalAt, setExpectedArrivalAt] = useState<string>('');
  const [estimatedDurationMinutes, setEstimatedDurationMinutes] = useState<string>('');
  const [routeNotes, setRouteNotes] = useState<string>('');
  const [journeyOfficerRemarks, setJourneyOfficerRemarks] = useState<string>('');
  const [routeUpdateReason, setRouteUpdateReason] = useState<string>('');
  const [journeyClosureReason, setJourneyClosureReason] = useState<string>('');
  const [discrepancyAcknowledged, setDiscrepancyAcknowledged] = useState<boolean>(false);
  const [driverExplanation, setDriverExplanation] = useState<string>('');
  const [flagForSupervisoryReview, setFlagForSupervisoryReview] = useState<boolean>(false);

  // TTAD (Phase 3) state: route estimate lookup, duration override & mandatory officer enquiry
  const [resolvedRouteEstimate, setResolvedRouteEstimate] =
    useState<CheckpostRouteEstimate | null>(null);
  const [routeLookupStatus, setRouteLookupStatus] = useState<string>('');
  const [routeLookupLoading, setRouteLookupLoading] = useState<boolean>(false);
  const [durationOverrideReason, setDurationOverrideReason] = useState<string>('');
  const [anomalyAcknowledged, setAnomalyAcknowledged] = useState<boolean>(false);
  const [anomalyExplanationCategory, setAnomalyExplanationCategory] = useState<
    TravelTimeExplanationCategory | ''
  >('');
  const [anomalyExplanationNotes, setAnomalyExplanationNotes] = useState<string>('');
  const [anomalyReferForReview, setAnomalyReferForReview] = useState<boolean>(false);

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [previewModal, setPreviewModal] = useState<PreviewModalState | null>(null);
  const [discardModalOpen, setDiscardModalOpen] = useState<boolean>(false);
  const [duplicateResult, setDuplicateResult] = useState<DuplicateDetectionResult | null>(null);
  const [duplicateAckChecked, setDuplicateAckChecked] = useState<boolean>(false);
  const [duplicateAckRemark, setDuplicateAckRemark] = useState<string>('');
  const [ocrReviews, setOcrReviews] = useState<OcrReviewRecord[]>([]);
  const [consistencyObservations, setConsistencyObservations] = useState<ConsistencyObservation[]>([]);
  const [copiedRef, setCopiedRef] = useState<boolean>(false);

  // Draft status state
  const [draftHydrated, setDraftHydrated] = useState<boolean>(false);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [draftRestoredNotice, setDraftRestoredNotice] = useState<string>('');
  const [draftWarning, setDraftWarning] = useState<string>('');

  const [savedResult, setSavedResult] = useState<{
    inspection: Inspection;
    incident: Incident | null;
    journeyOutcome?: JourneyActionOutcome;
    pdfCount: number;
    photoCount: number;
    hasVideo: boolean;
  } | null>(null);

  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const submittingRef = useRef<boolean>(false);

  const createTrackedObjectUrl = useCallback((blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeTrackedObjectUrl = useCallback((url: string): void => {
    if (objectUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url);
      objectUrlsRef.current.delete(url);
    }
  }, []);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!checkPostId && defaultCheckPostId) {
      setCheckPostId(defaultCheckPostId);
    }
  }, [checkPostId, defaultCheckPostId]);

  // Recover device-local draft and re-hydrate IndexedDB media references on mount
  useEffect(() => {
    let active = true;
    const saved = readDraft(storageKey);

    if (!saved) {
      setDraftHydrated(true);
      return;
    }

    const hydrateMedia = async (ids: string[]): Promise<{
      items: MediaPreviewItem[];
      missingCount: number;
    }> => {
      const items: MediaPreviewItem[] = [];
      let missingCount = 0;

      for (const id of ids) {
        try {
          const rec = await getMediaFile(id);
          if (!rec) {
            missingCount += 1;
            continue;
          }
          items.push({
            id: rec.id,
            name: rec.name,
            mimeType: rec.mimeType,
            size: rec.size,
            url: createTrackedObjectUrl(rec.blob),
            durationSec: rec.durationSec,
          });
        } catch {
          missingCount += 1;
        }
      }
      return { items, missingCount };
    };

    void (async () => {
      let totalMissing = 0;

      const photoMedia = await hydrateMedia(saved.photoIds ?? []);
      totalMissing += photoMedia.missingCount;

      let restoredVideo: MediaPreviewItem | null = null;
      if (saved.videoId) {
        const vidMedia = await hydrateMedia([saved.videoId]);
        totalMissing += vidMedia.missingCount;
        restoredVideo = vidMedia.items[0] ?? null;
      }

      const pdfMedia = await hydrateMedia(saved.evidenceIds ?? []);
      totalMissing += pdfMedia.missingCount;

      const restoredDocRows: DocumentDraftRow[] = [];
      for (const savedDoc of saved.documents ?? []) {
        const docMedia = await hydrateMedia(savedDoc.attachmentIds ?? []);
        totalMissing += docMedia.missingCount;
        restoredDocRows.push({
          localId: savedDoc.localId,
          type: savedDoc.type,
          number: savedDoc.number ?? '',
          expiryDate: savedDoc.expiryDate ?? '',
          status: savedDoc.status ?? 'not_checked',
          remarks: savedDoc.remarks ?? '',
          notRequiredReason: savedDoc.notRequiredReason ?? '',
          attachments: docMedia.items,
        });
      }

      if (!active) return;

      if (saved.checkPostId && checkPosts.some((cp) => cp.id === saved.checkPostId)) {
        setCheckPostId(saved.checkPostId);
      }
      setVehicleNo(saved.vehicleNo ?? '');
      setAllowNonStandardPlate(Boolean(saved.allowNonStandardPlate));
      setVehicleType(saved.vehicleType ?? 'Car');
      setMake(saved.make ?? '');
      setPurpose(saved.purpose ?? '');
      setDestination(saved.destination ?? '');
      setDriverName(saved.driverName ?? '');
      setDriverPhone(saved.driverPhone ?? '');
      setDriverIdType(saved.driverIdType ?? 'Simulated ID');
      setDriverIdNumber(saved.driverIdNumber ?? '');
      setPassengers(Array.isArray(saved.passengers) ? saved.passengers : []);
      setDocRows(restoredDocRows);
      setCashAmount(saved.cashAmount ?? '0');
      setCashPurpose(saved.cashPurpose ?? '');
      setCashNote(saved.cashNote ?? '');
      setGoods(saved.goods ?? '');
      setRemarks(saved.remarks ?? '');
      setTransportDocObservation(saved.transportDocObservation ?? '');
      if (saved.inspectionMode) setInspectionMode(saved.inspectionMode);
      if (saved.cashCheckStatus) setCashCheckStatus(saved.cashCheckStatus);
      if (Array.isArray(saved.quickFindings)) setQuickFindings(saved.quickFindings);
      if (typeof saved.quickFindingsNote === 'string') setQuickFindingsNote(saved.quickFindingsNote);
      setVehiclePhotos(photoMedia.items);
      setVideoItem(restoredVideo);
      setPdfFiles(pdfMedia.items);
      setDecision(saved.decision ?? null);
      setSelectedIssues(violationIssues(Array.isArray(saved.selectedIssues) ? saved.selectedIssues : []));
      setIssueDescription(saved.issueDescription ?? '');
      if (saved.journey) {
        setRecordJourney(saved.journey.recordJourney ?? true);
        setJourneyOrigin(saved.journey.journeyOrigin ?? '');
        setExpectedNextCheckpostId(saved.journey.expectedNextCheckpostId ?? '');
        setExpectedArrivalAt(saved.journey.expectedArrivalAt ?? '');
        setEstimatedDurationMinutes(saved.journey.estimatedDurationMinutes ?? '');
        setRouteNotes(saved.journey.routeNotes ?? '');
        setJourneyOfficerRemarks(saved.journey.journeyOfficerRemarks ?? '');
        setRouteUpdateReason(saved.journey.routeUpdateReason ?? '');
        setJourneyClosureReason(saved.journey.journeyClosureReason ?? '');
      }
      setDraftSavedAt(saved.savedAt ?? new Date().toISOString());
      setDraftRestoredNotice(
        `Recovered device-local draft saved ${formatDateTime(saved.savedAt)}.`
      );
      if (totalMissing > 0) {
        setDraftWarning(
          `${totalMissing} draft file reference(s) were missing from this browser's IndexedDB and were omitted safely.`
        );
      }
      setDraftHydrated(true);
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const hasUnsavedContent = useMemo(() => {
    return (
      vehicleNo.trim() !== '' ||
      make.trim() !== '' ||
      purpose.trim() !== '' ||
      destination.trim() !== '' ||
      driverName.trim() !== '' ||
      driverPhone.trim() !== '' ||
      driverIdNumber.trim() !== '' ||
      passengers.length > 0 ||
      docRows.length > 0 ||
      pdfFiles.length > 0 ||
      (cashAmount.trim() !== '' && cashAmount.trim() !== '0') ||
      cashCheckStatus !== 'not_checked' ||
      quickFindings.length > 0 ||
      quickFindingsNote.trim() !== '' ||
      cashPurpose.trim() !== '' ||
      goods.trim() !== '' ||
      remarks.trim() !== '' ||
      vehiclePhotos.length > 0 ||
      Boolean(videoItem) ||
      decision !== null ||
      selectedIssues.length > 0 ||
      issueDescription.trim() !== '' ||
      journeyOrigin.trim() !== '' ||
      expectedNextCheckpostId !== '' ||
      expectedArrivalAt !== '' ||
      estimatedDurationMinutes.trim() !== '' ||
      routeNotes.trim() !== '' ||
      journeyOfficerRemarks.trim() !== ''
    );
  }, [
    vehicleNo,
    make,
    purpose,
    destination,
    driverName,
    driverPhone,
    driverIdNumber,
    passengers,
    docRows,
    pdfFiles,
    cashAmount,
    cashPurpose,
    cashNote,
    goods,
    remarks,
    inspectionMode,
    cashCheckStatus,
    quickFindings,
    quickFindingsNote,
    vehiclePhotos,
    videoItem,
    decision,
    selectedIssues,
    issueDescription,
    journeyOrigin,
    expectedNextCheckpostId,
    expectedArrivalAt,
    estimatedDurationMinutes,
    routeNotes,
    journeyOfficerRemarks,
  ]);

  // Debounced auto-save draft to device-local localStorage
  useEffect(() => {
    if (!draftHydrated || savedResult) return;

    if (!hasUnsavedContent) {
      removeDraft(storageKey);
      setDraftSavedAt(null);
      return;
    }

    const timer = window.setTimeout(() => {
      const savedAt = new Date().toISOString();
      const draft: PersistedDraft = {
        savedAt,
        checkPostId,
        vehicleNo,
        allowNonStandardPlate,
        vehicleType,
        make,
        purpose,
        destination,
        driverName,
        driverPhone,
        driverIdType,
        driverIdNumber,
        passengers,
        cashAmount,
        cashPurpose,
        cashNote,
        goods,
        remarks,
        transportDocObservation,
        inspectionMode,
        cashCheckStatus,
        quickFindings,
        quickFindingsNote,
        documents: docRows.map((r) => ({
          localId: r.localId,
          type: r.type,
          number: r.number,
          expiryDate: r.expiryDate,
          status: r.status,
          remarks: r.remarks,
          notRequiredReason: r.notRequiredReason,
          attachmentIds: r.attachments.map((a) => a.id),
        })),
        photoIds: vehiclePhotos.map((p) => p.id),
        videoId: videoItem?.id ?? null,
        evidenceIds: pdfFiles.map((f) => f.id),
        decision,
        selectedIssues,
        issueDescription,
        journey: {
          recordJourney,
          journeyOrigin,
          expectedNextCheckpostId,
          expectedArrivalAt,
          estimatedDurationMinutes,
          routeNotes,
          journeyOfficerRemarks,
          routeUpdateReason,
          journeyClosureReason,
        },
      };
      if (writeDraft(storageKey, draft)) {
        setDraftSavedAt(savedAt);
      }
    }, 300);

    return () => window.clearTimeout(timer);
  }, [
    draftHydrated,
    savedResult,
    hasUnsavedContent,
    storageKey,
    checkPostId,
    vehicleNo,
    allowNonStandardPlate,
    vehicleType,
    make,
    purpose,
    destination,
    driverName,
    driverPhone,
    driverIdType,
    driverIdNumber,
    passengers,
    docRows,
    pdfFiles,
    cashAmount,
    cashPurpose,
    cashNote,
    goods,
    remarks,
    inspectionMode,
    cashCheckStatus,
    quickFindings,
    quickFindingsNote,
    vehiclePhotos,
    videoItem,
    decision,
    selectedIssues,
    issueDescription,
    recordJourney,
    journeyOrigin,
    expectedNextCheckpostId,
    expectedArrivalAt,
    estimatedDurationMinutes,
    routeNotes,
    journeyOfficerRemarks,
    routeUpdateReason,
    journeyClosureReason,
  ]);

  // Live vehicle history lookup (ignores spaces, hyphens, letter case)
  const normalizedVehicleNo = useMemo(
    () => normalizeVehicleNo(vehicleNo),
    [vehicleNo]
  );

  const vehicleHistory = useMemo(
    () => getVehicleHistory(inspections, incidents, checkPosts, vehicleNo),
    [inspections, incidents, checkPosts, vehicleNo]
  );

  const showVehicleHistory = useMemo(() => {
    if (!normalizedVehicleNo) return false;
    return (
      FULL_PLATE_RE.test(normalizedVehicleNo) ||
      (normalizedVehicleNo.length >= 6 && vehicleHistory.totalInspections > 0)
    );
  }, [normalizedVehicleNo, vehicleHistory.totalInspections]);

  const activeUploadInProgress =
    photoUploading ||
    videoUploading ||
    pdfUploading ||
    docUploading;

  const assignedCheckPost = checkPosts.find((cp) => cp.id === checkPostId);

  // Handlers: Passengers
  const handleAddPassenger = () => {
    setPassengers((prev) => [...prev, { name: '', phone: '' }]);
  };

  const handleUpdatePassenger = (
    index: number,
    field: keyof Person,
    value: string
  ) => {
    setPassengers((prev) =>
      prev.map((p, i) => (i === index ? { ...p, [field]: value } : p))
    );
  };

  const handleRemovePassenger = (index: number) => {
    setPassengers((prev) => prev.filter((_, i) => i !== index));
  };

  // Duplicate check helper (permitted scope: officers see only their assigned check post)
  const checkDuplicateAttachment = (sha256: string | undefined, excludeId: string) => {
    if (!sha256) return null;
    const scopeCheckPostId =
      currentUser?.role === 'officer' ? currentUser.checkPostId : undefined;
    return findDuplicateEvidenceInScope({
      sha256,
      excludeMediaId: excludeId,
      evidenceRecords,
      inspections,
      incidents,
      scopeCheckPostId,
    });
  };

  // Handlers: PDF evidence
  const handlePdfFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    setPdfError('');
    setPdfUploading(true);

    const errors: string[] = [];
    const saved: MediaPreviewItem[] = [];

    for (const file of files) {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const validationError = isPdf
        ? validateDocumentFile(file)
        : `"${file.name}" is not a PDF. Add photos under Vehicle photos.`;
      if (validationError) {
        errors.push(validationError);
        continue;
      }
      try {
        const record = await saveMediaFile(file, 'document');
        const dup = checkDuplicateAttachment(record.sha256, record.id);
        saved.push({
          id: record.id,
          name: record.name,
          mimeType: record.mimeType,
          size: record.size,
          url: createTrackedObjectUrl(record.blob),
          sha256: record.sha256,
          duplicateOfMediaId: dup?.existing.mediaId,
          duplicateOfRef: dup?.matchRef,
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to save "${file.name}".`);
      }
    }

    if (saved.length > 0) {
      setPdfFiles((prev) => [...prev, ...saved]);
    }
    if (errors.length > 0) {
      setPdfError(errors.join(' '));
    }
    setPdfUploading(false);
  };

  const handleRemovePdf = async (item: MediaPreviewItem) => {
    setPdfError('');
    try {
      await deleteMediaFile(item.id);
      revokeTrackedObjectUrl(item.url);
      setPdfFiles((prev) => prev.filter((f) => f.id !== item.id));
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : `Could not remove "${item.name}" from storage.`
      );
    }
  };

  // Handlers: Vehicle photos
  const handleVehiclePhotoFiles = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    setPhotoError('');
    setPhotoUploading(true);

    const errors: string[] = [];
    const saved: MediaPreviewItem[] = [];

    for (const file of files) {
      const validationError = validateVehiclePhoto(file);
      if (validationError) {
        errors.push(validationError);
        continue;
      }
      try {
        const record = await saveMediaFile(file, 'vehicle_photo');
        const dup = checkDuplicateAttachment(record.sha256, record.id);
        saved.push({
          id: record.id,
          name: record.name,
          mimeType: record.mimeType,
          size: record.size,
          url: createTrackedObjectUrl(record.blob),
          sha256: record.sha256,
          duplicateOfMediaId: dup?.existing.mediaId,
          duplicateOfRef: dup?.matchRef,
        });
      } catch (err) {
        errors.push(
          err instanceof Error
            ? err.message
            : `Failed to save "${file.name}".`
        );
      }
    }

    if (saved.length > 0) {
      setVehiclePhotos((prev) => [...prev, ...saved]);
    }
    if (errors.length > 0) {
      setPhotoError(errors.join(' '));
    }
    setPhotoUploading(false);
  };

  const handleRemoveVehiclePhoto = async (item: MediaPreviewItem) => {
    setPhotoError('');
    try {
      await deleteMediaFile(item.id);
      revokeTrackedObjectUrl(item.url);
      setVehiclePhotos((prev) => prev.filter((p) => p.id !== item.id));
    } catch (err) {
      setPhotoError(
        err instanceof Error
          ? err.message
          : `Could not remove "${item.name}" from storage.`
      );
    }
  };

  // Handlers: Inspection video (max 1 video, 15s, 20 MB)
  const handleVideoFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setVideoError('');
    setVideoUploading(true);

    const validation = await validateInspectionVideo(file);
    if (validation.error) {
      setVideoError(validation.error);
      setVideoUploading(false);
      return;
    }

    try {
      const record = await saveMediaFile(file, 'video', validation.durationSec);
      const dup = checkDuplicateAttachment(record.sha256, record.id);
      const previousVideo = videoItem;
      const nextPreview: MediaPreviewItem = {
        id: record.id,
        name: record.name,
        mimeType: record.mimeType,
        size: record.size,
        url: createTrackedObjectUrl(record.blob),
        durationSec: record.durationSec,
        sha256: record.sha256,
        duplicateOfMediaId: dup?.existing.mediaId,
        duplicateOfRef: dup?.matchRef,
      };
      setVideoItem(nextPreview);

      if (previousVideo) {
        revokeTrackedObjectUrl(previousVideo.url);
        await deleteMediaFile(previousVideo.id).catch(() => {
          // Non-fatal: new video is already saved.
        });
      }
    } catch (err) {
      setVideoError(
        err instanceof Error
          ? err.message
          : `Failed to save video "${file.name}".`
      );
    } finally {
      setVideoUploading(false);
    }
  };

  const handleRemoveVideo = async () => {
    if (!videoItem) return;
    setVideoError('');
    try {
      await deleteMediaFile(videoItem.id);
      revokeTrackedObjectUrl(videoItem.url);
      setVideoItem(null);
    } catch (err) {
      setVideoError(
        err instanceof Error
          ? err.message
          : 'Could not remove the video from storage.'
      );
    }
  };

  // Handlers: Issue checkboxes
  const handleToggleIssue = (issue: IncidentCategory) => {
    setSelectedIssues((prev) =>
      prev.includes(issue) ? prev.filter((item) => item !== issue) : [...prev, issue]
    );
    setFormErrors((prev) => {
      if (!prev.issues) return prev;
      const { issues: _cleared, ...rest } = prev;
      return rest;
    });
  };

  // Reset form (cleanupMedia=true deletes unsubmitted draft blobs from IndexedDB)
  const resetForm = async (cleanupMedia: boolean) => {
    if (cleanupMedia) {
      const idsToDelete: string[] = [
        ...pdfFiles.map((f) => f.id),
        ...docRows.flatMap((r) => r.attachments.map((a) => a.id)),
        ...vehiclePhotos.map((p) => p.id),
        ...(videoItem ? [videoItem.id] : []),
      ];
      if (idsToDelete.length > 0) {
        await deleteMediaFiles(idsToDelete).catch(() => {
          // Ignore cleanup errors on reset.
        });
      }
    }

    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current.clear();

    removeDraft(storageKey);
    setDraftSavedAt(null);
    setDraftRestoredNotice('');
    setDraftWarning('');
    setDuplicateResult(null);
    setDuplicateAckChecked(false);
    setDuplicateAckRemark('');
    setOcrReviews([]);
    setConsistencyObservations([]);
    setDiscardModalOpen(false);
    setCopiedRef(false);

    setCheckPostId(defaultCheckPostId);
    setVehicleNo('');
    setAllowNonStandardPlate(false);
    setVehicleType('Car');
    setMake('');
    setPurpose('');
    setDestination('');
    setDriverName('');
    setDriverPhone('');
    setDriverIdType('Simulated ID');
    setDriverIdNumber('');
    setPassengers([]);
    setDocRows([]);
    setDocUploading(false);
    setCashAmount('0');
    setCashPurpose('');
    setCashNote('');
    setGoods('');
    setRemarks('');
    setTransportDocObservation('');
    setCashCheckStatus('not_checked');
    setQuickFindings([]);
    setQuickFindingsNote('');
    setQuickConfirmed(false);
    setVehiclePhotos([]);
    setPhotoError('');
    setPhotoUploading(false);
    setVideoItem(null);
    setVideoError('');
    setVideoUploading(false);
    setPdfFiles([]);
    setPdfError('');
    setPdfUploading(false);
    setDecision(null);
    setSelectedIssues([]);
    setIssueDescription('');
    setRecordJourney(true);
    setJourneyMode('new');
    setJourneyOrigin('');
    setExpectedNextCheckpostId('');
    setExpectedArrivalAt('');
    setEstimatedDurationMinutes('');
    setRouteNotes('');
    setJourneyOfficerRemarks('');
    setRouteUpdateReason('');
    setJourneyClosureReason('');
    setResolvedRouteEstimate(null);
    setRouteLookupStatus('');
    setDurationOverrideReason('');
    setAnomalyAcknowledged(false);
    setAnomalyExplanationCategory('');
    setAnomalyExplanationNotes('');
    setAnomalyReferForReview(false);
    setDiscrepancyAcknowledged(false);
    setDriverExplanation('');
    setFlagForSupervisoryReview(false);
    setFormErrors({});
    setSubmitError('');
    setPreviewModal(null);
  };

  // Intelligent vehicle lookup: active journey + unresolved incidents + movement history
  const journeyIntel = useMemo(() => {
    const clean = normalizeVehicleNo(vehicleNo);
    const shouldLookup =
      allowNonStandardPlate ? clean.length >= 4 : FULL_PLATE_RE.test(clean) || clean.length >= 6;
    if (!shouldLookup) {
      return getVehicleJourneyIntelligence(
        '',
        inspections,
        incidents,
        journeys,
        journeyEvents,
        journeyAlerts,
        checkPosts,
        journeyGraceMinutes
      );
    }
    return getVehicleJourneyIntelligence(
      vehicleNo,
      inspections,
      incidents,
      journeys,
      journeyEvents,
      journeyAlerts,
      checkPosts,
      journeyGraceMinutes
    );
  }, [
    vehicleNo,
    allowNonStandardPlate,
    inspections,
    incidents,
    journeys,
    journeyEvents,
    journeyAlerts,
    checkPosts,
    journeyGraceMinutes,
  ]);

  const activeJourney = journeyIntel.activeJourney;
  const activeJourneyIdRef = useRef<string | null>(null);

  // When an active journey appears/disappears as plate changes, default mode cleanly
  useEffect(() => {
    const nextId = activeJourney?.id ?? null;
    if (nextId !== activeJourneyIdRef.current) {
      activeJourneyIdRef.current = nextId;
      if (nextId) {
        setJourneyMode('continue');
        setDiscrepancyAcknowledged(false);
        setDriverExplanation('');
        setFlagForSupervisoryReview(false);
        setAnomalyAcknowledged(false);
        setAnomalyExplanationCategory('');
        setAnomalyExplanationNotes('');
        setAnomalyReferForReview(false);
      } else {
        setJourneyMode('new');
      }
    }
  }, [activeJourney?.id]);

  // Applicable route estimate for the selected next checkpost (sync local lookup; never fabricates distance!)
  const applicableRouteEstimate = useMemo(() => {
    if (!checkPostId || !expectedNextCheckpostId || checkPostId === expectedNextCheckpostId) {
      return null;
    }
    if (
      resolvedRouteEstimate &&
      resolvedRouteEstimate.originCheckpostId === checkPostId &&
      resolvedRouteEstimate.destinationCheckpostId === expectedNextCheckpostId
    ) {
      return resolvedRouteEstimate;
    }
    return findLocalRouteEstimate(checkPostId, expectedNextCheckpostId, routeEstimates);
  }, [checkPostId, expectedNextCheckpostId, resolvedRouteEstimate, routeEstimates]);

  // Auto-calculate system expected arrival from applicable estimate or officer manual duration
  const effectivePlannedDuration = useMemo(() => {
    const manual = estimatedDurationMinutes.trim();
    if (manual !== '' && Number.isFinite(Number(manual)) && Number(manual) > 0) {
      return Math.round(Number(manual));
    }
    return applicableRouteEstimate?.estimatedDurationMinutes ?? null;
  }, [estimatedDurationMinutes, applicableRouteEstimate]);

  const systemCalculatedEtaIso = useMemo(() => {
    if (!expectedNextCheckpostId || !effectivePlannedDuration) return null;
    return calculateExpectedArrivalIso(new Date().toISOString(), effectivePlannedDuration);
  }, [expectedNextCheckpostId, effectivePlannedDuration]);

  const handleRefreshRouteEstimate = async () => {
    const originPost = checkPosts.find((p) => p.id === checkPostId);
    const destPost = checkPosts.find((p) => p.id === expectedNextCheckpostId);
    if (!originPost || !destPost || originPost.id === destPost.id) return;
    setRouteLookupLoading(true);
    setRouteLookupStatus('');
    try {
      const res = await resolveRouteEstimate({
        originPost,
        destPost,
        estimates: routeEstimates,
        forceRefresh: true,
      });
      if (res.estimate) {
        const saved = res.shouldPersistToCache
          ? await upsertRouteEstimate(
              res.estimate,
              applicableRouteEstimate ? 'REFRESHED' : 'CREATED',
              res.message
            )
          : res.estimate;
        setResolvedRouteEstimate(saved);
      }
      setRouteLookupStatus(res.message);
    } finally {
      setRouteLookupLoading(false);
    }
  };

  const currentArrivalEval = useMemo(() => {
    if (!activeJourney || !checkPostId) return null;
    return evaluateArrivalOutcome(
      activeJourney,
      checkPostId,
      new Date().toISOString(),
      journeyGraceMinutes
    );
  }, [activeJourney, checkPostId, journeyGraceMinutes]);

  // Real-time TTAD preview for an active journey arriving at the current checkpost.
  // Never compares an unexpected checkpoint against a different checkpoint pair's duration.
  const travelTimePreview = useMemo<TravelTimePreview | null>(() => {
    if (!activeJourney || !checkPostId || journeyMode === 'complete') return null;
    if (
      !currentArrivalEval ||
      (currentArrivalEval.kind !== 'expected_arrival' &&
        currentArrivalEval.kind !== 'discrepancy')
    ) {
      return null;
    }

    const isUnexpectedPair = currentArrivalEval.kind === 'discrepancy';
    const openLeg =
      journeyLegs.find(
        (l) => l.journeyId === activeJourney.id && l.actualArrivalAt === null
      ) ?? null;

    const originCp = openLeg?.originCheckpostId ?? activeJourney.lastSeenCheckpostId;
    const departureAt = openLeg?.departureAt ?? activeJourney.lastSeenAt;
    const departureTimeSource =
      openLeg?.departureTimeSource ?? 'recorded_departure';
    const actualArrivalAt = new Date().toISOString();

    const pairEstimate = isUnexpectedPair
      ? findLocalRouteEstimate(originCp, checkPostId, routeEstimates)
      : openLeg?.routeEstimateSnapshot ??
        findLocalRouteEstimate(originCp, checkPostId, routeEstimates);

    const estDuration = isUnexpectedPair
      ? pairEstimate?.estimatedDurationMinutes ?? null
      : openLeg?.estimatedDurationMinutes ??
        activeJourney.estimatedDurationMinutes ??
        pairEstimate?.estimatedDurationMinutes ??
        null;
    const estSource = isUnexpectedPair
      ? pairEstimate?.source ?? 'unavailable'
      : openLeg?.estimateSource ?? pairEstimate?.source ?? 'unavailable';
    const hasReliableEstimate =
      estDuration !== null && estDuration > 0 && estSource !== 'unavailable';

    const earlyTol = isUnexpectedPair
      ? computeEarlyToleranceMinutes(estDuration, {
          vehicleType,
          estimate: pairEstimate,
        })
      : openLeg?.earlyToleranceMinutes ??
        computeEarlyToleranceMinutes(estDuration, {
          vehicleType,
          estimate: pairEstimate,
        });
    const lateTol = isUnexpectedPair
      ? computeLateToleranceMinutes({
          vehicleType,
          estimate: pairEstimate,
          globalDefault: journeyGraceMinutes,
        })
      : openLeg?.lateToleranceMinutes ??
        computeLateToleranceMinutes({
          vehicleType,
          estimate: pairEstimate,
          globalDefault: journeyGraceMinutes,
        });

    const timing = classifyArrivalTiming({
      departureAt,
      actualArrivalAt,
      estimatedDurationMinutes: estDuration,
      earlyToleranceMinutes: earlyTol,
      lateToleranceMinutes: lateTol,
      expectedCheckpostId: isUnexpectedPair
        ? checkPostId
        : activeJourney.expectedNextCheckpostId,
      actualCheckpostId: checkPostId,
      hasReliableEstimate,
      isStaleEstimate: isEstimateStale(pairEstimate),
    });

    return {
      timing,
      estimate: pairEstimate,
      departureAt,
      departureTimeSource,
      originCheckpostId: originCp,
      actualCheckpostId: checkPostId,
      actualArrivalAt,
      isUnexpectedPair,
      earlyToleranceMinutes: earlyTol,
      lateToleranceMinutes: lateTol,
      effectiveDurationMinutes: estDuration,
      estimateSource: estSource,
    };
  }, [
    activeJourney,
    checkPostId,
    journeyMode,
    currentArrivalEval,
    journeyLegs,
    routeEstimates,
    vehicleType,
    journeyGraceMinutes,
  ]);

  const applyEstimatedDurationToEta = (minsRaw: string) => {
    setEstimatedDurationMinutes(minsRaw);
    const mins = Number(minsRaw);
    if (!Number.isFinite(mins) || mins <= 0 || mins > 1440 * 7) return;
    const target = new Date(Date.now() + mins * 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const localIso = `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(
      target.getDate()
    )}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
    setExpectedArrivalAt(localIso);
  };

  const commitSubmission = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const cleanedVehicleNo = vehicleNo.trim().toUpperCase();
      const photoIds = vehiclePhotos.map((p) => p.id);
      const evidenceIds = pdfFiles.map((f) => f.id);
      const cleanedPassengers: Person[] = passengers
        .map((p) => ({
          name: p.name.trim(),
          phone: p.phone?.trim() || undefined,
          idType: p.idType?.trim() || undefined,
          idNumber: p.idNumber?.trim() || undefined,
        }))
        .filter((p) => p.name.length > 0);

      const numericCash: number | null =
        cashCheckStatus === 'not_checked' && cashAmount.trim() === ''
          ? null
          : inspectionMode === 'quick' && cashCheckStatus === 'checked_none'
            ? 0
            : Number(cashAmount) || 0;
      const effectiveCashStatus: CashCheckStatus =
        numericCash === null
          ? 'not_checked'
          : inspectionMode === 'quick'
            ? cashCheckStatus
            : numericCash > 0
              ? 'cash_found'
              : 'checked_none';

      let result: Inspection['result'] = 'cleared';
      let savedIssues: IncidentCategory[] | undefined;
      let savedIssueDescription: string | undefined;
      let incidentPayload:
        | {
            category: IncidentCategory;
            description: string;
            evidence: string[];
            status: 'reported';
          }
        | undefined;

      if (decision === 'problem') {
        savedIssues = [...selectedIssues];
        savedIssueDescription = issueDescription.trim();
        result = 'suspected';
        const issueLabels = savedIssues.map(
          (issue) => ISSUE_LABEL_MAP.get(issue) ?? issue
        );

          const evidence: string[] = [];
          for (const photo of vehiclePhotos) {
            evidence.push(`Vehicle photo ID: ${photo.id} (${photo.name})`);
          }
          if (videoItem) {
            evidence.push(
              `Inspection video ID: ${videoItem.id} (${videoItem.name}${
                videoItem.durationSec ? `, ${videoItem.durationSec.toFixed(1)}s` : ''
              })`
            );
          }

          for (const pdf of pdfFiles) {
            evidence.push(`Evidence PDF file ID: ${pdf.id} (${pdf.name})`);
          }

          incidentPayload = {
            category: savedIssues[0],
            description: `Issues reported: ${issueLabels.join(', ')}. Vehicle ${cleanedVehicleNo}: ${savedIssueDescription}`,
            evidence,
            status: 'reported',
          };
      }

      let journeyAction: SubmitJourneyAction | undefined;
      if (activeJourney) {
        const parsedEtaIso = expectedArrivalAt
          ? new Date(expectedArrivalAt).toISOString()
          : null;
        const parsedDuration =
          estimatedDurationMinutes.trim() && Number.isFinite(Number(estimatedDurationMinutes))
            ? Number(estimatedDurationMinutes)
            : undefined;

        const ttadFields = travelTimePreview?.timing.isAnomaly
          ? {
              anomalyExplanationCategory: anomalyExplanationCategory || undefined,
              anomalyExplanationNotes: anomalyExplanationNotes.trim() || undefined,
              anomalyReferForReview,
            }
          : {};

        if (journeyMode === 'complete') {
          journeyAction = {
            kind: 'complete',
            journeyId: activeJourney.id,
            closureReason:
              journeyClosureReason.trim() || 'Journey completed at checkpost.',
            acknowledgeDiscrepancy:
              currentArrivalEval?.kind === 'discrepancy'
                ? discrepancyAcknowledged
                : undefined,
            driverExplanation: driverExplanation.trim() || undefined,
            flagForSupervisoryReview:
              currentArrivalEval?.kind === 'discrepancy'
                ? flagForSupervisoryReview
                : undefined,
            vehicleType,
            ...ttadFields,
          };
        } else if (journeyMode === 'update_route') {
          journeyAction = {
            kind: 'continue',
            journeyId: activeJourney.id,
            acknowledgeDiscrepancy:
              currentArrivalEval?.kind === 'discrepancy'
                ? discrepancyAcknowledged
                : undefined,
            driverExplanation: driverExplanation.trim() || undefined,
            flagForSupervisoryReview:
              currentArrivalEval?.kind === 'discrepancy'
                ? flagForSupervisoryReview
                : undefined,
            vehicleType,
            ...ttadFields,
            updateNextLeg: true,
            nextDestination: destination.trim() || activeJourney.declaredDestination,
            nextExpectedCheckpostId: expectedNextCheckpostId || null,
            nextExpectedArrivalAt: expectedNextCheckpostId ? parsedEtaIso : null,
            nextEstimatedDurationMinutes: parsedDuration,
            nextRouteEstimateSnapshot: applicableRouteEstimate,
            nextDurationOverrideReason: durationOverrideReason.trim() || undefined,
            nextRouteNotes: routeNotes.trim() || undefined,
            routeUpdateReason: routeUpdateReason.trim(),
            officerRemarks: journeyOfficerRemarks.trim() || undefined,
          };
        } else {
          journeyAction = {
            kind: 'continue',
            journeyId: activeJourney.id,
            acknowledgeDiscrepancy:
              currentArrivalEval?.kind === 'discrepancy'
                ? discrepancyAcknowledged
                : undefined,
            driverExplanation: driverExplanation.trim() || undefined,
            flagForSupervisoryReview:
              currentArrivalEval?.kind === 'discrepancy'
                ? flagForSupervisoryReview
                : undefined,
            vehicleType,
            ...ttadFields,
            officerRemarks: journeyOfficerRemarks.trim() || undefined,
          };
        }
      } else if (recordJourney) {
        const parsedEtaIso =
          expectedNextCheckpostId && expectedArrivalAt
            ? new Date(expectedArrivalAt).toISOString()
            : null;
        const parsedDuration =
          estimatedDurationMinutes.trim() && Number.isFinite(Number(estimatedDurationMinutes))
            ? Number(estimatedDurationMinutes)
            : undefined;
        const passengerTotal = cleanedPassengers.length;
        journeyAction = {
          kind: 'start',
          payload: {
            vehicleNumber: cleanedVehicleNo,
            origin:
              journeyOrigin.trim() ||
              checkPosts.find((cp) => cp.id === checkPostId)?.name ||
              checkPostId,
            declaredDestination: destination.trim() || 'Not specified',
            purposeOfTravel: purpose.trim() || 'Routine travel',
            expectedNextCheckpostId: expectedNextCheckpostId || null,
            expectedArrivalAt: parsedEtaIso,
            driverDeclaredArrivalAt: parsedEtaIso,
            estimatedDurationMinutes: parsedDuration,
            routeEstimateSnapshot: applicableRouteEstimate,
            durationOverrideReason: durationOverrideReason.trim() || undefined,
            departureTimeSource: 'inspection_completion',
            vehicleType,
            routeNotes: routeNotes.trim() || undefined,
            passengerCount: passengerTotal,
            officerRemarks: journeyOfficerRemarks.trim() || undefined,
          },
        };
      }

      const nowIsoForDocs = new Date().toISOString();
      const recordedOfficerId = currentUser?.id ?? 'system';
      const cleanedDocuments: DocumentCheck[] = docRows
        .map<DocumentCheck>((row) => ({
          type: row.type,
          number: row.number.trim(),
          ...(row.expiryDate.trim() ? { expiryDate: row.expiryDate.trim() } : {}),
          status: row.status,
          ...(row.remarks.trim() ? { remarks: row.remarks.trim() } : {}),
          ...(row.notRequiredReason?.trim() ? { notRequiredReason: row.notRequiredReason.trim() } : {}),
          ...(row.attachments.length > 0
            ? { attachmentIds: row.attachments.map((a) => a.id) }
            : {}),
          verifiedBy: recordedOfficerId,
          verifiedAt: nowIsoForDocs,
          source: 'officer_recorded',
        }))
        .filter(isMeaningfulDocumentCheck);

      const { inspection, incident, journeyOutcome } = await submitInspection({
        inspection: {
          checkPostId,
          officerId: recordedOfficerId,
          vehicleNo: cleanedVehicleNo,
          vehicleType,
          make: make.trim() || 'Not specified',
          driver: {
            name: driverName.trim(),
            phone: driverPhone.trim() || undefined,
            idType: driverIdType || undefined,
            idNumber: driverIdNumber.trim() || undefined,
          },
          passengers: cleanedPassengers,
          purpose: purpose.trim() || 'Routine travel',
          destination: destination.trim() || 'Not specified',
          // Optional officer-recorded Module 3 checks; missing/expired routine docs never auto-flag violations.
          documents: cleanedDocuments,
          cashAmount: numericCash,
          cashPurpose:
            effectiveCashStatus === 'cash_found'
              ? [cashPurpose.trim(), cashNote.trim()].filter(Boolean).join(' — ') || undefined
              : cashPurpose.trim() || undefined,
          goods:
            goods.trim() ||
            (quickFindings.length > 0
              ? quickFindings.map((f) => f.replace(/_/g, ' ')).join(', ')
              : 'None declared'),
          photos: [],
          ...(photoIds.length > 0 ? { photoIds } : {}),
          ...(videoItem ? { videoId: videoItem.id } : {}),
          ...(evidenceIds.length > 0 ? { evidenceIds } : {}),
          ...(savedIssues ? { issues: savedIssues } : {}),
          ...(savedIssueDescription ? { issueDescription: savedIssueDescription } : {}),
          remarks: remarks.trim() || quickFindingsNote.trim() || savedIssueDescription || '',
          transportDocObservation: transportDocObservation.trim() || undefined,
          result,
          inspectionMode,
          cashCheckStatus: effectiveCashStatus,
          ...(quickFindings.length > 0 ? { quickFindings } : {}),
          ...(quickFindingsNote.trim() ? { quickFindingsNote: quickFindingsNote.trim() } : {}),
          optionalFieldsStatus: {
            driverProvided: Boolean(driverName.trim()),
            journeyProvided: Boolean(expectedNextCheckpostId || journeyOrigin.trim() || destination.trim()),
            documentsProvided: cleanedDocuments.length > 0,
            evidenceProvided: photoIds.length > 0 || Boolean(videoItem) || evidenceIds.length > 0,
          },
          ...(ocrReviews.length > 0 ? { ocrReviews } : {}),
          ...(consistencyObservations.length > 0 ? { consistencyObservations } : {}),
          ...(duplicateResult?.classification && duplicateResult.matches.length > 0
            ? {
                duplicateReview: {
                  previousInspectionIds: duplicateResult.matches.map((m) => m.inspection.id),
                  previousRefNos: duplicateResult.matches.map((m) => m.inspection.refNo),
                  windowMinutes: duplicateResult.windowMinutes,
                  classification: duplicateResult.classification,
                  acknowledgedBy: recordedOfficerId,
                  acknowledgedAt: nowIsoForDocs,
                  remark: duplicateAckRemark.trim() || undefined,
                } satisfies DuplicateReviewAcknowledgement,
              }
            : {}),
        },
        incident: incidentPayload,
        journeyAction,
      });

      // Phase 9: Persist client-side SHA-256 metadata & duplicate flags for attached evidence
      const nowIso = inspection.createdAt;
      const officerId = inspection.officerId;
      const buildMeta = (
        item: MediaPreviewItem,
        kind: EvidenceMetadataRecord['kind']
      ): EvidenceMetadataRecord => ({
        mediaId: item.id,
        originalFilename: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.size,
        durationSec: item.durationSec,
        kind,
        sha256: item.sha256 ?? 'unavailable',
        hashSource: 'client_local',
        verificationStatus: item.sha256 ? 'local_unverified' : 'unavailable',
        uploadedAt: nowIso,
        uploadedBy: officerId,
        checkPostId: inspection.checkPostId,
        inspectionId: inspection.id,
        incidentId: incident?.id,
        duplicateOfMediaId: item.duplicateOfMediaId,
        duplicateOfRef: item.duplicateOfRef,
        history: [
          {
            id: `evh-${item.id}-up`,
            time: nowIso,
            actorId: officerId,
            action: 'uploaded',
            note: item.sha256
              ? `Uploaded with local SHA-256 ${item.sha256.slice(0, 12)}… (not server-verified).`
              : 'Uploaded without Web Crypto SHA-256 (browser unavailable).',
          },
          ...(item.duplicateOfRef
            ? [
                {
                  id: `evh-${item.id}-dup`,
                  time: nowIso,
                  actorId: officerId,
                  action: 'duplicate_flagged' as const,
                  note: `Matches existing attachment SHA-256 in permitted scope (${item.duplicateOfRef}).`,
                },
              ]
            : []),
        ],
      });
      const docAttachments: DocumentAttachmentPreview[] = docRows.flatMap(
        (r) => r.attachments
      );
      const metaRecords: EvidenceMetadataRecord[] = [
        ...vehiclePhotos.map((p) => buildMeta(p, 'vehicle_photo')),
        ...(videoItem ? [buildMeta(videoItem, 'video')] : []),
        ...pdfFiles.map((f) => buildMeta(f, 'document')),
        ...docAttachments.map((a) => buildMeta(a, 'document')),
      ];
      if (metaRecords.length > 0) {
        await registerEvidenceMetadata(metaRecords);
      }

      // Clear local draft on success while keeping submitted media blobs in IndexedDB
      removeDraft(storageKey);
      setDraftSavedAt(null);
      setDraftRestoredNotice('');
      setDraftWarning('');
      setDuplicateResult(null);
      setDuplicateAckChecked(false);
      setDuplicateAckRemark('');
      setOcrReviews([]);
      setConsistencyObservations([]);

      setSavedResult({
        inspection,
        incident,
        journeyOutcome,
        pdfCount: evidenceIds.length,
        photoCount: photoIds.length,
        hasVideo: Boolean(videoItem),
      });
    } catch (err) {
      // Queued offline: the queue now owns the record, so clear the form to avoid a second submission.
      if (err instanceof QueuedOfflineError) await resetForm(false);
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Failed to save the inspection. Your draft is still preserved locally.'
      );
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitError('');

    if (submittingRef.current) return;

    if (activeUploadInProgress) {
      setSubmitError('Please wait until file uploads finish before submitting.');
      return;
    }

    const errors: Record<string, string> = {};
    if (!checkPostId) {
      errors.checkPostId = 'Select a check post.';
    }
    const normPlate = normalizeVehicleNo(vehicleNo);
    if (!normPlate) {
      errors.vehicleNo = 'Enter the vehicle registration number.';
    } else if (!allowNonStandardPlate && !FULL_PLATE_RE.test(normPlate)) {
      errors.vehicleNo =
        'Use a valid Indian plate format (e.g. KA-14-MC-4821 or 22-BH-1234-AA), or check "Temporary / non-standard plate".';
    }
    const driverRequired = inspectionMode === 'detailed' || ENV_CONFIG.requireDriverInQuickMode;
    if (driverRequired && !driverName.trim()) {
      errors.driverName = 'Enter the driver name.';
    }
    if (driverPhone.trim()) {
      const compactPhone = driverPhone.replace(/[\s-]+/g, '');
      if (!PHONE_RE.test(compactPhone)) {
        errors.driverPhone = 'Enter a valid 10–13 digit phone number or leave blank.';
      }
    }
    if (inspectionMode === 'quick' && cashCheckStatus === 'cash_found') {
      const parsedCash = Number(cashAmount);
      if (!cashAmount.trim() || !Number.isFinite(parsedCash) || parsedCash <= 0) {
        errors.cashAmount = 'Enter a positive cash amount when Cash found is selected.';
      }
    } else if (cashAmount.trim() !== '') {
      const parsedCash = Number(cashAmount);
      if (!Number.isFinite(parsedCash) || parsedCash < 0) {
        errors.cashAmount = 'Cash amount must be 0 or higher.';
      }
    }
    if (ENV_CONFIG.requireNotRequiredDocReason) {
      for (const row of docRows) {
        if (row.status === 'not_required' && !row.notRequiredReason?.trim()) {
          errors[`docReason_${row.type}`] = 'Reason required when marked Not required.';
        }
      }
    }
    if (inspectionMode === 'quick' && !quickConfirmed) {
      errors.quickConfirm = 'Confirm the inspection summary before submitting.';
    }
    if (!decision) {
      errors.decision = 'Choose either "All clear" or "Problem found".';
    } else if (decision === 'problem') {
      if (selectedIssues.length === 0) {
        errors.issues = 'Select at least one issue.';
      }
      if (!issueDescription.trim()) {
        errors.issueDescription = 'Enter a short description of the problem found.';
      }
    }

    // Journey validations
    if (activeJourney && currentArrivalEval?.kind === 'discrepancy') {
      if (!discrepancyAcknowledged) {
        errors.discrepancy =
          'Acknowledge the route discrepancy before submitting this inspection.';
      } else if (!flagForSupervisoryReview && !driverExplanation.trim()) {
        errors.discrepancy =
          'Record the driver explanation or mark the discrepancy for supervisory review.';
      }
    }
    // Mandatory TTAD officer enquiry validation (explanation-unavailable is an explicit option)
    if (activeJourney && travelTimePreview?.timing.isAnomaly) {
      if (!anomalyAcknowledged) {
        errors.anomaly =
          'Acknowledge the travel time discrepancy and enquiry before submitting.';
      } else if (!anomalyExplanationCategory) {
        errors.anomaly =
          'Select an explanation category (or choose "Driver unable to provide an explanation").';
      } else if (
        anomalyExplanationCategory === 'other' &&
        !anomalyExplanationNotes.trim()
      ) {
        errors.anomaly =
          'Add officer remarks describing the reason when "Other" is selected.';
      }
    }
    if (activeJourney && journeyMode === 'update_route' && !routeUpdateReason.trim()) {
      errors.routeUpdateReason =
        'Provide a reason when modifying the declared route or destination.';
    }
    if (activeJourney && journeyMode === 'complete' && !journeyClosureReason.trim()) {
      errors.journeyClosureReason =
        'Provide a closure reason to complete the active journey.';
    }
    if (
      ((!activeJourney && recordJourney) || (activeJourney && journeyMode === 'update_route')) &&
      expectedNextCheckpostId &&
      expectedArrivalAt
    ) {
      const etaMs = new Date(expectedArrivalAt).getTime();
      if (Number.isNaN(etaMs)) {
        errors.expectedArrivalAt = 'Enter a valid expected arrival date and time.';
      } else if (!activeJourney && etaMs < Date.now() - 5 * 60_000) {
        errors.expectedArrivalAt =
          'Expected arrival time cannot be in the past for a new journey.';
      }
    }
    if (
      estimatedDurationMinutes.trim() !== '' &&
      (!Number.isFinite(Number(estimatedDurationMinutes)) ||
        Number(estimatedDurationMinutes) < 0)
    ) {
      errors.estimatedDurationMinutes = 'Estimated duration must be 0 or higher.';
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      setSubmitError('Please review the highlighted fields before submitting.');
      window.setTimeout(() => {
        errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 0);
      return;
    }

    setFormErrors({});

    // Configurable duplicate inspection check (accidental repeat <= 5m vs subsequent repeat)
    const detected = detectDuplicateInspections({
      inspections,
      vehicleNo: normPlate,
      checkPostId,
      nowMs: Date.now(),
      windowMinutes: duplicateWindowMinutes,
    });

    if (detected.matches.length > 0) {
      setDuplicateAckChecked(false);
      setDuplicateAckRemark('');
      setDuplicateResult(detected);
      return;
    }

    commitSubmission();
  };

  const handleCopyRef = async (refNo: string) => {
    try {
      await navigator.clipboard.writeText(refNo);
      setCopiedRef(true);
      window.setTimeout(() => setCopiedRef(false), 2500);
    } catch {
      setCopiedRef(false);
    }
  };

  if (savedResult) {
    const meta = resultBadgeMeta(savedResult.inspection.result);
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <PageHeader
          title="Inspection Submitted"
          subtitle={`Record synced to the shared store under reference ${savedResult.inspection.refNo}.`}
          badge={
            <div className="flex flex-wrap gap-2">
              <Badge variant={meta.variant}>{meta.label}</Badge>
              <Badge variant="navy" dot={false}>
                Centrally synced record
              </Badge>
            </div>
          }
        />

        <Card>
          <div className="space-y-5">
            {/* Highlighted reference box */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-navy-100 bg-navy-50 px-4 py-3.5">
              <div>
                <p className="text-[11px] font-semibold text-navy-700">
                  Inspection Reference Number
                </p>
                <p className="font-mono text-xl sm:text-2xl font-bold text-navy-900 mt-0.5">
                  {savedResult.inspection.refNo}
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Recorded {formatDateTime(savedResult.inspection.createdAt)} •{' '}
                  {assignedCheckPost?.name ?? savedResult.inspection.checkPostId}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="min-h-[44px] shrink-0"
                leftIcon={
                  copiedRef ? (
                    <Check className="h-4 w-4 text-emerald-700" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )
                }
                onClick={() => void handleCopyRef(savedResult.inspection.refNo)}
              >
                {copiedRef ? 'Copied' : 'Copy ref no'}
              </Button>
            </div>

            <div className="flex items-start gap-3">
              <div
                className={[
                  'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border',
                  inspectionOutcome(savedResult.inspection.result) === 'cleared'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-red-50 border-red-200 text-red-700',
                ].join(' ')}
              >
                {inspectionOutcome(savedResult.inspection.result) === 'cleared' ? (
                  <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-6 w-6" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <h2 className="text-lg font-bold text-navy-900">
                  {savedResult.inspection.vehicleNo} — {meta.label}
                </h2>
                <p className="text-sm text-slate-600">
                  Officer: {currentUser?.name ?? savedResult.inspection.officerId}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold text-slate-500">
                  Evidence PDFs
                </p>
                <p className="mt-1 text-lg font-bold text-navy-900">
                  {savedResult.pdfCount}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold text-slate-500">
                  Vehicle photos
                </p>
                <p className="mt-1 text-lg font-bold text-navy-900">
                  {savedResult.photoCount}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold text-slate-500">
                  Inspection video
                </p>
                <p className="mt-1 text-lg font-bold text-navy-900">
                  {savedResult.hasVideo ? '1 attached' : 'None'}
                </p>
              </div>
            </div>

            {savedResult.inspection.issues && savedResult.inspection.issues.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-600">
                  Selected issues
                </p>
                <div className="flex flex-wrap gap-2">
                  {violationIssues(savedResult.inspection.issues).map((issue) => (
                    <Badge key={issue} variant="red">
                      {ISSUE_LABEL_MAP.get(issue) ?? issue}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {savedResult.incident ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-red-900">
                    Linked suspected violation incident created ({savedResult.incident.id})
                  </p>
                  <Badge variant="reported">
                    Category: {ISSUE_LABEL_MAP.get(savedResult.incident.category) ?? savedResult.incident.category}
                  </Badge>
                </div>
                <p className="text-xs text-red-800">{savedResult.incident.description}</p>
                <Link
                  to={`/incidents/${savedResult.incident.id}`}
                  className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-red-900 underline underline-offset-2 hover:text-red-700"
                >
                  Open incident details
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                Vehicle cleared and added to inspection history. No incident alert was created.
              </div>
            )}

            {savedResult.journeyOutcome?.journey && (
              <div
                className={[
                  'rounded-lg border p-3.5 text-xs space-y-1',
                  savedResult.journeyOutcome.status === 'discrepancy'
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-navy-200 bg-navy-50 text-navy-900',
                ].join(' ')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    Journey {savedResult.journeyOutcome.journey.id} —{' '}
                    {savedResult.journeyOutcome.status === 'created'
                      ? 'New journey started'
                      : savedResult.journeyOutcome.status === 'duplicate_active_prevented'
                        ? 'Linked to existing active journey (duplicate prevented)'
                        : savedResult.journeyOutcome.status === 'discrepancy'
                          ? 'Route discrepancy recorded (observation requiring verification)'
                          : savedResult.journeyOutcome.status === 'completed'
                            ? 'Journey completed'
                            : savedResult.journeyOutcome.status === 'updated'
                              ? 'Route updated (original declaration preserved)'
                              : 'Checkpoint arrival recorded'}
                  </p>
                  <Badge
                    variant={
                      JOURNEY_STATUS_META[savedResult.journeyOutcome.journey.status].variant
                    }
                  >
                    {JOURNEY_STATUS_META[savedResult.journeyOutcome.journey.status].label}
                  </Badge>
                </div>
                <p>
                  Destination: <strong>{savedResult.journeyOutcome.journey.declaredDestination}</strong>
                  {savedResult.journeyOutcome.alert
                    ? ` • Alert created: ${savedResult.journeyOutcome.alert.id}`
                    : ''}
                </p>
                {savedResult.journeyOutcome.travelTimeAnomaly && (
                  <p className="flex items-center gap-1.5 rounded bg-amber-100/80 border border-amber-300 px-2.5 py-1.5 text-amber-950 font-medium mt-1">
                    <Timer className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                    <span>
                      Travel time anomaly recorded (
                      {savedResult.journeyOutcome.travelTimeAnomaly.anomalyType === 'EARLY_ARRIVAL'
                        ? 'Early arrival'
                        : 'Late arrival'}
                      :{' '}
                      {formatDeviationText(
                        savedResult.journeyOutcome.travelTimeAnomaly.deviationMinutes
                      )}
                      , source:{' '}
                      {
                        ROUTE_SOURCE_META[
                          savedResult.journeyOutcome.travelTimeAnomaly.estimateSource
                        ].label
                      }
                      ). Observation requiring verification, not proof of wrongdoing.
                    </span>
                  </p>
                )}
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 flex items-start gap-2">
              <HardDrive className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
              {ENV_CONFIG.dataMode === 'backend' ? (
                <p>
                  Submitted inspections and evidence files are saved on the server, which records the officer, time, reference number and file checksum. The unsubmitted form is not kept in this browser.
                </p>
              ) : (
                <p>
                  Structured inspection data is synchronized across tabs in this browser profile (<code className="font-mono">localStorage</code>). Uploaded media files remain device-local in <code className="font-mono">IndexedDB</code> until a backend file storage API is connected.
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-2">
              <Button
                variant="primary"
                className="min-h-[44px]"
                leftIcon={<ClipboardCheck className="h-4 w-4" />}
                onClick={() => {
                  setSavedResult(null);
                  void resetForm(false);
                }}
              >
                Start another inspection
              </Button>
              <Link to="/history" className="sm:w-auto">
                <Button
                  variant="secondary"
                  fullWidth
                  className="min-h-[44px]"
                  leftIcon={<History className="h-4 w-4" />}
                >
                  View inspection history
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
    <OfficerMyDeploymentCard />
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <PageHeader
        title={t('inspect.title')}
        subtitle={t('inspect.subtitle')}
        badge={
          <div className="flex flex-wrap gap-2">
            {isSubmitting ? (
              <Badge variant="navy" dot={false}>
                {t('sync.state.saving')}
              </Badge>
            ) : draftSavedAt ? (
              <Badge variant="pending" dot={false}>
                {t('sync.state.draft')}
              </Badge>
            ) : null}
          </div>
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            className="min-h-[44px] sm:min-h-[38px]"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={() => {
              if (hasUnsavedContent) {
                setDiscardModalOpen(true);
              } else {
                void resetForm(true);
              }
            }}
            disabled={activeUploadInProgress || isSubmitting}
          >
            {t('quick.discardDraft')}
          </Button>
        }
      />

      {/* Device-local draft banner (single Discard Draft action lives in PageHeader) */}
      {(draftSavedAt || draftRestoredNotice || draftWarning) && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 space-y-2">
          <div className="flex items-start gap-2.5 text-xs text-amber-950">
            <HardDrive className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Device-local draft — not yet submitted or centrally synchronized
              </p>
              <p className="mt-0.5 text-amber-900">
                {draftRestoredNotice
                  ? `${draftRestoredNotice} `
                  : ''}
                {draftSavedAt
                  ? `Auto-saved locally at ${formatDateTime(draftSavedAt)}.`
                  : ''}
              </p>
            </div>
          </div>
          {draftWarning && (
            <p className="text-xs font-medium text-red-800" role="alert">
              {draftWarning}
            </p>
          )}
        </div>
      )}

      {submitError && (
        <div
          ref={errorBannerRef}
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-red-700" aria-hidden="true" />
          <div>
            <p className="font-semibold">{submitError}</p>
            {Object.values(formErrors).length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-xs space-y-0.5">
                {Object.values(formErrors).map((msg) => (
                  <li key={msg}>{msg}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
        <div role="tablist" aria-label={t('quick.modeSwitcherAria')} className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs font-semibold">
          <button
            type="button"
            role="tab"
            aria-selected={inspectionMode === 'quick'}
            onClick={() => setInspectionMode('quick')}
            className={`cursor-pointer rounded-md px-3 py-1.5 transition-colors ${
              inspectionMode === 'quick' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white'
            }`}
          >
            {t('quick.modeQuick')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inspectionMode === 'detailed'}
            onClick={() => setInspectionMode('detailed')}
            className={`cursor-pointer rounded-md px-3 py-1.5 transition-colors ${
              inspectionMode === 'detailed' ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-white'
            }`}
          >
            {t('quick.modeDetailed')}
          </button>
        </div>
        <p className="text-[11px] text-slate-500">
          {t('quick.modePreserveHint')}
        </p>
      </div>

      {inspectionMode === 'quick' ? (
        <QuickInspectionView
          vehicleNo={vehicleNo}
          onVehicleNoChange={(v) => {
            setVehicleNo(v);
            if (formErrors.vehicleNo) setFormErrors((prev) => { const { vehicleNo: _c, ...rest } = prev; return rest; });
          }}
          allowNonStandardPlate={allowNonStandardPlate}
          onAllowNonStandardPlateChange={setAllowNonStandardPlate}
          vehicleType={vehicleType}
          onVehicleTypeChange={setVehicleType}
          plateOcrSlot={
            <PlateOcrPanel
              currentVehicleNo={vehicleNo}
              onApplyPlate={(plate) => {
                setVehicleNo(plate);
                if (formErrors.vehicleNo) setFormErrors((prev) => { const { vehicleNo: _c, ...rest } = prev; return rest; });
              }}
              onReviewRecorded={(rev) => setOcrReviews((prev) => [...prev, rev])}
            />
          }
          journeyAlertSlot={
            <JourneyLookupPanel
              intelligence={journeyIntel}
              currentCheckpostId={checkPostId}
              checkPosts={checkPosts}
              graceMinutes={journeyGraceMinutes}
              journeyMode={journeyMode}
              onModeChange={setJourneyMode}
              discrepancyAcknowledged={discrepancyAcknowledged}
              onDiscrepancyAcknowledgedChange={(val) => {
                setDiscrepancyAcknowledged(val);
                if (formErrors.discrepancy) setFormErrors((prev) => { const { discrepancy: _c, ...rest } = prev; return rest; });
              }}
              driverExplanation={driverExplanation}
              onDriverExplanationChange={setDriverExplanation}
              flagForSupervisoryReview={flagForSupervisoryReview}
              onFlagForSupervisoryReviewChange={setFlagForSupervisoryReview}
              discrepancyError={formErrors.discrepancy}
              travelTimePreview={travelTimePreview}
              anomalyAcknowledged={anomalyAcknowledged}
              onAnomalyAcknowledgedChange={(val) => {
                setAnomalyAcknowledged(val);
                if (formErrors.anomaly) setFormErrors((prev) => { const { anomaly: _c, ...rest } = prev; return rest; });
              }}
              anomalyExplanationCategory={anomalyExplanationCategory}
              onAnomalyExplanationCategoryChange={setAnomalyExplanationCategory}
              anomalyExplanationNotes={anomalyExplanationNotes}
              onAnomalyExplanationNotesChange={setAnomalyExplanationNotes}
              anomalyReferForReview={anomalyReferForReview}
              onAnomalyReferForReviewChange={setAnomalyReferForReview}
              anomalyError={formErrors.anomaly}
            />
          }
          vehicleHistorySlot={
            showVehicleHistory ? (
              <div className="rounded-lg border border-navy-100 bg-navy-50/70 px-3 py-2 text-xs text-navy-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="font-mono">{vehicleHistory.normalizedVehicleNo}</strong> — {vehicleHistory.totalInspections} prior inspection(s) across {vehicleHistory.checkPostCount} post(s)
                </span>
                <Badge variant={vehicleHistory.pastIssues.length > 0 ? 'red' : 'cleared'} dot={false}>
                  {vehicleHistory.pastIssues.length > 0 ? `${vehicleHistory.pastIssues.reduce((s, i) => s + i.count, 0)} past issue(s)` : 'No past issues'}
                </Badge>
              </div>
            ) : null
          }
          hasJourneyWarning={Boolean(
            (activeJourney && currentArrivalEval?.kind === 'discrepancy') ||
              travelTimePreview?.timing.isAnomaly
          )}
          quickFindings={quickFindings}
          onToggleQuickFinding={(code) => {
            setQuickFindings((prev) => {
              if (code === 'nothing_found') {
                return prev.includes('nothing_found') ? [] : ['nothing_found'];
              }
              const withoutNothing = prev.filter((c) => c !== 'nothing_found');
              return withoutNothing.includes(code)
                ? withoutNothing.filter((c) => c !== code)
                : [...withoutNothing, code];
            });
          }}
          quickFindingsNote={quickFindingsNote}
          onQuickFindingsNoteChange={setQuickFindingsNote}
          cashCheckStatus={cashCheckStatus}
          onCashCheckStatusChange={(st) => {
            setCashCheckStatus(st);
            if (st === 'not_checked') setCashAmount('');
            else if (st === 'checked_none') setCashAmount('0');
            if (formErrors.cashAmount) setFormErrors((prev) => { const { cashAmount: _c, ...rest } = prev; return rest; });
          }}
          cashAmount={cashAmount}
          onCashAmountChange={(v) => {
            setCashAmount(v);
            if (formErrors.cashAmount) setFormErrors((prev) => { const { cashAmount: _c, ...rest } = prev; return rest; });
          }}
          cashPurpose={cashPurpose}
          onCashPurposeChange={setCashPurpose}
          cashNote={cashNote}
          onCashNoteChange={setCashNote}
          docRows={docRows}
          onSetQuickDocStatus={(type, status) => {
            setDocRows((prev) => {
              const existing = prev.find((r) => r.type === type);
              if (existing) {
                return prev.map((r) => (r.type === type ? { ...r, status } : r));
              }
              return [
                ...prev,
                {
                  localId: `qdoc-${type}-${Date.now()}`,
                  type,
                  number: '',
                  expiryDate: '',
                  status,
                  remarks: '',
                  notRequiredReason: '',
                  attachments: [],
                },
              ];
            });
          }}
          onSetQuickDocReason={(type, reason) => {
            setDocRows((prev) =>
              prev.map((r) => (r.type === type ? { ...r, notRequiredReason: reason } : r))
            );
            const errKey = `docReason_${type}`;
            if (formErrors[errKey]) setFormErrors((prev) => { const next = { ...prev }; delete next[errKey]; return next; });
          }}
          onAddVehiclePhotos={(e) => void handleVehiclePhotoFiles(e)}
          onAddPdfFiles={(e) => void handlePdfFiles(e)}
          onAddVideoFile={(e) => void handleVideoFile(e)}
          photoUploading={photoUploading}
          pdfUploading={pdfUploading}
          videoUploading={videoUploading}
          mediaSummary={{ photosCount: vehiclePhotos.length, hasVideo: Boolean(videoItem), pdfCount: pdfFiles.length }}
          mediaDetails={{
            photos: vehiclePhotos.map((p) => ({ id: p.id, name: p.name, size: p.size })),
            pdfs: pdfFiles.map((f) => ({ id: f.id, name: f.name, size: f.size })),
            videoName: videoItem?.name,
          }}
          relevantDocsSlot={
            <RelevantDocumentsPanel
              rows={docRows}
              onChange={setDocRows}
              createTrackedObjectUrl={createTrackedObjectUrl}
              revokeTrackedObjectUrl={revokeTrackedObjectUrl}
              onUploadingChange={setDocUploading}
              formVehicleNo={vehicleNo}
              onOcrReviewRecorded={(rev, obs) => {
                setOcrReviews((prev) => [...prev, rev]);
                if (obs.length > 0) setConsistencyObservations((prev) => [...prev, ...obs]);
              }}
            />
          }
          make={make}
          onMakeChange={setMake}
          driverName={driverName}
          onDriverNameChange={setDriverName}
          driverPhone={driverPhone}
          onDriverPhoneChange={setDriverPhone}
          purpose={purpose}
          onPurposeChange={setPurpose}
          journeyOrigin={journeyOrigin}
          onJourneyOriginChange={setJourneyOrigin}
          destination={destination}
          onDestinationChange={setDestination}
          expectedNextCheckpostId={expectedNextCheckpostId}
          onExpectedNextCheckpostIdChange={setExpectedNextCheckpostId}
          checkPosts={checkPosts}
          currentCheckPostId={checkPostId}
          remarks={remarks}
          onRemarksChange={setRemarks}
          passengerCount={passengers.length}
          onSwitchToDetailed={() => setInspectionMode('detailed')}
          decision={decision}
          onDecisionChange={(d) => {
            setDecision(d);
            setFormErrors((prev) => { const { decision: _d, issues: _i, issueDescription: _desc, ...rest } = prev; return rest; });
          }}
          selectedIssues={selectedIssues}
          onToggleIssue={handleToggleIssue}
          issueDescription={issueDescription}
          onIssueDescriptionChange={setIssueDescription}
          quickConfirmed={quickConfirmed}
          onQuickConfirmedChange={(v) => {
            setQuickConfirmed(v);
            if (formErrors.quickConfirm) setFormErrors((prev) => { const { quickConfirm: _c, ...rest } = prev; return rest; });
          }}
          formErrors={formErrors}
          draftSavedAt={draftSavedAt}
          isSubmitting={isSubmitting}
          activeUploadInProgress={activeUploadInProgress}
          onReset={() => (hasUnsavedContent ? setDiscardModalOpen(true) : void resetForm(true))}
        />
      ) : (
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4 [&_[id^=step-]]:scroll-mt-20">
      {/* Active check post bar */}
      <Card padding="sm">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          {canChooseCheckPost ? (
            <Select
              label="Check Post"
              required
              wrapperClassName="sm:w-96"
              value={checkPostId}
              onChange={(e) => setCheckPostId(e.target.value)}
              className="min-h-[44px]"
              options={checkPosts.map((cp) => ({
                value: cp.id,
                label: `${cp.name}${cp.status === 'inactive' ? ' (Inactive)' : ''}`,
              }))}
              error={formErrors.checkPostId}
            />
          ) : (
            <div>
              <p className="text-[11px] font-semibold text-slate-500">
                Assigned Check Post
              </p>
              <p className="text-sm font-semibold text-navy-900">
                {assignedCheckPost?.name ?? checkPostId}
              </p>
            </div>
          )}
          <div className="sm:text-right">
            <p className="text-[11px] font-semibold text-slate-500">
              Inspecting Officer
            </p>
            <p className="text-sm font-medium text-slate-800">
              {currentUser?.name ?? 'Unknown'}
            </p>
          </div>
        </div>
      </Card>

      {/* Section 1: Vehicle Details + OCR + Live Vehicle History */}
      <Card
        id="step-vehicle"
        title="1. Vehicle"
        subtitle="Enter or scan the registration number to view prior inspections across check posts."
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Input
              label="Vehicle Number"
              required
              placeholder="e.g. KA-14-MC-4821"
              value={vehicleNo}
              onChange={(e) => {
                setVehicleNo(e.target.value);
                if (formErrors.vehicleNo) {
                  setFormErrors((prev) => {
                    const { vehicleNo: _cleared, ...rest } = prev;
                    return rest;
                  });
                }
              }}
              error={formErrors.vehicleNo}
              hint="Spaces, hyphens & case ignored. Sample repeats: KA-14-MC-4821, KA-14-P-2041."
              className="min-h-[44px] font-mono"
            />
            <Select
              label="Vehicle Type"
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value as VehicleType)}
              className="min-h-[44px]"
              options={VEHICLE_TYPES.map((vt) => ({ value: vt, label: vt }))}
            />
            <Input
              label="Make / Model"
              placeholder="e.g. Mahindra Scorpio"
              value={make}
              onChange={(e) => setMake(e.target.value)}
              className="min-h-[44px]"
            />
          </div>

          <label className="inline-flex min-h-[40px] items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowNonStandardPlate}
              onChange={(e) => {
                setAllowNonStandardPlate(e.target.checked);
                if (formErrors.vehicleNo) {
                  setFormErrors((prev) => {
                    const { vehicleNo: _cleared, ...rest } = prev;
                    return rest;
                  });
                }
              }}
              className="h-4 w-4 accent-navy-800"
            />
            <span>Temporary / non-standard plate (allow custom format)</span>
          </label>

          {/* Optional self-hosted local Tesseract.js OCR */}
          <PlateOcrPanel
            currentVehicleNo={vehicleNo}
            onApplyPlate={(plate) => {
              setVehicleNo(plate);
              if (formErrors.vehicleNo) {
                setFormErrors((prev) => {
                  const { vehicleNo: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
            onReviewRecorded={(rev) => setOcrReviews((prev) => [...prev, rev])}
          />

          {/* Intelligent Active Journey Lookup, Discrepancy Alert & Unresolved Incidents */}
          <JourneyLookupPanel
            intelligence={journeyIntel}
            currentCheckpostId={checkPostId}
            checkPosts={checkPosts}
            graceMinutes={journeyGraceMinutes}
            journeyMode={journeyMode}
            onModeChange={(nextMode) => {
              setJourneyMode(nextMode);
              if (nextMode === 'update_route' && activeJourney) {
                setDestination((prev) => prev || activeJourney.declaredDestination);
                setExpectedNextCheckpostId(
                  (prev) => prev || (activeJourney.expectedNextCheckpostId ?? '')
                );
                setRouteNotes((prev) => prev || (activeJourney.routeNotes ?? ''));
              }
              setFormErrors((prev) => {
                const { routeUpdateReason: _r, journeyClosureReason: _c, ...rest } = prev;
                return rest;
              });
            }}
            discrepancyAcknowledged={discrepancyAcknowledged}
            onDiscrepancyAcknowledgedChange={(val) => {
              setDiscrepancyAcknowledged(val);
              if (formErrors.discrepancy) {
                setFormErrors((prev) => {
                  const { discrepancy: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
            driverExplanation={driverExplanation}
            onDriverExplanationChange={(val) => {
              setDriverExplanation(val);
              if (formErrors.discrepancy) {
                setFormErrors((prev) => {
                  const { discrepancy: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
            flagForSupervisoryReview={flagForSupervisoryReview}
            onFlagForSupervisoryReviewChange={(val) => {
              setFlagForSupervisoryReview(val);
              if (formErrors.discrepancy) {
                setFormErrors((prev) => {
                  const { discrepancy: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
            discrepancyError={formErrors.discrepancy}
            travelTimePreview={travelTimePreview}
            anomalyAcknowledged={anomalyAcknowledged}
            onAnomalyAcknowledgedChange={(val) => {
              setAnomalyAcknowledged(val);
              if (formErrors.anomaly) {
                setFormErrors((prev) => {
                  const { anomaly: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
            anomalyExplanationCategory={anomalyExplanationCategory}
            onAnomalyExplanationCategoryChange={(val) => {
              setAnomalyExplanationCategory(val);
              if (formErrors.anomaly) {
                setFormErrors((prev) => {
                  const { anomaly: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
            anomalyExplanationNotes={anomalyExplanationNotes}
            onAnomalyExplanationNotesChange={(val) => {
              setAnomalyExplanationNotes(val);
              if (formErrors.anomaly) {
                setFormErrors((prev) => {
                  const { anomaly: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
            anomalyReferForReview={anomalyReferForReview}
            onAnomalyReferForReviewChange={setAnomalyReferForReview}
            anomalyError={formErrors.anomaly}
          />

          {/* Instant Vehicle History Card */}
          {showVehicleHistory && (
            <div
              aria-live="polite"
              className={[
                'rounded-xl border p-4 space-y-4',
                vehicleHistory.pastIssues.length > 0
                  ? 'border-red-300 bg-red-50/60'
                  : vehicleHistory.totalInspections > 0
                    ? 'border-navy-100 bg-navy-50/70'
                    : 'border-emerald-200 bg-emerald-50/60',
              ].join(' ')}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History
                    className={[
                      'h-4 w-4 shrink-0',
                      vehicleHistory.pastIssues.length > 0
                        ? 'text-red-700'
                        : vehicleHistory.totalInspections > 0
                          ? 'text-navy-800'
                          : 'text-emerald-700',
                    ].join(' ')}
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-bold text-navy-900">
                    Vehicle History: <span className="font-mono">{vehicleHistory.normalizedVehicleNo}</span>
                  </h3>
                </div>
                {vehicleHistory.totalInspections === 0 ? (
                  <Badge variant="cleared">First recorded visit</Badge>
                ) : vehicleHistory.pastIssues.length > 0 ? (
                  <Badge variant="red">
                    {vehicleHistory.pastIssues.reduce((sum, i) => sum + i.count, 0)} past issue(s)
                  </Badge>
                ) : (
                  <Badge variant="navy">No past issues</Badge>
                )}
              </div>

              {vehicleHistory.totalInspections === 0 ? (
                <p className="text-xs text-emerald-900">
                  No previous inspections matched this vehicle number in the shared log.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border border-white/80 bg-white p-3">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Times inspected
                      </p>
                      <p className="mt-0.5 text-xl font-bold text-navy-900">
                        {vehicleHistory.totalInspections}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/80 bg-white p-3">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Check posts
                      </p>
                      <p className="mt-0.5 text-xl font-bold text-navy-900">
                        {vehicleHistory.checkPostCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-white/80 bg-white p-3">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Past issues
                      </p>
                      {vehicleHistory.pastIssues.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {vehicleHistory.pastIssues.map((issue) => (
                            <Badge key={issue.key} variant="red">
                              {issue.label} ({issue.count})
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-sm font-medium text-emerald-700">
                          None recorded
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Last {vehicleHistory.lastThreeVisits.length} visit(s)
                    </p>
                    <div className="space-y-2">
                      {vehicleHistory.lastThreeVisits.map((visit) => {
                        const meta = resultBadgeMeta(visit.inspection.result);
                        return (
                          <div
                            key={visit.inspection.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-navy-900">
                                  {visit.checkPostName}
                                </span>
                                <span className="font-mono text-slate-500">
                                  {visit.inspection.refNo}
                                </span>
                              </div>
                              <p className="text-slate-600">
                                {formatDateTime(visit.inspection.createdAt)}
                                {visit.issues.length > 0
                                  ? ` • Issues: ${visit.issues.join(', ')}`
                                  : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                              {visit.incidentId && (
                                <Link
                                  to={`/incidents/${visit.incidentId}`}
                                  className="inline-flex items-center gap-1 font-semibold text-navy-800 hover:underline"
                                >
                                  Incident
                                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </Link>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Purpose of Travel"
              placeholder="e.g. Business travel, Goods delivery, Family visit"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              className="min-h-[44px]"
            />
            <Input
              label="Destination"
              placeholder="e.g. Chitradurga"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              className="min-h-[44px]"
            />
          </div>
        </div>
      </Card>

      {/* Section 2: Driver & Passengers */}
      <Card
        id="step-driver"
        title="2. Driver and passengers"
        subtitle="Record the driver's details and any accompanying passengers."
        action={
          <Button
            variant="secondary"
            size="sm"
            className="min-h-[44px] sm:min-h-[36px]"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={handleAddPassenger}
          >
            Add passenger
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Input
              label="Driver Name"
              required
              placeholder="Full name"
              value={driverName}
              onChange={(e) => {
                setDriverName(e.target.value);
                if (formErrors.driverName) {
                  setFormErrors((prev) => {
                    const { driverName: _cleared, ...rest } = prev;
                    return rest;
                  });
                }
              }}
              error={formErrors.driverName}
              className="min-h-[44px]"
            />
            <Input
              label="Driver Phone"
              type="tel"
              placeholder="10-digit number"
              value={driverPhone}
              onChange={(e) => {
                setDriverPhone(e.target.value);
                if (formErrors.driverPhone) {
                  setFormErrors((prev) => {
                    const { driverPhone: _cleared, ...rest } = prev;
                    return rest;
                  });
                }
              }}
              error={formErrors.driverPhone}
              className="min-h-[44px]"
            />
            <Select
              label="ID Type"
              value={driverIdType}
              onChange={(e) => setDriverIdType(e.target.value)}
              className="min-h-[44px]"
              options={ID_TYPE_OPTIONS}
            />
            <Input
              label="ID Number"
              placeholder="e.g. SIM-ID-1001"
              value={driverIdNumber}
              onChange={(e) => setDriverIdNumber(e.target.value)}
              className="min-h-[44px]"
            />
          </div>

          {passengers.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200">
              <p className="text-xs font-semibold text-slate-600">
                Passengers ({passengers.length})
              </p>
              {passengers.map((passenger, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                >
                  <Input
                    label={`Passenger ${idx + 1} Name`}
                    placeholder="Full name"
                    value={passenger.name}
                    onChange={(e) =>
                      handleUpdatePassenger(idx, 'name', e.target.value)
                    }
                    className="min-h-[44px]"
                  />
                  <Input
                    label="Phone"
                    type="tel"
                    placeholder="Optional"
                    value={passenger.phone ?? ''}
                    onChange={(e) =>
                      handleUpdatePassenger(idx, 'phone', e.target.value)
                    }
                    className="min-h-[44px]"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemovePassenger(idx)}
                    aria-label={`Remove passenger ${idx + 1}`}
                    className="text-red-700 hover:bg-red-50 hover:text-red-800 min-h-[44px]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Module 3: Compact, collapsed-by-default Relevant Document Verification (optional, configurable) */}
          {ENV_CONFIG.enableRelevantDocChecks && (
            <div className="pt-2 border-t border-slate-200">
              <RelevantDocumentsPanel
                rows={docRows}
                onChange={setDocRows}
                createTrackedObjectUrl={createTrackedObjectUrl}
                revokeTrackedObjectUrl={revokeTrackedObjectUrl}
                onUploadingChange={setDocUploading}
                formVehicleNo={vehicleNo}
                onOcrReviewRecorded={(rev, obs) => {
                  setOcrReviews((prev) => [...prev, rev]);
                  if (obs.length > 0) {
                    setConsistencyObservations((prev) => [...prev, ...obs]);
                  }
                }}
              />
            </div>
          )}
        </div>
      </Card>

      {/* Section 2B: District-Wide Vehicle Journey Details (P0) */}
      <Card
        id="step-journey"
        title="3. Journey and next check post"
        subtitle={
          activeJourney
            ? `Correlated with active journey ${activeJourney.id} — choose Continue, Update, or Complete above.`
            : 'Declare expected onward checkpoint and arrival window (optional — leave blank for local trips or unknown ETA).'
        }
        action={
          !activeJourney ? (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={recordJourney}
                onChange={(e) => setRecordJourney(e.target.checked)}
                className="h-4 w-4 accent-navy-800 rounded"
              />
              <span>Track journey across checkposts</span>
            </label>
          ) : (
            <Badge variant={JOURNEY_STATUS_META[activeJourney.status].variant}>
              {journeyMode === 'complete'
                ? 'Completing journey'
                : journeyMode === 'update_route'
                  ? 'Updating route'
                  : 'Continuing journey'}
            </Badge>
          )
        }
      >
        <div className="space-y-4">

          {activeJourney && journeyMode === 'complete' ? (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="journey-closure-reason"
                className="text-xs font-semibold text-slate-800"
              >
                Journey Closure Reason <span className="text-red-700">*</span>
              </label>
              <textarea
                id="journey-closure-reason"
                rows={2}
                value={journeyClosureReason}
                onChange={(e) => {
                  setJourneyClosureReason(e.target.value);
                  if (formErrors.journeyClosureReason) {
                    setFormErrors((prev) => {
                      const { journeyClosureReason: _c, ...rest } = prev;
                      return rest;
                    });
                  }
                }}
                placeholder="e.g. Vehicle arrived at final destination checkpost; journey completed normally."
                className={[
                  'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400',
                  formErrors.journeyClosureReason
                    ? 'border-red-600 focus:border-red-700'
                    : 'border-slate-300 focus:border-navy-700',
                ].join(' ')}
              />
              {formErrors.journeyClosureReason && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {formErrors.journeyClosureReason}
                </p>
              )}
            </div>
          ) : activeJourney && journeyMode === 'continue' ? (
            <div className="space-y-2 text-xs text-slate-700">
              <p>
                Submitting this inspection records an arrival event on{' '}
                <strong className="font-mono">{activeJourney.id}</strong> while keeping the original
                declaration intact in the immutable audit log. Switch to{' '}
                <strong>Update Journey</strong> or <strong>Complete Journey</strong> above if the
                driver changed route or reached the end of their journey.
              </p>
              <Input
                label="Officer Journey Remarks (Optional)"
                placeholder="Additional movement verification notes..."
                value={journeyOfficerRemarks}
                onChange={(e) => setJourneyOfficerRemarks(e.target.value)}
                className="min-h-[44px]"
              />
            </div>
          ) : !activeJourney && !recordJourney ? (
            <p className="text-xs text-slate-600">
              Journey tracking is disabled for this inspection. Check &quot;Track journey across checkposts&quot; to record an expected arrival or destination.
            </p>
          ) : (
            <div className="space-y-4">
              {activeJourney && journeyMode === 'update_route' && (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="route-update-reason"
                    className="text-xs font-semibold text-slate-800"
                  >
                    Reason for Route / Destination Change{' '}
                    <span className="text-red-700">*</span>
                  </label>
                  <textarea
                    id="route-update-reason"
                    rows={2}
                    value={routeUpdateReason}
                    onChange={(e) => {
                      setRouteUpdateReason(e.target.value);
                      if (formErrors.routeUpdateReason) {
                        setFormErrors((prev) => {
                          const { routeUpdateReason: _r, ...rest } = prev;
                          return rest;
                        });
                      }
                    }}
                    placeholder="Original declaration is preserved in the audit log. Explain the reason for change..."
                    className={[
                      'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400',
                      formErrors.routeUpdateReason
                        ? 'border-red-600 focus:border-red-700'
                        : 'border-slate-300 focus:border-navy-700',
                    ].join(' ')}
                  />
                  {formErrors.routeUpdateReason && (
                    <p role="alert" className="text-xs font-medium text-red-700">
                      {formErrors.routeUpdateReason}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {!activeJourney && (
                  <Input
                    label="Journey Origin"
                    placeholder={
                      assignedCheckPost?.name ?? 'Starting town / yard (defaults to CP)'
                    }
                    value={journeyOrigin}
                    onChange={(e) => setJourneyOrigin(e.target.value)}
                    className="min-h-[44px]"
                  />
                )}
                <Select
                  label="Expected Next Checkpost"
                  value={expectedNextCheckpostId}
                  onChange={(e) => {
                    const nextCp = e.target.value;
                    setExpectedNextCheckpostId(nextCp);
                    setRouteLookupStatus('');
                    setDurationOverrideReason('');
                    if (!nextCp) {
                      setExpectedArrivalAt('');
                      setEstimatedDurationMinutes('');
                    } else {
                      const localEst = findLocalRouteEstimate(
                        checkPostId,
                        nextCp,
                        routeEstimates
                      );
                      if (localEst) {
                        setEstimatedDurationMinutes(
                          String(localEst.estimatedDurationMinutes)
                        );
                      } else {
                        setEstimatedDurationMinutes('');
                      }
                    }
                  }}
                  className="min-h-[44px]"
                  options={[
                    { value: '', label: 'None — terminates before another checkpost' },
                    ...checkPosts
                      .filter((cp) => cp.id !== checkPostId)
                      .map((cp) => ({
                        value: cp.id,
                        label: `${cp.name}${cp.status === 'inactive' ? ' (Inactive)' : ''}`,
                      })),
                  ]}
                  hint="Populated from the configured checkpost registry."
                />
                <Input
                  label="Est. Drive Duration (Min)"
                  type="number"
                  min="1"
                  placeholder={
                    applicableRouteEstimate
                      ? String(applicableRouteEstimate.estimatedDurationMinutes)
                      : 'No estimate — optional'
                  }
                  value={estimatedDurationMinutes}
                  onChange={(e) => applyEstimatedDurationToEta(e.target.value)}
                  error={formErrors.estimatedDurationMinutes}
                  hint="Auto-filled from cached road route; edit to override."
                  className="min-h-[44px]"
                />
                <Input
                  label="Driver-Declared Arrival (Optional)"
                  type="datetime-local"
                  value={expectedArrivalAt}
                  disabled={!expectedNextCheckpostId}
                  onChange={(e) => {
                    setExpectedArrivalAt(e.target.value);
                    if (formErrors.expectedArrivalAt) {
                      setFormErrors((prev) => {
                        const { expectedArrivalAt: _c, ...rest } = prev;
                        return rest;
                      });
                    }
                  }}
                  error={formErrors.expectedArrivalAt}
                  hint={
                    expectedNextCheckpostId
                      ? 'Preserved separately from system-calculated ETA.'
                      : 'Disabled when journey ends before another checkpost.'
                  }
                  className="min-h-[44px]"
                />
                <Input
                  label="Driver-Provided Route Notes"
                  placeholder="e.g. Direct via NH69 Sagara road"
                  value={routeNotes}
                  onChange={(e) => setRouteNotes(e.target.value)}
                  className="min-h-[44px]"
                />
                <Input
                  label="Officer Journey Remarks"
                  placeholder="Verification observations (optional)"
                  value={journeyOfficerRemarks}
                  onChange={(e) => setJourneyOfficerRemarks(e.target.value)}
                  className="min-h-[44px]"
                />
              </div>

              {/* Automatic Road Distance, Duration & System Expected Arrival Summary */}
              {expectedNextCheckpostId && (
                <div className="rounded-xl border border-navy-100 bg-navy-50/70 p-3.5 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Timer className="h-4 w-4 text-navy-700 shrink-0" aria-hidden="true" />
                      <span className="font-semibold text-navy-900">
                        Road Network Estimate ({checkPostId} → {expectedNextCheckpostId})
                      </span>
                      <Badge
                        variant={
                          applicableRouteEstimate
                            ? ROUTE_SOURCE_META[applicableRouteEstimate.source].variant
                            : 'neutral'
                        }
                        dot={false}
                      >
                        {applicableRouteEstimate
                          ? ROUTE_SOURCE_META[applicableRouteEstimate.source].label
                          : 'Estimate unavailable'}
                      </Badge>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={routeLookupLoading}
                      leftIcon={
                        routeLookupLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )
                      }
                      onClick={() => void handleRefreshRouteEstimate()}
                    >
                      {routeLookupLoading ? 'Routing…' : 'Refresh live OSRM'}
                    </Button>
                  </div>

                  {applicableRouteEstimate || effectivePlannedDuration ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                      <div>
                        <span className="text-slate-500 block">Road Distance</span>
                        <span className="font-semibold text-navy-900">
                          {applicableRouteEstimate?.roadDistanceKm !== null &&
                          applicableRouteEstimate?.roadDistanceKm !== undefined
                            ? `${applicableRouteEstimate.roadDistanceKm.toFixed(1)} km`
                            : 'Not available (no straight-line fallback)'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Est. Driving Duration</span>
                        <span className="font-semibold text-navy-900">
                          {effectivePlannedDuration
                            ? formatDurationMinutes(effectivePlannedDuration)
                            : 'Unavailable'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">System Expected Arrival</span>
                        <span className="font-semibold text-navy-900">
                          {systemCalculatedEtaIso
                            ? formatDateTime(systemCalculatedEtaIso)
                            : '—'}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-600">
                      No cached or configured road estimate exists for this checkpoint pair. Straight-line distance is never substituted. Click{' '}
                      <strong>Refresh live OSRM</strong> (coordinates only; no PII) or enter a manual duration above.
                    </p>
                  )}

                  {applicableRouteEstimate &&
                    estimatedDurationMinutes.trim() !== '' &&
                    Number(estimatedDurationMinutes) !==
                      applicableRouteEstimate.estimatedDurationMinutes && (
                      <Input
                        label="Reason for Duration Override (Optional)"
                        placeholder="e.g. Heavy monsoon traffic or road maintenance"
                        value={durationOverrideReason}
                        onChange={(e) => setDurationOverrideReason(e.target.value)}
                      />
                    )}

                  {routeLookupStatus && (
                    <p className="text-[11px] text-slate-700 bg-white/80 rounded border border-slate-200 px-2 py-1">
                      {routeLookupStatus}
                    </p>
                  )}
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Declared destination and purpose of travel are taken from step 1 (currently:{' '}
                <strong>{destination.trim() || 'Not specified'}</strong> •{' '}
                <strong>{purpose.trim() || 'Routine travel'}</strong>).
              </p>
            </div>
          )}
        </div>
      </Card>

      {/* Section 4: Cash, Goods & Remarks */}
      <Card
        id="step-cargo"
        title="4. Cash, goods and remarks"
        subtitle="Record declared cash, cargo/goods carried, and general inspection notes."
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-navy-100 bg-navy-50/60 px-3.5 py-2.5 text-xs text-navy-900">
            <p className="font-semibold">{t('inspect.module3NoteTitle')}</p>
            <p className="mt-0.5 text-slate-700">{t('inspect.module3NoteBody')}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="transport-doc-observation"
              className="text-xs font-semibold text-slate-800"
            >
              {t('inspect.transportDocObs')} ({t('common.optional')})
            </label>
            <div className="space-y-1.5">
              <textarea
                id="transport-doc-observation"
                rows={2}
                value={transportDocObservation}
                onChange={(e) => setTransportDocObservation(e.target.value)}
                placeholder={t('inspect.transportDocObsPlaceholder')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:border-navy-700"
              />
              <VoiceInput onInsert={(spoken) => setTransportDocObservation((v) => appendSpoken(v, spoken))} />
            </div>
            <p className="text-[11px] text-slate-500">{t('inspect.transportDocObsHint')}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Cash Amount (₹)"
              type="number"
              min="0"
              step="1"
              value={cashAmount}
              onChange={(e) => {
                setCashAmount(e.target.value);
                if (formErrors.cashAmount) {
                  setFormErrors((prev) => {
                    const { cashAmount: _cleared, ...rest } = prev;
                    return rest;
                  });
                }
              }}
              error={formErrors.cashAmount}
              className="min-h-[44px]"
            />
            <div className="space-y-1.5">
              <Input
                label="Cash Purpose / Source"
                placeholder="e.g. Fuel expenses, agricultural procurement"
                value={cashPurpose}
                onChange={(e) => setCashPurpose(e.target.value)}
                className="min-h-[44px]"
              />
              <VoiceInput onInsert={(spoken) => setCashPurpose((v) => appendSpoken(v, spoken))} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Input
              label="Goods Carried"
              placeholder="e.g. Personal luggage, electronics cartons, none"
              value={goods}
              onChange={(e) => setGoods(e.target.value)}
              className="min-h-[44px]"
            />
            <VoiceInput onInsert={(spoken) => setGoods((v) => appendSpoken(v, spoken))} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="inspection-remarks"
              className="text-xs font-semibold text-slate-800"
            >
              General Remarks
            </label>
            <div className="space-y-1.5">
              <textarea
                id="inspection-remarks"
                rows={3}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Additional inspection observations..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:border-navy-700"
              />
              <VoiceInput onInsert={(spoken) => setRemarks((v) => appendSpoken(v, spoken))} />
            </div>
          </div>
        </div>
      </Card>

      {/* Section 5: Vehicle Photos & Inspection Video */}
      <Card
        id="step-media"
        title={`5. ${t('inspect.section.evidence')}`}
        subtitle={t(isBackendMode() ? 'inspect.hashNoticeServer' : 'inspect.hashNotice')}
      >
        <div className="space-y-6">
          {/* Vehicle photos */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-navy-800" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-navy-900">
                  Vehicle Photos ({vehiclePhotos.length})
                </h3>
              </div>
              <label className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 transition-colors cursor-pointer">
                <Upload className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                {photoUploading ? 'Saving photos...' : 'Add vehicle photos'}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  disabled={photoUploading}
                  onChange={(e) => void handleVehiclePhotoFiles(e)}
                />
              </label>
            </div>
            <p className="text-[11px] text-slate-500">
              Multiple image files supported (JPG, PNG, WebP, GIF) • Max 10 MB per photo
            </p>

            {photoError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {photoError}
              </p>
            )}

            {vehiclePhotos.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {vehiclePhotos.map((photo) => (
                  <div
                    key={photo.id}
                    className="rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewModal({
                          title: `Vehicle Photo — ${photo.name}`,
                          url: photo.url,
                          mimeType: photo.mimeType,
                          size: photo.size,
                        })
                      }
                      className="aspect-video w-full overflow-hidden bg-slate-100 cursor-pointer"
                      title="Click to enlarge"
                    >
                      <img
                        src={photo.url}
                        alt={photo.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-slate-900">
                          {photo.name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatFileSize(photo.size)}
                        </p>
                        {photo.sha256 && (
                          <p className="truncate font-mono text-[9.5px] text-slate-500">
                            SHA-256: {formatShortHash(photo.sha256, 6)}
                          </p>
                        )}
                        {photo.duplicateOfRef && (
                          <p className="text-[10px] font-semibold text-amber-800">
                            {t('inspect.duplicateAttachmentAlert', { ref: photo.duplicateOfRef })}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveVehiclePhoto(photo)}
                        aria-label={`Remove ${photo.name}`}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-slate-200" />

          {/* Inspection video (1 max, 15s max, 20 MB max) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Video className="h-4 w-4 text-navy-800" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-navy-900">
                  Inspection Video {videoItem ? '(1 / 1)' : '(0 / 1)'}
                </h3>
              </div>
              <label className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 transition-colors cursor-pointer">
                <Upload className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                {videoUploading
                  ? 'Checking video...'
                  : videoItem
                    ? 'Replace video'
                    : 'Upload video'}
                <input
                  type="file"
                  accept="video/*"
                  className="sr-only"
                  disabled={videoUploading}
                  onChange={(e) => void handleVideoFile(e)}
                />
              </label>
            </div>
            <p className="text-[11px] text-slate-500">
              Maximum 1 video clip • Max 15 seconds • Max 20 MB (MP4, WebM, MOV)
            </p>

            {videoError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {videoError}
              </p>
            )}

            {videoItem && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5 max-w-md">
                <video
                  src={videoItem.url}
                  controls
                  preload="metadata"
                  className="w-full rounded-lg bg-slate-900 max-h-60"
                />
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900">
                      {videoItem.name}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {videoItem.durationSec !== undefined
                        ? `${videoItem.durationSec.toFixed(1)}s • `
                        : ''}
                      {formatFileSize(videoItem.size)}
                      {videoItem.sha256 ? ` • SHA-256: ${formatShortHash(videoItem.sha256, 8)}` : ''}
                    </p>
                    {videoItem.duplicateOfRef && (
                      <p className="text-[10.5px] font-semibold text-amber-800">
                        {t('inspect.duplicateAttachmentAlert', { ref: videoItem.duplicateOfRef })}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="min-h-[44px]"
                    leftIcon={<Trash2 className="h-3.5 w-3.5 text-red-700" />}
                    onClick={() => void handleRemoveVideo()}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-slate-200" />

          {/* PDF evidence */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-navy-800" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-navy-900">
                  PDF Evidence ({pdfFiles.length})
                </h3>
              </div>
              <label className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 transition-colors cursor-pointer">
                <Upload className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                {pdfUploading ? 'Saving PDFs...' : 'Add evidence PDF'}
                <input
                  id="evidence-pdf"
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  className="sr-only"
                  disabled={pdfUploading}
                  onChange={(e) => void handlePdfFiles(e)}
                />
              </label>
            </div>
            <p className="text-[11px] text-slate-500">
              Attach only PDFs that are evidence for this inspection • Max 10 MB per file
            </p>

            {pdfError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {pdfError}
              </p>
            )}

            {pdfFiles.length > 0 && (
              <ul className="space-y-2">
                {pdfFiles.map((pdf) => (
                  <li
                    key={pdf.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <a
                        href={pdf.url}
                        target="_blank"
                        rel="noreferrer"
                        className="block truncate text-xs font-medium text-navy-900 underline underline-offset-2"
                      >
                        {pdf.name}
                      </a>
                      <p className="text-[11px] text-slate-500">
                        {formatFileSize(pdf.size)}
                        {pdf.sha256 ? ` • SHA-256: ${formatShortHash(pdf.sha256, 8)}` : ''}
                      </p>
                      {pdf.duplicateOfRef && (
                        <p className="text-[10.5px] font-semibold text-amber-800">
                          {t('inspect.duplicateAttachmentAlert', { ref: pdf.duplicateOfRef })}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemovePdf(pdf)}
                      aria-label={`Remove ${pdf.name}`}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      {/* Section 6: Final Decision — Two Large Buttons */}
      <Card
        id="step-decision"
        title={`6. ${t('inspect.section.decision')}`}
        subtitle="Select one outcome to complete this inspection. Flagged cases remain suspected violations until confirmed by an authorized officer."
      >
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              aria-pressed={decision === 'clear'}
              onClick={() => {
                setDecision('clear');
                setFormErrors((prev) => {
                  const { decision: _d, issues: _i, issueDescription: _desc, ...rest } = prev;
                  return rest;
                });
              }}
              className={[
                'flex flex-col items-center justify-center gap-2 min-h-[104px] rounded-xl border-2 px-6 py-5 text-center transition-all cursor-pointer',
                decision === 'clear'
                  ? 'border-emerald-700 bg-emerald-600 text-white shadow-md ring-4 ring-emerald-100'
                  : 'border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100 hover:border-emerald-500',
              ].join(' ')}
            >
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
              <span className="text-lg font-bold tracking-tight">All clear</span>
            </button>

            <button
              type="button"
              aria-pressed={decision === 'problem'}
              onClick={() => {
                setDecision('problem');
                setFormErrors((prev) => {
                  const { decision: _d, ...rest } = prev;
                  return rest;
                });
              }}
              className={[
                'flex flex-col items-center justify-center gap-2 min-h-[104px] rounded-xl border-2 px-6 py-5 text-center transition-all cursor-pointer',
                decision === 'problem'
                  ? 'border-red-800 bg-red-600 text-white shadow-md ring-4 ring-red-100'
                  : 'border-red-300 bg-red-50/70 text-red-900 hover:bg-red-100 hover:border-red-500',
              ].join(' ')}
            >
              <ShieldAlert className="h-7 w-7" aria-hidden="true" />
              <span className="text-lg font-bold tracking-tight">Problem found</span>
            </button>
          </div>

          {formErrors.decision && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {formErrors.decision}
            </p>
          )}

          {/* Red branch: checkboxes + short description */}
          {decision === 'problem' && (
            <div className="rounded-xl border border-red-200 bg-red-50/50 p-4 space-y-4">
              <fieldset className="space-y-2.5">
                <legend className="text-xs font-semibold text-red-950">
                  Select issue(s) found <span className="text-red-700">*</span>
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {INCIDENT_CATEGORIES.map((issue) => {
                    const checked = selectedIssues.includes(issue.value);
                    return (
                      <label
                        key={issue.value}
                        className={[
                          'flex min-h-[44px] items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer select-none',
                          checked
                            ? 'border-red-600 bg-white text-red-900 ring-2 ring-red-100'
                            : 'border-slate-300 bg-white text-slate-800 hover:border-red-300',
                        ].join(' ')}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleIssue(issue.value)}
                          className="h-4 w-4 accent-red-600 rounded"
                        />
                        <span>{issue.label}</span>
                      </label>
                    );
                  })}
                </div>
                {formErrors.issues && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {formErrors.issues}
                  </p>
                )}
              </fieldset>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="issue-description"
                  className="text-xs font-semibold text-red-950"
                >
                  Short description <span className="text-red-700">*</span>
                </label>
                <textarea
                  id="issue-description"
                  rows={3}
                  value={issueDescription}
                  onChange={(e) => {
                    setIssueDescription(e.target.value);
                    if (formErrors.issueDescription) {
                      setFormErrors((prev) => {
                        const { issueDescription: _cleared, ...rest } = prev;
                        return rest;
                      });
                    }
                  }}
                  placeholder="Briefly describe what was found..."
                  className={[
                    'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400',
                    formErrors.issueDescription
                      ? 'border-red-600 focus:border-red-700'
                      : 'border-red-300 focus:border-red-600',
                  ].join(' ')}
                />
                {formErrors.issueDescription && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {formErrors.issueDescription}
                  </p>
                )}
              </div>

              {selectedIssues.length > 0 && (
                <div className="rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-900">
                  Will save inspection result as <strong>Suspected violation</strong> and create{' '}
                  <strong>1 linked incident</strong> under category{' '}
                  <strong>{ISSUE_LABEL_MAP.get(selectedIssues[0]) ?? selectedIssues[0]}</strong>
                  {selectedIssues.length > 1
                    ? ` (all selected issues listed in description: ${selectedIssues
                        .map((i) => ISSUE_LABEL_MAP.get(i) ?? i)
                        .join(', ')})`
                    : ''}
                  .
                </div>
              )}
            </div>
          )}

          {/* Submit bar */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <Button
              type="button"
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => {
                if (hasUnsavedContent) {
                  setDiscardModalOpen(true);
                } else {
                  void resetForm(true);
                }
              }}
              disabled={activeUploadInProgress || isSubmitting}
            >
              Reset
            </Button>
            <Button
              type="submit"
              size="lg"
              className="min-h-[48px]"
              variant={
                decision === 'clear'
                  ? 'success'
                  : decision === 'problem'
                    ? 'danger'
                    : 'primary'
              }
              disabled={activeUploadInProgress || isSubmitting}
              leftIcon={
                decision === 'clear' ? (
                  <CheckCircle2 className="h-5 w-5" />
                ) : decision === 'problem' ? (
                  <ShieldAlert className="h-5 w-5" />
                ) : (
                  <ClipboardCheck className="h-5 w-5" />
                )
              }
            >
              {isSubmitting
                ? 'Submitting...'
                : activeUploadInProgress
                  ? 'Saving media...'
                  : decision === 'clear'
                    ? 'Submit All clear'
                    : decision === 'problem'
                      ? 'Submit Problem found'
                      : 'Submit Inspection'}
            </Button>
          </div>
        </div>
      </Card>

      </div>

      <aside className="hidden xl:sticky xl:top-[4.5rem] xl:block" aria-label="Inspection summary">
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="space-y-2 bg-navy-950 px-4 py-4 text-white">
            <p className="text-xs text-slate-300">Vehicle</p>
            {normalizeVehicleNo(vehicleNo) ? (
              <PlateNumber value={vehicleNo.trim().toUpperCase()} size="lg" />
            ) : (
              <p className="font-display text-lg font-bold text-slate-400">Not entered</p>
            )}
            <p className="text-xs text-slate-300">
              {driverName.trim() || 'Driver not entered'}
              {passengers.length > 0 ? `, ${passengers.length} passenger(s)` : ''}
            </p>
          </div>

          <ol className="divide-y divide-slate-100 text-sm">
            {(
              [
                ['step-vehicle', 'Vehicle', normalizeVehicleNo(vehicleNo) ? vehicleType : 'Required', Boolean(normalizeVehicleNo(vehicleNo))],
                ['step-driver', 'Driver', driverName.trim() ? 'Named' : 'Required', Boolean(driverName.trim())],
                ['step-journey', 'Journey', recordJourney ? (expectedNextCheckpostId ? 'Next post set' : 'No next post') : 'Not tracked', !recordJourney || Boolean(expectedNextCheckpostId)],
                ['step-cargo', 'Cash', `\u20b9${(Number(cashAmount) || 0).toLocaleString('en-IN')}`, true],
                ['step-media', 'Media', `${vehiclePhotos.length} photo(s), ${videoItem ? 1 : 0} video, ${pdfFiles.length} PDF`, vehiclePhotos.length > 0],
                ['step-decision', 'Decision', decision === 'clear' ? 'All clear' : decision === 'problem' ? 'Problem found' : 'Required', Boolean(decision)],
              ] as const
            ).map(([anchor, label, value, done]) => (
              <li key={anchor}>
                <button
                  type="button"
                  onClick={() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' })}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2.5 px-4 text-left hover:bg-slate-50"
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-[2px] ${done ? 'bg-emerald-600' : 'border border-slate-400'}`}
                    aria-hidden="true"
                  />
                  <span className="font-medium text-navy-900">{label}</span>
                  <span className="ml-auto truncate text-xs text-slate-600">{value}</span>
                </button>
              </li>
            ))}
          </ol>

          <div className="border-t border-slate-200 p-3">
            <Button
              type="submit"
              fullWidth
              size="lg"
              variant={decision === 'clear' ? 'success' : decision === 'problem' ? 'danger' : 'primary'}
              disabled={activeUploadInProgress || isSubmitting}
            >
              {isSubmitting ? 'Submitting...' : activeUploadInProgress ? 'Saving media...' : 'Submit inspection'}
            </Button>
          </div>
        </div>
      </aside>
      </div>
      )}

      {/* Phone and tablet: the plate and the way to the decision stay in reach */}
      <div className="sticky bottom-14 z-[900] -mx-3 flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-3 py-2 sm:-mx-6 sm:px-6 lg:bottom-0 xl:hidden">
        <div className="min-w-0">
          {normalizeVehicleNo(vehicleNo) ? (
            <PlateNumber value={vehicleNo.trim().toUpperCase()} />
          ) : (
            <p className="text-xs text-slate-500">{t('quick.noVehicleYet')}</p>
          )}
        </div>
        <Button
          variant="primary"
          size="md"
          onClick={() => {
            const targetId = inspectionMode === 'quick' ? 'q-stage-5' : 'step-decision';
            document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        >
          {t('quick.goToDecision')}
        </Button>
      </div>

      {/* Discard draft confirmation modal */}
      <Modal
        open={discardModalOpen}
        onClose={() => setDiscardModalOpen(false)}
        title="Discard Inspection Draft?"
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => setDiscardModalOpen(false)}
            >
              Keep editing
            </Button>
            <Button
              variant="danger"
              className="min-h-[44px]"
              onClick={() => void resetForm(true)}
            >
              Yes, discard draft
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">
          This clears all unsaved entries in your device-local draft and deletes
          any unsubmitted photos, PDFs, or video attached to this draft
          from local IndexedDB storage. Previously submitted inspections are not affected.
        </p>
      </Modal>

      {/* Configurable Duplicate Inspection Review Modal */}
      <Modal
        open={Boolean(duplicateResult && duplicateResult.matches.length > 0)}
        onClose={() => setDuplicateResult(null)}
        title={
          duplicateResult?.classification === 'accidental_repeat_risk'
            ? t('dup.titleAccidental')
            : t('dup.titleSubsequent')
        }
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => setDuplicateResult(null)}
            >
              Cancel & review
            </Button>
            <Button
              variant={
                duplicateResult?.classification === 'accidental_repeat_risk'
                  ? 'danger'
                  : 'primary'
              }
              className="min-h-[44px]"
              disabled={!duplicateAckChecked}
              onClick={() => commitSubmission()}
            >
              {t('dup.confirmSubmit')}
            </Button>
          </>
        }
      >
        {duplicateResult && duplicateResult.matches.length > 0 && (
          <div className="space-y-3 text-sm text-slate-700">
            <p className="text-xs">
              <strong className="font-mono text-navy-900">
                {duplicateResult.matches[0].inspection.vehicleNo}
              </strong>{' '}
              appears in {duplicateResult.matches.length} recent record(s) at this check post
              within the configured <strong>{duplicateResult.windowMinutes}-minute</strong> window.{' '}
              {duplicateResult.classification === 'accidental_repeat_risk'
                ? 'One or more entries were recorded ≤5 minutes ago — check for accidental resubmission.'
                : 'These appear outside 5 minutes and may represent a legitimate repeat visit.'}
            </p>
            <ul className="space-y-1.5">
              {duplicateResult.matches.slice(0, 3).map((m) => (
                <li
                  key={m.inspection.id}
                  className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-0.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{m.inspection.refNo}</span>
                    <Badge variant="amber" dot={false}>
                      {m.elapsedMinutes}m ago
                    </Badge>
                  </div>
                  <p>{formatDateTime(m.inspection.createdAt)}</p>
                  <p>Result: {resultBadgeMeta(m.inspection.result).label}</p>
                </li>
              ))}
            </ul>
            <label className="flex items-start gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={duplicateAckChecked}
                onChange={(e) => setDuplicateAckChecked(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-navy-800"
              />
              <span>{t('dup.ackCheckbox')}</span>
            </label>
            <Input
              label={t('dup.remarkLabel')}
              placeholder="e.g. Returning trip from town market / separate inspection"
              value={duplicateAckRemark}
              onChange={(e) => setDuplicateAckRemark(e.target.value)}
              className="min-h-[40px] text-xs"
            />
            <p className="text-[11px] text-slate-500">
              {t('dup.neutralNote')}
            </p>
          </div>
        )}
      </Modal>

      {/* Image preview modal */}
      <Modal
        open={Boolean(previewModal)}
        onClose={() => setPreviewModal(null)}
        title={previewModal?.title}
        description={
          previewModal ? formatFileSize(previewModal.size) : undefined
        }
        size="lg"
      >
        {previewModal && (
          <div className="flex items-center justify-center bg-slate-900/5 rounded-lg p-2">
            <img
              src={previewModal.url}
              alt={previewModal.title}
              className="max-h-[70vh] w-auto rounded object-contain"
            />
          </div>
        )}
      </Modal>
    </form>

    {/* Phase 12: Operational Coordination Panel (outside inspection form to avoid nested forms) */}
    <CoordinationPanel compact />
    </div>
  );
}
