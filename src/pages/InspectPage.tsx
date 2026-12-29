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
import { PlateOcrPanel } from '../components/field/PlateOcrPanel';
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
  DOCUMENT_STATUSES,
  INSPECTION_ISSUE_TYPES,
  VEHICLE_TYPES,
  type DocumentCheck,
  type DocumentStatus,
  type DocumentType,
  type CheckpostRouteEstimate,
  type Incident,
  type IncidentCategory,
  type Inspection,
  type InspectionIssueType,
  type Person,
  type TravelTimeExplanationCategory,
  type VehicleType,
} from '../types';

const FULL_PLATE_RE =
  /^(?:[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/;

const PHONE_RE = /^\+?\d{10,13}$/;

const DRAFT_STORAGE_PREFIX = 'ecpms_inspect_draft_v1:';
const DUPLICATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

const DOCUMENT_ORDER: { type: DocumentType; label: string; placeholder: string }[] = [
  { type: 'rc', label: 'RC Book', placeholder: 'e.g. KA14-RC-1024' },
  { type: 'licence', label: 'Driving Licence', placeholder: 'e.g. KA14-DL-2048' },
  { type: 'insurance', label: 'Insurance', placeholder: 'e.g. INS-2026-8841' },
  { type: 'other', label: 'Other Permit', placeholder: 'e.g. Permit / manifest ref' },
];

const DOC_LABEL_MAP = new Map<DocumentType, string>(
  DOCUMENT_ORDER.map((d) => [d.type, d.label])
);

const ISSUE_LABEL_MAP = new Map<InspectionIssueType, string>(
  INSPECTION_ISSUE_TYPES.map((i) => [i.value, i.label])
);

const DOC_STATUS_OPTIONS: { value: DocumentStatus; label: string }[] =
  DOCUMENT_STATUSES.map((status) => ({
    value: status,
    label: status.charAt(0).toUpperCase() + status.slice(1),
  }));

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
}

interface DocumentFormRow {
  type: DocumentType;
  number: string;
  expiryDate: string;
  status: DocumentStatus;
  remarks: string;
  attachments: MediaPreviewItem[];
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
  documents: {
    type: DocumentType;
    number: string;
    expiryDate: string;
    status: DocumentStatus;
    remarks: string;
    attachmentIds: string[];
  }[];
  cashAmount: string;
  cashPurpose: string;
  goods: string;
  remarks: string;
  photoIds: string[];
  videoId: string | null;
  decision: FinalDecision;
  overrideReason: string;
  selectedIssues: InspectionIssueType[];
  issueDescription: string;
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

function createInitialDocuments(): DocumentFormRow[] {
  return DOCUMENT_ORDER.map(({ type }) => ({
    type,
    number: '',
    expiryDate: '',
    status: 'verified',
    remarks: '',
    attachments: [],
  }));
}

import { formatDateTime } from '../components/command/commandUtils';

function resultBadgeMeta(result: Inspection['result']): {
  label: string;
  variant: BadgeVariant;
} {
  if (result === 'suspected') {
    return { label: 'Suspected violation', variant: 'suspected' };
  }
  if (result === 'document_issue') {
    return { label: 'Document issue', variant: 'amber' };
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
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.documents)) {
      return null;
    }
    return parsed as PersistedDraft;
  } catch {
    return null;
  }
}

