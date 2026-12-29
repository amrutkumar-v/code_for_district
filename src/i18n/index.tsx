import { isBackendMode } from '../config/env';
import { apiClient } from '../lib/apiClient';
import { useAppStore } from '../store';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { EN_MESSAGES, type TranslationKey } from './en';
import { KN_MESSAGES } from './kn';
export type { TranslationKey };
import type {
  CheckPostCategory,
  CoordMessageType,
  DocumentStatus,
  DocumentType,
  IncidentCategory,
  IncidentStatus,
  InspectionOutcome,
  JourneyStatus,
  SeizureDisposition,
  UserRole,
  VehicleType,
} from '../types';

export type AppLanguage = 'en' | 'kn';

const LANG_STORAGE_KEY = 'ecpms_lang_v1';

export function readStoredLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const val = window.localStorage.getItem(LANG_STORAGE_KEY);
    return val === 'kn' ? 'kn' : 'en';
  } catch {
    return 'en';
  }
}

export function writeStoredLanguage(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore persistence error (private browsing, quota).
  }
}

function interpolate(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  );
}

export function translate(
  lang: AppLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  const dict = lang === 'kn' ? KN_MESSAGES : EN_MESSAGES;
  const template = dict[key] ?? EN_MESSAGES[key] ?? key;
  return interpolate(template, params);
}

export interface I18nContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  toggleLang: () => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  locale: string;
  // Typed enum label helpers (never modify stored enum values or historical user text)
  roleLabel: (role: UserRole, short?: boolean) => string;
  categoryLabel: (cat: IncidentCategory) => string;
  incidentStatusLabel: (status: IncidentStatus) => string;
  resultLabel: (outcome: InspectionOutcome, short?: boolean) => string;
  journeyStatusLabel: (status: JourneyStatus) => string;
  vehicleTypeLabel: (vt: VehicleType) => string;
  checkPostCategoryLabel: (cat: CheckPostCategory) => string;
  dispositionLabel: (disp: SeizureDisposition) => string;
  coordTypeLabel: (type: CoordMessageType) => string;
  docTypeLabel: (type: DocumentType) => string;
  docStatusLabel: (status: DocumentStatus) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => readStoredLanguage());

  // BACKEND: the choice belongs to the account, so it follows the officer to another device.
  const accountId = useAppStore((s) => (isBackendMode() && s.sessionStatus === 'authenticated' ? s.currentUser?.id : undefined));

  const setLang = useCallback(
    (next: AppLanguage) => {
      setLangState(next);
      writeStoredLanguage(next);
      if (accountId) void apiClient.put('/api/users/me/preferences', { language: next }).catch(() => undefined);
    },
    [accountId]
  );

  const toggleLang = useCallback(() => setLang(lang === 'en' ? 'kn' : 'en'), [lang, setLang]);

  useEffect(() => {
    if (!accountId) return;
    void apiClient
      .get<{ language?: string }>('/api/users/me/preferences')
      .then(({ language }) => {
        if (language !== 'en' && language !== 'kn') return;
        setLangState(language);
        writeStoredLanguage(language);
      })
      .catch(() => undefined);
  }, [accountId]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  // Sync language preference across tabs in the same browser profile
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === LANG_STORAGE_KEY && (e.newValue === 'en' || e.newValue === 'kn')) {
        setLangState(e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const value = useMemo<I18nContextValue>(() => {
    const t = (key: TranslationKey, params?: Record<string, string | number>) =>
      translate(lang, key, params);
    return {
      lang,
      setLang,
      toggleLang,
      t,
      locale: lang === 'kn' ? 'kn-IN' : 'en-IN',
      roleLabel: (role, short = false) =>
        t((short ? `role.short.${role}` : `role.${role}`) as TranslationKey),
      categoryLabel: (cat) => t(`cat.${cat}` as TranslationKey),
      incidentStatusLabel: (status) =>
        t(`incidentStatus.${status}` as TranslationKey),
      resultLabel: (outcome, short = false) =>
        t(
          (short && outcome === 'suspected'
            ? 'result.suspectedShort'
            : `result.${outcome}`) as TranslationKey
        ),
      journeyStatusLabel: (status) =>
        t(`journeyStatus.${status}` as TranslationKey),
      vehicleTypeLabel: (vt) => t(`vehicleType.${vt}` as TranslationKey),
      checkPostCategoryLabel: (cat) => t(`cpCategory.${cat}` as TranslationKey),
      dispositionLabel: (disp) => t(`seizure.disp.${disp}` as TranslationKey),
      coordTypeLabel: (type) => t(`coord.type.${type}` as TranslationKey),
      docTypeLabel: (type) => t(`doc.type.${type}` as TranslationKey),
      docStatusLabel: (status) => t(`doc.status.${status}` as TranslationKey),
    };
  }, [lang, setLang, toggleLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within <I18nProvider>.');
  }
  return ctx;
}
