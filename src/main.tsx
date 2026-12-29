import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isBackendMode } from './config/env';
import { apiClient } from './lib/apiClient';
import { attachCrossTabSync, useAppStore } from './store';
import './index.css';

if (isBackendMode()) {
  apiClient.onUnauthorized(() => {
    useAppStore.getState().markSessionExpired();
  });
} else {
  // Browser-local cross-tab synchronization runs strictly in DEMO mode
  attachCrossTabSync();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
