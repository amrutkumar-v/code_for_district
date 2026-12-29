import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isBackendMode } from './config/env';
import { I18nProvider } from './i18n';
import { apiClient } from './lib/apiClient';
import { installBackendIntegration } from './lib/backendStore';
import { backendDataProvider } from './lib/dataProvider';
import { attachCrossTabSync, useAppStore } from './store';
import './index.css';

if (isBackendMode()) {
  installBackendIntegration();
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
      // Records first, so no screen renders an authenticated but empty workspace.
      const snapshot = await backendDataProvider.fetchWorkspaceSnapshot();
      useAppStore.getState().hydrateBackendSnapshot(snapshot);
      useAppStore.getState().setAuthenticatedUser(user, 'authenticated');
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
