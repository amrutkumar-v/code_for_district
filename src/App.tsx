import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AppLayout } from './components/layout/AppLayout';
import { ProtectedRoute } from './components/layout/ProtectedRoute';
import { ROLE_HOME, ROUTE_ACCESS } from './config/routes';
import { useI18n } from './i18n';
import { useAppStore } from './store';

// Route-level lazy loading keeps initial login/shell payload light while
// preserving Tesseract.js lazy loading inside PlateOcrPanel.
const LoginPage = lazy(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const MapPage = lazy(() =>
  import('./pages/MapPage').then((m) => ({ default: m.MapPage }))
);
const IncidentsPage = lazy(() =>
  import('./pages/IncidentsPage').then((m) => ({ default: m.IncidentsPage }))
);
const IncidentDetailPage = lazy(() =>
  import('./pages/IncidentDetailPage').then((m) => ({ default: m.IncidentDetailPage }))
);
const BriefingPage = lazy(() =>
  import('./pages/BriefingPage').then((m) => ({ default: m.BriefingPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const InspectPage = lazy(() =>
  import('./pages/InspectPage').then((m) => ({ default: m.InspectPage }))
);
const HistoryPage = lazy(() =>
  import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage }))
);
const CheckPostsPage = lazy(() =>
  import('./pages/CheckPostsPage').then((m) => ({ default: m.CheckPostsPage }))
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }))
);

function RouteLoader({ fullScreen = false }: { fullScreen?: boolean }) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        fullScreen
          ? 'min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50 text-navy-900'
          : 'min-h-[40vh] flex flex-col items-center justify-center gap-3 text-navy-900'
      }
    >
      <Loader2 className="h-6 w-6 animate-spin text-navy-700" aria-hidden="true" />
      <p className="text-sm font-medium text-slate-600">{t('app.loading')}</p>
    </div>
  );
}

function HomeRedirect() {
  const currentUser = useAppStore((s) => s.currentUser);
  const sessionStatus = useAppStore((s) => s.sessionStatus);
  if (!currentUser && sessionStatus === 'loading') return null;
  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={ROLE_HOME[currentUser.role]} replace />;
}

export default function App() {
  return (
    <BrowserRouter useTransitions={false}>
      <Routes>
        <Route
          path="/login"
          element={
            <Suspense fallback={<RouteLoader fullScreen />}>
              <LoginPage />
            </Suspense>
          }
        />

        <Route element={<AppLayout />}>
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.dashboard}>
                <Suspense fallback={<RouteLoader />}>
                  <DashboardPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/map"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.map}>
                <Suspense fallback={<RouteLoader />}>
                  <MapPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/incidents"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.incidents}>
                <Suspense fallback={<RouteLoader />}>
                  <IncidentsPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/incidents/:id"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.incidentDetail}>
                <Suspense fallback={<RouteLoader />}>
                  <IncidentDetailPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/briefing"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.briefing}>
                <Suspense fallback={<RouteLoader />}>
                  <BriefingPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/reports"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.reports}>
                <Suspense fallback={<RouteLoader />}>
                  <ReportsPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/inspect"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.inspect}>
                <Suspense fallback={<RouteLoader />}>
                  <InspectPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/history"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.history}>
                <Suspense fallback={<RouteLoader />}>
                  <HistoryPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/checkposts"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.checkposts}>
                <Suspense fallback={<RouteLoader />}>
                  <CheckPostsPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={ROUTE_ACCESS.admin}>
                <Suspense fallback={<RouteLoader />}>
                  <AdminPage />
                </Suspense>
              </ProtectedRoute>
            }
          />
        </Route>

        <Route path="/" element={<HomeRedirect />} />
        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </BrowserRouter>
  );
}
