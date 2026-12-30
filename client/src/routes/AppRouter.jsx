import { lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { adminPath, alertsPath, dashboardPath, incidentsPath, legacyAnalyticsPath, monitorsPath, plannedModules, settingsPath } from '../config/navigation.js';
import AdminLayout from '../layouts/AdminLayout.jsx';
import AuthLayout from '../layouts/AuthLayout.jsx';
import DashboardLayout from '../layouts/DashboardLayout.jsx';
import MainLayout from '../layouts/MainLayout.jsx';
import Home from '../pages/Home.jsx';
import MonitoringWorkflow from '../pages/MonitoringWorkflow.jsx';
import NotFound from '../pages/NotFound.jsx';
import AuthGuard from './AuthGuard.jsx';

const Admin = lazy(() => import('../pages/Admin.jsx'));
const AdminSettings = lazy(() => import('../pages/AdminSettings.jsx'));
const AdminMonitors = lazy(() => import('../pages/AdminMonitors.jsx'));
const AdminUsers = lazy(() => import('../pages/AdminUsers.jsx'));
const Login = lazy(() => import('../pages/Login.jsx'));
const Signup = lazy(() => import('../pages/Signup.jsx'));
const VerifyEmail = lazy(() => import('../pages/VerifyEmail.jsx'));
const ForgotPassword = lazy(() => import('../pages/ForgotPassword.jsx'));
const VerifyResetOtp = lazy(() => import('../pages/VerifyResetOtp.jsx'));
const ResetPassword = lazy(() => import('../pages/ResetPassword.jsx'));
const Dashboard = lazy(() => import('../pages/Dashboard.jsx'));
const ComingSoon = lazy(() => import('../pages/ComingSoon.jsx'));
const Monitors = lazy(() => import('../pages/Monitors.jsx'));
const Alerts = lazy(() => import('../pages/Alerts.jsx'));
const Incidents = lazy(() => import('../pages/Incidents.jsx'));
const MonitorDetails = lazy(() => import('../pages/MonitorDetails.jsx'));
const Settings = lazy(() => import('../pages/Settings.jsx'));

export default function AppRouter() {
  return (
    <Routes>
      <Route element={<MainLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/monitoring-workflow" element={<MonitoringWorkflow />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route element={<AuthLayout />}>
        <Route element={<AuthGuard access="guest" />}>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
        </Route>
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/verify-reset-otp" element={<VerifyResetOtp />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route element={<AuthGuard access="unverified" />}>
          <Route path="/verify-email" element={<VerifyEmail />} />
        </Route>
      </Route>
      <Route element={<AuthGuard access="verified" />}>
        <Route path={adminPath} element={<AdminLayout />}>
          <Route element={<Admin />}>
            <Route index element={null} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="monitors" element={<AdminMonitors />} />
            <Route path="users" element={<AdminUsers />} />
          </Route>
        </Route>
        <Route path={dashboardPath} element={<DashboardLayout />}>
          <Route path="admin" element={<Navigate to={adminPath} replace />} />
          <Route index element={<Dashboard />} />
          <Route path={monitorsPath} element={<Monitors />} />
          <Route path={alertsPath} element={<Alerts />} />
          <Route path={incidentsPath} element={<Incidents />} />
          <Route path={`${monitorsPath}/:monitorId`} element={<MonitorDetails />} />
          <Route path={settingsPath} element={<Settings />} />
          <Route path={legacyAnalyticsPath} element={<Navigate to={dashboardPath} replace />} />
          {plannedModules.map((module) => (
            <Route key={module.path} path={module.path} element={<ComingSoon module={module} />} />
          ))}
          <Route path="*" element={<NotFound returnPath={dashboardPath} returnLabel="Back to Overview" />} />
        </Route>
      </Route>
    </Routes>
  );
}
