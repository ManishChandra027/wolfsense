import {
  Bell, Bot, ChartNoAxesCombined, FileText, GitBranch, HeartPulse, LayoutDashboard,
  ListTodo, Plug, Radio, Server, Settings,
} from 'lucide-react';
import { matchPath } from 'react-router-dom';

export const dashboardPath = '/dashboard';
export const monitorsPath = '/dashboard/monitors';
export const settingsPath = '/dashboard/settings';

export const navigationGroups = [
  {
    label: 'Workspace',
    items: [
      { path: dashboardPath, label: 'Overview', Icon: LayoutDashboard, status: 'available' },
      {
        path: monitorsPath, label: 'Monitors', Icon: HeartPulse, status: 'available', matchChildren: true,
      },
      {
        path: '/dashboard/analytics', label: 'Analytics', Icon: ChartNoAxesCombined, status: 'planned', version: 'V1',
        description: 'Review uptime and response-time trends from recorded checks.',
      },
    ],
  },
  {
    label: 'Platform',
    items: [
      {
        path: '/dashboard/incidents', label: 'Incidents', Icon: ListTodo, status: 'planned', version: 'V3',
        description: 'Track outages and review the timeline of each incident.',
      },
      {
        path: '/dashboard/alerts', label: 'Alerts', Icon: Bell, status: 'planned', version: 'V3',
        description: 'Configure how your team hears about outages and recoveries.',
      },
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
  {
    label: 'Preferences',
    items: [
      {
        path: settingsPath, label: 'Settings', Icon: Settings, status: 'planned', version: 'V1',
        description: 'Manage your profile and account security settings.',
      },
    ],
  },
];

export const dashboardItems = navigationGroups.flatMap(({ items }) => items);
export const plannedModules = dashboardItems.filter(({ status }) => status === 'planned');

export function getDashboardPageTitle(pathname) {
  if (matchPath(`${monitorsPath}/:monitorId`, pathname)) return 'Monitor details';
  return dashboardItems.find(({ path }) => matchPath(path, pathname))?.label ?? 'Page not found';
}
