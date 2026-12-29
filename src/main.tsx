import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isBackendMode } from './config/env';
import { I18nProvider } from './i18n';
import { apiClient } from './lib/apiClient';
import { backendDataProvider } from './lib/dataProvider';
import { attachCrossTabSync, useAppStore } from './store';
import './index.css';

if (isBackendMode()) {
  apiClient.onUnauthorized(() => {
    useAppStore.getState().markSessionExpired();
  });

  // Restore cookie-backed session on page reload; fail closed on 401/error (no demo fallback).
  const store = useAppStore.getState();
  store.setSessionStatus('loading');
  backendDataProvider
    .getCurrentUser()
    .then(async (user) => {
      if (!user) {
        useAppStore.getState().setAuthenticatedUser(null, 'unauthenticated');
        return;
      }
      useAppStore.getState().setAuthenticatedUser(user, 'authenticated');
      const snapshot = await backendDataProvider.fetchWorkspaceSnapshot();
      useAppStore.getState().hydrateBackendSnapshot(snapshot);
    })
    .catch(() => {
      useAppStore.getState().setAuthenticatedUser(null, 'unauthenticated');
    });
} else {
  // Browser-local cross-tab synchronization runs strictly in DEMO mode
  attachCrossTabSync();
}

// Register non-sensitive static app-shell Service Worker in production builds only
if (import.meta.env?.PROD && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>
);
