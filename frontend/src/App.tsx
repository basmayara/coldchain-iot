import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import ProtectedRoute from "./components/ProtectedRoute";
import { AuthProvider } from "./features/auth/AuthContext";
import LoginPage from "./features/auth/LoginPage";
import Spinner from "./components/Spinner";

// Pages are code-split so the login screen loads fast.
const DashboardPage = lazy(() => import("./features/dashboard/DashboardPage"));
const IncidentsPage = lazy(() => import("./features/dashboard/IncidentsPage"));
const DeviceDetailPage = lazy(() => import("./features/devices/DeviceDetailPage"));
const DevicesPage = lazy(() => import("./features/devices/DevicesPage"));
const IncidentDetailPage = lazy(() => import("./features/incidents/IncidentDetailPage"));
const MeasurementsPage = lazy(() => import("./features/measurements/MeasurementsPage"));
const NotificationsPage = lazy(() => import("./features/notifications/NotificationsPage"));
const ReportsPage = lazy(() => import("./features/reports/ReportsPage"));
const SettingsPage = lazy(() => import("./features/settings/SettingsPage"));
const ResourcesPage = lazy(() => import("./features/resources/ResourcesPage"));
const UsersPage = lazy(() => import("./features/users/UsersPage"));

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="devices" element={<DevicesPage />} />
            <Route path="devices/:id" element={<DeviceDetailPage />} />
            <Route path="incidents" element={<IncidentsPage />} />
            <Route path="incidents/:id" element={<IncidentDetailPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="measurements" element={<MeasurementsPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="resources" element={<ResourcesPage />} />
            <Route path="users" element={<ProtectedRoute roles={["admin"]}><UsersPage /></ProtectedRoute>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