function writeDraft(key: string, draft: PersistedDraft): boolean {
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
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const journeys = useAppStore((s) => s.journeys);
  const journeyEvents = useAppStore((s) => s.journeyEvents);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const journeyLegs = useAppStore((s) => s.journeyLegs);
  const routeEstimates = useAppStore((s) => s.routeEstimates);
  const journeyGraceMinutes = useAppStore((s) => s.journeyGraceMinutes);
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

  const [documents, setDocuments] = useState<DocumentFormRow[]>(createInitialDocuments);
  const [docErrors, setDocErrors] = useState<Partial<Record<DocumentType, string>>>({});
  const [docUploading, setDocUploading] = useState<Partial<Record<DocumentType, boolean>>>({});

  const [cashAmount, setCashAmount] = useState<string>('0');
  const [cashPurpose, setCashPurpose] = useState<string>('');
  const [goods, setGoods] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');

  const [vehiclePhotos, setVehiclePhotos] = useState<MediaPreviewItem[]>([]);
  const [photoError, setPhotoError] = useState<string>('');
  const [photoUploading, setPhotoUploading] = useState<boolean>(false);

  const [videoItem, setVideoItem] = useState<MediaPreviewItem | null>(null);
  const [videoError, setVideoError] = useState<string>('');
  const [videoUploading, setVideoUploading] = useState<boolean>(false);

  const [decision, setDecision] = useState<FinalDecision>(null);
  const [overrideReason, setOverrideReason] = useState<string>('');
  const [selectedIssues, setSelectedIssues] = useState<InspectionIssueType[]>([]);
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
  const [duplicateCandidate, setDuplicateCandidate] = useState<Inspection | null>(null);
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
    docFileCount: number;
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

      const hydratedDocs: DocumentFormRow[] = [];
      for (const { type } of DOCUMENT_ORDER) {
        const draftDoc = saved.documents.find((d) => d.type === type);
        const media = await hydrateMedia(draftDoc?.attachmentIds ?? []);
        totalMissing += media.missingCount;
        hydratedDocs.push({
          type,
          number: draftDoc?.number ?? '',
          expiryDate: draftDoc?.expiryDate ?? '',
          status: draftDoc?.status ?? 'verified',
          remarks: draftDoc?.remarks ?? '',
          attachments: media.items,
        });
      }

      const photoMedia = await hydrateMedia(saved.photoIds ?? []);
      totalMissing += photoMedia.missingCount;

      let restoredVideo: MediaPreviewItem | null = null;
      if (saved.videoId) {
        const vidMedia = await hydrateMedia([saved.videoId]);
        totalMissing += vidMedia.missingCount;
        restoredVideo = vidMedia.items[0] ?? null;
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
      setDocuments(hydratedDocs);
      setCashAmount(saved.cashAmount ?? '0');
      setCashPurpose(saved.cashPurpose ?? '');
      setGoods(saved.goods ?? '');
      setRemarks(saved.remarks ?? '');
      setVehiclePhotos(photoMedia.items);
      setVideoItem(restoredVideo);
      setDecision(saved.decision ?? null);
      setOverrideReason(saved.overrideReason ?? '');
      setSelectedIssues(Array.isArray(saved.selectedIssues) ? saved.selectedIssues : []);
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
    const hasDocContent = documents.some(
      (d) =>
        d.number.trim() !== '' ||
        d.expiryDate !== '' ||
        d.status !== 'verified' ||
        d.remarks.trim() !== '' ||
        d.attachments.length > 0
    );
    return (
      vehicleNo.trim() !== '' ||
      make.trim() !== '' ||
      purpose.trim() !== '' ||
      destination.trim() !== '' ||
      driverName.trim() !== '' ||
      driverPhone.trim() !== '' ||
      driverIdNumber.trim() !== '' ||
      passengers.length > 0 ||
      hasDocContent ||
      (cashAmount.trim() !== '' && cashAmount.trim() !== '0') ||
      cashPurpose.trim() !== '' ||
      goods.trim() !== '' ||
      remarks.trim() !== '' ||
      vehiclePhotos.length > 0 ||
      Boolean(videoItem) ||
      decision !== null ||
      overrideReason.trim() !== '' ||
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
    documents,
    cashAmount,
    cashPurpose,
    goods,
    remarks,
    vehiclePhotos,
    videoItem,
    decision,
    overrideReason,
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
        documents: documents.map((d) => ({
          type: d.type,
          number: d.number,
          expiryDate: d.expiryDate,
          status: d.status,
          remarks: d.remarks,
          attachmentIds: d.attachments.map((a) => a.id),
        })),
        cashAmount,
        cashPurpose,
        goods,
        remarks,
        photoIds: vehiclePhotos.map((p) => p.id),
        videoId: videoItem?.id ?? null,
        decision,
        overrideReason,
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
    documents,
    cashAmount,
    cashPurpose,
    goods,
    remarks,
    vehiclePhotos,
    videoItem,
    decision,
    overrideReason,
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

  const flaggedDocuments = useMemo(
    () => documents.filter((d) => d.status !== 'verified'),
    [documents]
  );

  const nonDocIssues = useMemo(
    () =>
      selectedIssues.filter(
        (issue): issue is IncidentCategory => issue !== 'document_issue'
      ),
    [selectedIssues]
  );

  const activeUploadInProgress =
    photoUploading ||
    videoUploading ||
    Object.values(docUploading).some(Boolean);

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

  // Handlers: Documents
  const updateDocField = <K extends keyof DocumentFormRow>(
    type: DocumentType,
    field: K,
    value: DocumentFormRow[K]
  ) => {
    setDocuments((prev) =>
      prev.map((doc) => (doc.type === type ? { ...doc, [field]: value } : doc))
    );
    if (field === 'status' && value === 'verified') {
      setFormErrors((prev) => {
        if (!prev.overrideReason) return prev;
        const { overrideReason: _cleared, ...rest } = prev;
        return rest;
      });
    }
  };

  const handleDocumentFiles = async (
    type: DocumentType,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    setDocErrors((prev) => ({ ...prev, [type]: undefined }));
    setDocUploading((prev) => ({ ...prev, [type]: true }));

    const errors: string[] = [];
    const saved: MediaPreviewItem[] = [];

    for (const file of files) {
      const validationError = validateDocumentFile(file);
      if (validationError) {
        errors.push(validationError);
        continue;
      }
      try {
        const record = await saveMediaFile(file, 'document');
        saved.push({
          id: record.id,
          name: record.name,
          mimeType: record.mimeType,
          size: record.size,
          url: createTrackedObjectUrl(record.blob),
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
      setDocuments((prev) =>
        prev.map((doc) =>
          doc.type === type
            ? { ...doc, attachments: [...doc.attachments, ...saved] }
            : doc
        )
      );
    }
    if (errors.length > 0) {
      setDocErrors((prev) => ({ ...prev, [type]: errors.join(' ') }));
    }
    setDocUploading((prev) => ({ ...prev, [type]: false }));
  };

  const handleRemoveDocumentFile = async (
    type: DocumentType,
    item: MediaPreviewItem
  ) => {
    setDocErrors((prev) => ({ ...prev, [type]: undefined }));
    try {
      await deleteMediaFile(item.id);
      revokeTrackedObjectUrl(item.url);
      setDocuments((prev) =>
        prev.map((doc) =>
          doc.type === type
            ? {
                ...doc,
                attachments: doc.attachments.filter((att) => att.id !== item.id),
              }
            : doc
        )
      );
    } catch (err) {
      setDocErrors((prev) => ({
        ...prev,
        [type]:
          err instanceof Error
            ? err.message
            : `Could not remove "${item.name}" from storage.`,
      }));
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
        saved.push({
          id: record.id,
          name: record.name,
          mimeType: record.mimeType,
          size: record.size,
          url: createTrackedObjectUrl(record.blob),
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
      const previousVideo = videoItem;
      const nextPreview: MediaPreviewItem = {
        id: record.id,
        name: record.name,
        mimeType: record.mimeType,
        size: record.size,
        url: createTrackedObjectUrl(record.blob),
        durationSec: record.durationSec,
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
  const handleToggleIssue = (issue: InspectionIssueType) => {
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
        ...documents.flatMap((d) => d.attachments.map((a) => a.id)),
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
    setDuplicateCandidate(null);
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
    setDocuments(createInitialDocuments());
    setDocErrors({});
    setDocUploading({});
    setCashAmount('0');
    setCashPurpose('');
    setGoods('');
    setRemarks('');
    setVehiclePhotos([]);
    setPhotoError('');
    setPhotoUploading(false);
    setVideoItem(null);
    setVideoError('');
    setVideoUploading(false);
    setDecision(null);
    setOverrideReason('');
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
          ? upsertRouteEstimate(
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

  const commitSubmission = () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const cleanedVehicleNo = vehicleNo.trim().toUpperCase();
      const cleanedDocuments: DocumentCheck[] = documents.map((doc) => {
        const attachmentIds = doc.attachments.map((att) => att.id);
        return {
          type: doc.type,
          number: doc.number.trim() || `${doc.type.toUpperCase()}-UNRECORDED`,
          expiryDate: doc.expiryDate || undefined,
          status: doc.status,
          remarks: doc.remarks.trim() || undefined,
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        };
      });

      const photoIds = vehiclePhotos.map((p) => p.id);
      const docFileCount = documents.reduce((sum, d) => sum + d.attachments.length, 0);
      const cleanedPassengers: Person[] = passengers
        .map((p) => ({
          name: p.name.trim(),
          phone: p.phone?.trim() || undefined,
          idType: p.idType?.trim() || undefined,
          idNumber: p.idNumber?.trim() || undefined,
        }))
        .filter((p) => p.name.length > 0);

      const numericCash = Number(cashAmount) || 0;

      let result: Inspection['result'] = 'cleared';
      let savedIssues: InspectionIssueType[] | undefined;
      let savedIssueDescription: string | undefined;
      let savedOverrideReason: string | undefined;
      let incidentPayload:
        | {
            category: IncidentCategory;
            description: string;
            evidence: string[];
            status: 'reported';
          }
        | undefined;

      if (decision === 'clear') {
        result = 'cleared';
        if (flaggedDocuments.length > 0) {
          savedOverrideReason = overrideReason.trim();
        }
      } else if (decision === 'problem') {
        savedIssues = [...selectedIssues];
        savedIssueDescription = issueDescription.trim();

        if (nonDocIssues.length === 0) {
          // Document issue alone: save inspection, no incident.
          result = 'document_issue';
        } else {
          // Any non-document issue: suspected + one linked incident.
          result = 'suspected';
          const primaryCategory = nonDocIssues[0];
          const issueLabels = savedIssues.map(
            (issue) => ISSUE_LABEL_MAP.get(issue) ?? issue
          );

          const evidence: string[] = [];
          for (const doc of documents) {
            const docLabel = DOC_LABEL_MAP.get(doc.type) ?? doc.type;
            for (const att of doc.attachments) {
              evidence.push(`${docLabel} file ID: ${att.id} (${att.name})`);
            }
          }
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

          incidentPayload = {
            category: primaryCategory,
            description: `Issues reported: ${issueLabels.join(', ')}. Vehicle ${cleanedVehicleNo}: ${savedIssueDescription}`,
            evidence,
            status: 'reported',
          };
        }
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

      const { inspection, incident, journeyOutcome } = submitInspection({
        inspection: {
          checkPostId,
          officerId: currentUser?.id ?? 'system',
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
          documents: cleanedDocuments,
          cashAmount: numericCash,
          cashPurpose: cashPurpose.trim() || undefined,
          goods: goods.trim() || 'None declared',
          photos: [],
          ...(photoIds.length > 0 ? { photoIds } : {}),
          ...(videoItem ? { videoId: videoItem.id } : {}),
          ...(savedIssues ? { issues: savedIssues } : {}),
          ...(savedIssueDescription ? { issueDescription: savedIssueDescription } : {}),
          ...(savedOverrideReason ? { overrideReason: savedOverrideReason } : {}),
          remarks: remarks.trim() || savedIssueDescription || savedOverrideReason || '',
          result,
        },
        incident: incidentPayload,
        journeyAction,
      });

      // Clear local draft on success while keeping submitted media blobs in IndexedDB
      removeDraft(storageKey);
      setDraftSavedAt(null);
      setDraftRestoredNotice('');
      setDraftWarning('');
      setDuplicateCandidate(null);

      setSavedResult({
        inspection,
        incident,
        journeyOutcome,
        docFileCount,
        photoCount: photoIds.length,
        hasVideo: Boolean(videoItem),
      });
    } catch (err) {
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
    if (!driverName.trim()) {
      errors.driverName = 'Enter the driver name.';
    }
    if (driverPhone.trim()) {
      const compactPhone = driverPhone.replace(/[\s-]+/g, '');
      if (!PHONE_RE.test(compactPhone)) {
        errors.driverPhone = 'Enter a valid 10–13 digit phone number or leave blank.';
      }
    }
    if (cashAmount.trim() !== '') {
      const parsedCash = Number(cashAmount);
      if (!Number.isFinite(parsedCash) || parsedCash < 0) {
        errors.cashAmount = 'Cash amount must be 0 or higher.';
      }
    }
    if (!decision) {
      errors.decision = 'Choose either "All clear" or "Problem found".';
    } else if (decision === 'clear' && flaggedDocuments.length > 0) {
      if (!overrideReason.trim()) {
        errors.overrideReason =
          'A reason is required to mark this vehicle All clear while documents are missing, expired, or mismatched.';
      }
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

    // Accidental duplicate guard: same vehicle at same post within 5 minutes
    const nowMs = Date.now();
    const recentDuplicate = inspections.find(
      (ins) =>
        ins.checkPostId === checkPostId &&
        normalizeVehicleNo(ins.vehicleNo) === normPlate &&
        nowMs - new Date(ins.createdAt).getTime() <= DUPLICATE_WINDOW_MS
    );

    if (recentDuplicate) {
      setDuplicateCandidate(recentDuplicate);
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
                  savedResult.inspection.result === 'cleared'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : savedResult.inspection.result === 'document_issue'
                      ? 'bg-amber-50 border-amber-200 text-amber-700'
                      : 'bg-red-50 border-red-200 text-red-700',
                ].join(' ')}
              >
                {savedResult.inspection.result === 'cleared' ? (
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
                  Document files
                </p>
                <p className="mt-1 text-lg font-bold text-navy-900">
                  {savedResult.docFileCount}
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
                  {savedResult.inspection.issues.map((issue) => (
                    <Badge
                      key={issue}
                      variant={issue === 'document_issue' ? 'amber' : 'red'}
                    >
                      {ISSUE_LABEL_MAP.get(issue) ?? issue}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {savedResult.inspection.overrideReason && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-semibold">All clear override reason</p>
                <p className="mt-0.5">{savedResult.inspection.overrideReason}</p>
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
            ) : savedResult.inspection.result === 'document_issue' ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                Saved as <strong>Document issue</strong>. No incident alert was created.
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
              <p>
                Structured inspection data is <strong>centrally synced</strong> across
                browser tabs (<code className="font-mono">localStorage</code>).
                Uploaded media files remain <strong>device-local</strong> in this
                browser&apos;s <code className="font-mono">IndexedDB</code> until a
                backend file storage API is connected.
              </p>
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
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <PageHeader
        title="New vehicle inspection"
        subtitle="Work down the seven steps. Only the vehicle number, driver name and decision are required."
        badge={
          <div className="flex flex-wrap gap-2">
            <Badge variant="amber">Simulated Document Checks</Badge>
            {draftSavedAt && (
              <Badge variant="pending" dot={false}>
                Device-local draft
              </Badge>
            )}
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
            Discard draft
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

          {/* Optional lazy-loaded Tesseract.js OCR */}
          <PlateOcrPanel
            onApplyPlate={(plate) => {
              setVehicleNo(plate);
              if (formErrors.vehicleNo) {
                setFormErrors((prev) => {
                  const { vehicleNo: _cleared, ...rest } = prev;
                  return rest;
                });
              }
            }}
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
                            <Badge
                              key={issue.key}
                              variant={issue.key === 'document_issue' ? 'amber' : 'red'}
                            >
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

                  {vehicleHistory.flaggedDocCount > 0 && (
                    <p className="text-xs text-amber-900">
                      Note: {vehicleHistory.flaggedDocCount} prior visit(s) also had a flagged document status (missing, expired, or mismatch).
                    </p>
                  )}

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

      {/* Section 3: Documents & Per-Document File Upload */}
      <Card
        id="step-documents"
        title="4. Documents (simulated checks)"
        subtitle="Verify RC, Driving Licence, Insurance, and Other Permit. Upload photos or PDFs (stored locally in IndexedDB; IDs only in shared store)."
      >
        <div className="space-y-4">
          {documents.map((doc) => {
            const meta = DOCUMENT_ORDER.find((d) => d.type === doc.type)!;
            const docErr = docErrors[doc.type];
            const isUploading = Boolean(docUploading[doc.type]);

            return (
              <div
                key={doc.type}
                className={[
                  'rounded-xl border p-4 space-y-3',
                  doc.status === 'verified'
                    ? 'border-slate-200 bg-slate-50/50'
                    : doc.status === 'missing'
                      ? 'border-red-200 bg-red-50/40'
                      : 'border-amber-200 bg-amber-50/40',
                ].join(' ')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-navy-800" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-navy-900">
                      {meta.label}
                    </h3>
                  </div>
                  <Badge variant={doc.status}>
                    {doc.status.charAt(0).toUpperCase() + doc.status.slice(1)}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  <Input
                    label="Document Number"
                    placeholder={meta.placeholder}
                    value={doc.number}
                    onChange={(e) =>
                      updateDocField(doc.type, 'number', e.target.value)
                    }
                    className="min-h-[44px]"
                  />
                  <Input
                    label="Expiry Date"
                    type="date"
                    value={doc.expiryDate}
                    onChange={(e) =>
                      updateDocField(doc.type, 'expiryDate', e.target.value)
                    }
                    className="min-h-[44px]"
                  />
                  <Select
                    label="Status"
                    value={doc.status}
                    onChange={(e) =>
                      updateDocField(
                        doc.type,
                        'status',
                        e.target.value as DocumentStatus
                      )
                    }
                    className="min-h-[44px]"
                    options={DOC_STATUS_OPTIONS}
                  />
                  <Input
                    label="Remarks"
                    placeholder="Optional note"
                    value={doc.remarks}
                    onChange={(e) =>
                      updateDocField(doc.type, 'remarks', e.target.value)
                    }
                    className="min-h-[44px]"
                  />
                </div>

                {/* Upload control & previews */}
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 transition-colors cursor-pointer">
                      <Upload className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                      {isUploading ? 'Saving file...' : `Upload ${meta.label} photo / PDF`}
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        multiple
                        className="sr-only"
                        disabled={isUploading}
                        onChange={(e) => void handleDocumentFiles(doc.type, e)}
                      />
                    </label>
                    <span className="text-[11px] text-slate-500">
                      JPG, PNG, WebP, or PDF • Max 10 MB per file
                    </span>
                  </div>

                  {docErr && (
                    <p role="alert" className="text-xs font-medium text-red-700">
                      {docErr}
                    </p>
                  )}

                  {doc.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2.5 pt-1">
                      {doc.attachments.map((att) => {
                        const isImage = att.mimeType.startsWith('image/');
                        return (
                          <div
                            key={att.id}
                            className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white p-2 max-w-full"
                          >
                            {isImage ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewModal({
                                    title: `${meta.label} — ${att.name}`,
                                    url: att.url,
                                    mimeType: att.mimeType,
                                    size: att.size,
                                  })
                                }
                                className="h-12 w-12 shrink-0 overflow-hidden rounded border border-slate-200 cursor-pointer"
                                title="Click to preview"
                              >
                                <img
                                  src={att.url}
                                  alt={att.name}
                                  className="h-full w-full object-cover"
                                />
                              </button>
                            ) : (
                              <a
                                href={att.url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-50 text-navy-700 hover:bg-slate-100"
                                title="Open file"
                              >
                                <FileText className="h-5 w-5" aria-hidden="true" />
                              </a>
                            )}
                            <div className="min-w-0 max-w-[180px]">
                              <p className="truncate text-xs font-medium text-slate-900">
                                {att.name}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {formatFileSize(att.size)}
                              </p>
                              {!isImage && (
                                <a
                                  href={att.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-navy-700 hover:underline"
                                >
                                  Open PDF
                                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleRemoveDocumentFile(doc.type, att)}
                              aria-label={`Remove ${att.name}`}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-md p-1 text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Section 4: Cash, Goods & Remarks */}
      <Card
        id="step-cargo"
        title="5. Cash, goods and remarks"
        subtitle="Record declared cash, cargo/goods carried, and general inspection notes."
      >
        <div className="space-y-4">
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
            <Input
              label="Cash Purpose / Source"
              placeholder="e.g. Fuel expenses, agricultural procurement"
              value={cashPurpose}
              onChange={(e) => setCashPurpose(e.target.value)}
              className="min-h-[44px]"
            />
          </div>
          <Input
            label="Goods Carried"
            placeholder="e.g. Personal luggage, electronics cartons, none"
            value={goods}
            onChange={(e) => setGoods(e.target.value)}
            className="min-h-[44px]"
          />
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="inspection-remarks"
              className="text-xs font-semibold text-slate-800"
            >
              General Remarks
            </label>
            <textarea
              id="inspection-remarks"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Additional inspection observations..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:border-navy-700"
            />
          </div>
        </div>
      </Card>

      {/* Section 5: Vehicle Photos & Inspection Video */}
      <Card
        id="step-media"
        title="6. Photos and video"
        subtitle="Media is stored locally in IndexedDB on this device; only file IDs are saved in the shared store."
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
                    </p>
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
        </div>
      </Card>

      {/* Section 6: Final Decision — Two Large Buttons */}
      <Card
        id="step-decision"
        title="7. Decision"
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
                  const { decision: _d, overrideReason: _r, ...rest } = prev;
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

          {/* Green branch: override reason required if a doc is flagged */}
          {decision === 'clear' && flaggedDocuments.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="h-5 w-5 shrink-0 text-amber-700 mt-0.5"
                  aria-hidden="true"
                />
                <div className="text-sm text-amber-950">
                  <p className="font-semibold">
                    Warning: One or more documents are flagged
                  </p>
                  <p className="mt-0.5 text-xs text-amber-900">
                    {flaggedDocuments
                      .map(
                        (d) =>
                          `${DOC_LABEL_MAP.get(d.type) ?? d.type} (${d.status})`
                      )
                      .join(', ')}
                    . Provide a reason before marking this inspection All clear.
                  </p>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="override-reason"
                  className="text-xs font-semibold text-amber-950"
                >
                  Reason for clearing <span className="text-red-700">*</span>
                </label>
                <textarea
                  id="override-reason"
                  rows={2}
                  value={overrideReason}
                  onChange={(e) => {
                    setOverrideReason(e.target.value);
                    if (formErrors.overrideReason) {
                      setFormErrors((prev) => {
                        const { overrideReason: _cleared, ...rest } = prev;
                        return rest;
                      });
                    }
                  }}
                  placeholder="Explain why the vehicle is cleared despite flagged document(s)..."
                  className={[
                    'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400',
                    formErrors.overrideReason
                      ? 'border-red-600 focus:border-red-700'
                      : 'border-amber-300 focus:border-amber-600',
                  ].join(' ')}
                />
                {formErrors.overrideReason && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {formErrors.overrideReason}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Red branch: checkboxes + short description */}
          {decision === 'problem' && (
            <div className="rounded-xl border border-red-200 bg-red-50/50 p-4 space-y-4">
              <fieldset className="space-y-2.5">
                <legend className="text-xs font-semibold text-red-950">
                  Select issue(s) found <span className="text-red-700">*</span>
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {INSPECTION_ISSUE_TYPES.map((issue) => {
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
                <div
                  className={[
                    'rounded-lg border px-3 py-2 text-xs font-medium',
                    nonDocIssues.length === 0
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-red-300 bg-white text-red-900',
                  ].join(' ')}
                >
                  {nonDocIssues.length === 0 ? (
                    <>
                      Will save inspection result as <strong>Document issue</strong> — no incident will be created.
                    </>
                  ) : (
                    <>
                      Will save inspection result as <strong>Suspected violation</strong> and create{' '}
                      <strong>1 linked incident</strong> under category{' '}
                      <strong>{ISSUE_LABEL_MAP.get(nonDocIssues[0]) ?? nonDocIssues[0]}</strong>
                      {selectedIssues.length > 1
                        ? ` (all selected issues listed in description: ${selectedIssues
                            .map((i) => ISSUE_LABEL_MAP.get(i) ?? i)
                            .join(', ')})`
                        : ''}
                      .
                    </>
                  )}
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
                ['step-documents', 'Documents', flaggedDocuments.length ? `${flaggedDocuments.length} flagged` : 'None flagged', flaggedDocuments.length === 0],
                ['step-cargo', 'Cash', `\u20b9${(Number(cashAmount) || 0).toLocaleString('en-IN')}`, true],
                ['step-media', 'Media', `${vehiclePhotos.length} photo(s), ${videoItem ? 1 : 0} video`, vehiclePhotos.length > 0],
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

      {/* Phone and tablet: the plate and the way to the decision stay in reach */}
      <div className="sticky bottom-14 z-[900] -mx-3 flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-3 py-2 sm:-mx-6 sm:px-6 lg:bottom-0 xl:hidden">
        <div className="min-w-0">
          {normalizeVehicleNo(vehicleNo) ? (
            <PlateNumber value={vehicleNo.trim().toUpperCase()} />
          ) : (
            <p className="text-xs text-slate-500">No vehicle number yet</p>
          )}
        </div>
        <Button
          variant="primary"
          size="md"
          onClick={() => document.getElementById('step-decision')?.scrollIntoView({ block: 'start' })}
        >
          Go to decision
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
          any unsubmitted photos, document files, or video attached to this draft
          from local IndexedDB storage. Previously submitted inspections are not affected.
        </p>
      </Modal>

      {/* Duplicate submission warning modal */}
      <Modal
        open={Boolean(duplicateCandidate)}
        onClose={() => setDuplicateCandidate(null)}
        title="Possible Duplicate Inspection"
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => setDuplicateCandidate(null)}
            >
              Cancel & review
            </Button>
            <Button
              variant="danger"
              className="min-h-[44px]"
              onClick={() => commitSubmission()}
            >
              Submit anyway
            </Button>
          </>
        }
      >
        {duplicateCandidate && (
          <div className="space-y-2.5 text-sm text-slate-700">
            <p>
              <strong className="font-mono text-navy-900">
                {duplicateCandidate.vehicleNo}
              </strong>{' '}
              was already recorded at this check post within the last 5 minutes:
            </p>
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <p className="font-mono font-semibold">{duplicateCandidate.refNo}</p>
              <p>{formatDateTime(duplicateCandidate.createdAt)}</p>
              <p>Result: {resultBadgeMeta(duplicateCandidate.result).label}</p>
            </div>
            <p className="text-xs text-slate-600">
              Confirm only if this is a separate physical re-inspection.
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
  );
}
