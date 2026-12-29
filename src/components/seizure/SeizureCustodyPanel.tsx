import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Plus,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select, type BadgeVariant } from '../ui';
import { formatCurrency, formatDateTime } from '../command/commandUtils';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store';
import {
  AUTHORIZATION_REQUIRED_DISPOSITIONS,
  INCIDENT_CATEGORIES,
  type Incident,
  type IncidentCategory,
  type SeizureDisposition,
  type SeizureItemRecord,
} from '../../types';
import { useEditVersion } from '../../lib/conflicts';

const DISPOSITION_BADGE_VARIANT: Record<SeizureDisposition, BadgeVariant> = {
  reported: 'neutral',
  referred_for_examination: 'amber',
  detained: 'amber',
  seized: 'red',
  released: 'cleared',
  transferred: 'navy',
};

const ALL_DISPOSITIONS: SeizureDisposition[] = [
  'reported',
  'referred_for_examination',
  'detained',
  'seized',
  'released',
  'transferred',
];

export interface SeizureCustodyPanelProps {
  incident: Incident;
}

export function SeizureCustodyPanel({ incident }: SeizureCustodyPanelProps) {
  const { t, categoryLabel, dispositionLabel } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const users = useAppStore((s) => s.users);
  const seizureItems = useAppStore((s) => s.seizureItems);
  const addSeizureItem = useAppStore((s) => s.addSeizureItem);
  const updateSeizureDisposition = useAppStore((s) => s.updateSeizureDisposition);

  const canAuthorize =
    currentUser?.role === 'supervisor' || currentUser?.role === 'admin';

  const items = useMemo(
    () =>
      seizureItems
        .filter((s) => s.incidentId === incident.id)
        .sort(
          (a, b) =>
            new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime()
        ),
    [seizureItems, incident.id]
  );

  const userNameMap = useMemo(
    () => new Map(users.map((u) => [u.id, u.name])),
    [users]
  );

  // Add item modal state
  const [addOpen, setAddOpen] = useState(false);
  const [itemCategory, setItemCategory] = useState<IncidentCategory>(incident.category);
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('items');
  const [amountOrValue, setAmountOrValue] = useState('');
  const [initialDisp, setInitialDisp] = useState<'reported' | 'referred_for_examination'>('reported');
  const [evidenceRefs, setEvidenceRefs] = useState('');
  const [location, setLocation] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [addNote, setAddNote] = useState('');
  const [addError, setAddError] = useState('');

  // Disposition / authorization modal state
  const [activeItem, setActiveItem] = useState<SeizureItemRecord | null>(null);
  useEditVersion(activeItem && `seizure_items/${activeItem.id}`);
  const [nextDisp, setNextDisp] = useState<SeizureDisposition>('referred_for_examination');
  const [actionNote, setActionNote] = useState('');
  const [actionLocation, setActionLocation] = useState('');
  const [actionRefNo, setActionRefNo] = useState('');
  const [subsequentAction, setSubsequentAction] = useState('');
  const [finalDisposition, setFinalDisposition] = useState('');
  const [closureNotes, setClosureNotes] = useState('');
  const [actionError, setActionError] = useState('');
  const [feedback, setFeedback] = useState('');

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim()) {
      setAddError('Item description is required.');
      return;
    }
    const qtyNum = Number(quantity);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setAddError('Quantity must be greater than 0.');
      return;
    }
    const valNum = amountOrValue.trim() ? Number(amountOrValue) : undefined;
    if (valNum !== undefined && (!Number.isFinite(valNum) || valNum < 0)) {
      setAddError('Reported amount/value must be 0 or higher.');
      return;
    }
    try {
      await addSeizureItem({
        incidentId: incident.id,
        itemCategory,
        description: description.trim(),
        quantity: qtyNum,
        unit: unit.trim() || 'items',
        reportedAmountOrValue: valNum,
        disposition: initialDisp,
        evidenceIds: evidenceRefs
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        custodyLocation: location.trim() || undefined,
        receiptRefNo: receiptRef.trim() || undefined,
        note: addNote.trim() || undefined,
      });
      setAddOpen(false);
      setDescription('');
      setQuantity('1');
      setAmountOrValue('');
      setEvidenceRefs('');
      setLocation('');
      setReceiptRef('');
      setAddNote('');
      setAddError('');
      setFeedback('Item observation recorded (pending human authorization).');
      window.setTimeout(() => setFeedback(''), 4500);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Unable to save item record.');
    }
  };

  const openActionModal = (item: SeizureItemRecord) => {
    setActiveItem(item);
    setNextDisp(canAuthorize ? item.disposition : 'referred_for_examination');
    setActionNote('');
    setActionLocation(item.custodyLocation ?? '');
    setActionRefNo(item.receiptRefNo ?? '');
    setSubsequentAction(item.subsequentAction ?? '');
    setFinalDisposition(item.finalDisposition ?? '');
    setClosureNotes(item.closureNotes ?? '');
    setActionError('');
  };

  const handleSaveAction = async (e: React.FormEvent, rejectAuth = false) => {
    e.preventDefault();
    if (!activeItem) return;
    if (!actionNote.trim()) {
      setActionError('Enter a note or justification for this custody/disposition record.');
      return;
    }
    const needsAuth = AUTHORIZATION_REQUIRED_DISPOSITIONS.has(nextDisp);
    if ((needsAuth || rejectAuth) && !canAuthorize) {
      setActionError(t('seizure.authRequiredNote'));
      return;
    }
    try {
      await updateSeizureDisposition({
        seizureId: activeItem.id,
        nextDisposition: nextDisp,
        note: actionNote.trim(),
        location: actionLocation.trim() || undefined,
        referenceNo: actionRefNo.trim() || undefined,
        subsequentAction: subsequentAction.trim() || undefined,
        finalDisposition: finalDisposition.trim() || undefined,
        closureNotes: closureNotes.trim() || undefined,
        authorize: canAuthorize && needsAuth && !rejectAuth,
        rejectAuthorization: rejectAuth,
      });
      setActiveItem(null);
      setActionError('');
      setFeedback(
        rejectAuth
          ? 'Authorization rejected and logged in custody history.'
          : 'Custody / disposition action recorded in timeline and audit log.'
      );
      window.setTimeout(() => setFeedback(''), 4500);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update item disposition.');
    }
  };

  const availableDispositions = canAuthorize
    ? ALL_DISPOSITIONS
    : (['reported', 'referred_for_examination'] as SeizureDisposition[]);

  return (
    <Card
      title={t('seizure.title')}
      subtitle={t('seizure.sub')}
      action={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          leftIcon={<Plus className="h-3.5 w-3.5" />}
          onClick={() => {
            setItemCategory(incident.category);
            setAddError('');
            setAddOpen(true);
          }}
        >
          {t('seizure.addBtn')}
        </Button>
      }
    >
      <div className="space-y-4">
        <div
          role="note"
          className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
          <p>{t('seizure.disclaimer')}</p>
        </div>

        {feedback && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback}</span>
          </div>
        )}

        {items.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center">
            <ClipboardList className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium text-slate-700">{t('seizure.empty')}</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const recordedName = userNameMap.get(item.recordedBy) ?? item.recordedBy;
              const authName = item.authorizedBy
                ? userNameMap.get(item.authorizedBy) ?? item.authorizedBy
                : null;
              return (
                <li
                  key={item.id}
                  className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-bold text-navy-900">
                          {item.id}
                        </span>
                        <Badge variant="navy" dot={false}>
                          {categoryLabel(item.itemCategory)}
                        </Badge>
                        <Badge variant={DISPOSITION_BADGE_VARIANT[item.disposition]}>
                          {dispositionLabel(item.disposition)}
                        </Badge>
                        {item.authorizationStatus === 'authorized' && authName ? (
                          <Badge variant="cleared" dot={false}>
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            {t('seizure.authorizedBy', { name: authName })}
                          </Badge>
                        ) : item.authorizationStatus === 'rejected' ? (
                          <Badge variant="red" dot={false}>
                            {t('seizure.rejectedAuth')}
                          </Badge>
                        ) : (
                          <Badge variant="amber" dot={false}>
                            {t('seizure.pendingAuth')}
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                        {item.description}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => openActionModal(item)}
                    >
                      {t('seizure.updateDisposition')}
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                    <div>
                      <p className="text-[10.5px] font-semibold text-slate-500">
                        {t('seizure.quantity')}
                      </p>
                      <p className="font-semibold text-slate-900">
                        {item.quantity} {item.unit}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] font-semibold text-slate-500">
                        {t('seizure.amountOrValue')}
                      </p>
                      <p className="font-semibold text-navy-900">
                        {item.reportedAmountOrValue !== undefined
                          ? formatCurrency(item.reportedAmountOrValue)
                          : '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] font-semibold text-slate-500">
                        {t('seizure.recordedBy')}
                      </p>
                      <p className="text-slate-800">
                        {recordedName} • {formatDateTime(item.recordedAt)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10.5px] font-semibold text-slate-500">
                        {t('seizure.location')}
                      </p>
                      <p className="text-slate-800">
                        {item.custodyLocation || '—'}
                        {item.receiptRefNo ? ` (${item.receiptRefNo})` : ''}
                      </p>
                    </div>
                  </div>

                  {item.evidenceIds.length > 0 && (
                    <p className="text-[11px] text-slate-700">
                      <strong>{t('seizure.evidenceRefs')}:</strong>{' '}
                      {item.evidenceIds.join(', ')}
                    </p>
                  )}

                  {(item.subsequentAction || item.finalDisposition || item.closureNotes) && (
                    <div className="space-y-0.5 text-[11px] text-slate-700 border-t border-slate-100 pt-2">
                      {item.subsequentAction && (
                        <p>
                          <strong>{t('seizure.subsequentAction')}:</strong> {item.subsequentAction}
                        </p>
                      )}
                      {item.finalDisposition && (
                        <p>
                          <strong>{t('seizure.finalDisposition')}:</strong> {item.finalDisposition}
                        </p>
                      )}
                      {item.closureNotes && (
                        <p>
                          <strong>{t('seizure.closureNotes')}:</strong> {item.closureNotes}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 border-t border-slate-100 pt-2">
                    <p className="text-[11px] font-semibold text-slate-600">
                      {t('seizure.custodyHistory', { count: item.custodyHistory.length })}
                    </p>
                    <ol className="space-y-1.5 border-l-2 border-slate-200 pl-3 ml-1">
                      {item.custodyHistory.map((ev) => (
                        <li key={ev.id} className="text-[11px] text-slate-700">
                          <span className="font-semibold text-navy-900">{ev.action}</span>{' '}
                          <span className="text-slate-500">
                            • {formatDateTime(ev.time)} •{' '}
                            {userNameMap.get(ev.actorId) ?? ev.actorId}
                          </span>
                          <p className="text-slate-600">{ev.note}</p>
                        </li>
                      ))}
                    </ol>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Add item record modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t('seizure.addBtn')}
        description={`${incident.id} — ${t('seizure.authRequiredNote')}`}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="add-seizure-form">
              {t('common.save')}
            </Button>
          </>
        }
      >
        <form id="add-seizure-form" onSubmit={handleCreateItem} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label={t('seizure.itemCategory')}
              value={itemCategory}
              onChange={(e) => setItemCategory(e.target.value as IncidentCategory)}
              options={INCIDENT_CATEGORIES.map((c) => ({
                value: c.value,
                label: categoryLabel(c.value),
              }))}
            />
            <Select
              label={t('seizure.disposition')}
              value={initialDisp}
              onChange={(e) =>
                setInitialDisp(e.target.value as 'reported' | 'referred_for_examination')
              }
              hint={t('seizure.authRequiredNote')}
              options={[
                { value: 'reported', label: dispositionLabel('reported') },
                {
                  value: 'referred_for_examination',
                  label: dispositionLabel('referred_for_examination'),
                },
              ]}
            />
            <Input
              label={t('seizure.quantity')}
              type="number"
              min="1"
              step="any"
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
            <Input
              label={t('seizure.unit')}
              required
              placeholder="e.g. bundles, cartons, litres, items"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
            <Input
              label={t('seizure.amountOrValue')}
              type="number"
              min="0"
              step="1"
              placeholder="Optional"
              value={amountOrValue}
              onChange={(e) => setAmountOrValue(e.target.value)}
            />
            <Input
              label={t('seizure.refNo')}
              placeholder="Optional receipt/observation ref"
              value={receiptRef}
              onChange={(e) => setReceiptRef(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="seizure-desc" className="text-xs font-semibold text-slate-800">
              {t('seizure.description')} *
            </label>
            <textarea
              id="seizure-desc"
              rows={2}
              required
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setAddError('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label={t('seizure.location')}
              placeholder="Optional checkpost bay / room"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
            <Input
              label={t('seizure.evidenceRefs')}
              placeholder="Comma-separated IDs or sheet refs"
              value={evidenceRefs}
              onChange={(e) => setEvidenceRefs(e.target.value)}
            />
          </div>
          <Input
            label={t('seizure.actionNote')}
            value={addNote}
            onChange={(e) => setAddNote(e.target.value)}
          />
          {addError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {addError}
            </p>
          )}
        </form>
      </Modal>

      {/* Update disposition / authorize modal */}
      <Modal
        open={Boolean(activeItem)}
        onClose={() => setActiveItem(null)}
        title={activeItem ? `${t('seizure.updateDisposition')} — ${activeItem.id}` : undefined}
        description={canAuthorize ? undefined : t('seizure.authRequiredNote')}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setActiveItem(null)}>
              {t('common.cancel')}
            </Button>
            {canAuthorize && (
              <Button
                type="button"
                variant="danger"
                leftIcon={<XCircle className="h-4 w-4" />}
                onClick={(e) => handleSaveAction(e, true)}
              >
                {t('seizure.rejectBtn')}
              </Button>
            )}
            <Button type="submit" form="update-seizure-form">
              {canAuthorize && AUTHORIZATION_REQUIRED_DISPOSITIONS.has(nextDisp)
                ? t('seizure.authorizeBtn')
                : t('common.save')}
            </Button>
          </>
        }
      >
        <form
          id="update-seizure-form"
          onSubmit={(e) => handleSaveAction(e, false)}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label={t('seizure.disposition')}
              value={nextDisp}
              onChange={(e) => setNextDisp(e.target.value as SeizureDisposition)}
              options={availableDispositions.map((d) => ({
                value: d,
                label: dispositionLabel(d),
              }))}
            />
            <Input
              label={t('seizure.refNo')}
              value={actionRefNo}
              onChange={(e) => setActionRefNo(e.target.value)}
            />
            <Input
              label={t('seizure.location')}
              value={actionLocation}
              onChange={(e) => setActionLocation(e.target.value)}
            />
            <Input
              label={t('seizure.subsequentAction')}
              value={subsequentAction}
              onChange={(e) => setSubsequentAction(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="sz-action-note" className="text-xs font-semibold text-slate-800">
              {t('seizure.actionNote')} *
            </label>
            <textarea
              id="sz-action-note"
              rows={2}
              required
              value={actionNote}
              onChange={(e) => {
                setActionNote(e.target.value);
                setActionError('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label={t('seizure.finalDisposition')}
              value={finalDisposition}
              onChange={(e) => setFinalDisposition(e.target.value)}
            />
            <Input
              label={t('seizure.closureNotes')}
              value={closureNotes}
              onChange={(e) => setClosureNotes(e.target.value)}
            />
          </div>
          {actionError && (
            <p role="alert" className="text-xs font-medium text-red-700">
              {actionError}
            </p>
          )}
        </form>
      </Modal>
    </Card>
  );
}
