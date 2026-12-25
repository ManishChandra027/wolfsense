import {
  Bell, Bot, FileText, GitBranch, HeartPulse, LayoutDashboard,
  ListTodo, Plug, Radio, Server, Settings, Shield,
} from 'lucide-react';
import { matchPath } from 'react-router-dom';

export const adminPath = '/admin';
export const adminSettingsPath = '/admin/settings';
export const adminMonitorsPath = '/admin/monitors';
export const adminUsersPath = '/admin/users';
export const dashboardPath = '/dashboard';
export const monitorsPath = '/dashboard/monitors';
export const incidentsPath = '/dashboard/incidents';
export const alertsPath = '/dashboard/alerts';
export const settingsPath = '/dashboard/settings';
export const legacyAnalyticsPath = '/dashboard/analytics';

export const navigationGroups = [
  {
    label: 'Workspace',
    items: [
      { path: dashboardPath, label: 'Overview', Icon: LayoutDashboard, status: 'available' },
      {
        path: monitorsPath, label: 'Monitors', Icon: HeartPulse, status: 'available', matchChildren: true,
      },
      { path: incidentsPath, label: 'Incidents', Icon: ListTodo, status: 'available' },
      { path: alertsPath, label: 'Alerts', Icon: Bell, status: 'available' },
      { path: adminPath, label: 'Admin Panel', Icon: Shield, status: 'available', adminOnly: true, matchChildren: true },
      { path: settingsPath, label: 'Settings', Icon: Settings, status: 'available' },
    ],
  },
  {
    label: 'Planned modules',
    items: [
      {
        path: '/dashboard/status-pages', label: 'Status Pages', Icon: Radio, status: 'planned', version: 'V3',
        description: 'Share service availability and incident updates with users.',
      },
      {
        path: '/dashboard/deployments', label: 'Deployments', Icon: GitBranch, status: 'planned', version: 'V6',
        description: 'See changes to your applications alongside availability and incident history.',
      },
      {
        path: '/dashboard/infrastructure', label: 'Infrastructure', Icon: Server, status: 'planned', version: 'V7',
        description: 'Review the health and metrics of the infrastructure behind your applications.',
      },
      {
        path: '/dashboard/logs', label: 'Logs', Icon: FileText, status: 'planned', version: 'V7',
        description: 'Investigate operational events with application logs.',
      },
      {
        path: '/dashboard/integrations', label: 'Integrations', Icon: Plug, status: 'planned',
        description: 'Connect external services as WolfSense adds support for them.',
      },
      {
        path: '/dashboard/ai-assistant', label: 'AI Assistant', Icon: Bot, status: 'planned', version: 'V8',
        description: 'Get help interpreting incident context and operational signals.',
      },
    ],
  },
];

export const dashboardItems = navigationGroups.flatMap(({ items }) => items);
export const plannedModules = dashboardItems.filter(({ status }) => status === 'planned');

export function getDashboardPageTitle(pathname) {
  if (matchPath(adminSettingsPath, pathname)) return 'Application settings';
  if (matchPath(adminMonitorsPath, pathname)) return 'Monitor management';
  if (matchPath(adminUsersPath, pathname)) return 'User management';
  if (matchPath(`${monitorsPath}/:monitorId`, pathname)) return 'Monitor details';
  return dashboardItems.find(({ path }) => matchPath(path, pathname))?.label ?? 'Page not found';
}
