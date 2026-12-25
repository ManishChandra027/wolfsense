import { ChevronDown, Layers3, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useSelector } from 'react-redux';
import { selectIsAdmin } from '../../features/auth/authSelector.js';
import { NavLink, useLocation } from 'react-router-dom';
import Button from '../common/Button.jsx';
import Brand from './Brand.jsx';
import { dashboardPath, navigationGroups } from '../../config/navigation.js';

export function SidebarNavigation({ id, collapsed = false, onNavigate }) {
  const isAdmin = useSelector(selectIsAdmin);
  const { pathname } = useLocation();
  return (
    <nav id={id} aria-label="Dashboard" className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-2 py-3">
      {navigationGroups.map(({ label, items }) => {
        const planned = items.every(({ status }) => status === 'planned');
        const links = (
          <ul className={planned ? 'mt-1 space-y-1' : 'space-y-1'}>
            {items.filter(({ adminOnly }) => !adminOnly || isAdmin).map(({ path, label: name, Icon, status, matchChildren }) => {
              const planned = status === 'planned';
              const linkName = planned ? `${name}, planned` : name;
              return (
                <li key={path}>
                  <NavLink to={path} end={!matchChildren} onClick={onNavigate} aria-label={linkName}
                    title={collapsed ? linkName : undefined}
                    className={({ isActive }) =>
                      `flex min-h-11 items-center rounded-md ${collapsed ? 'justify-center px-1' : 'gap-2.5 px-3'} ${isActive ? 'bg-success-surface font-semibold text-success-foreground' : 'text-secondary-foreground hover:bg-control-hover hover:text-foreground'}`
                    }>
                    <Icon size={17} aria-hidden="true" className="shrink-0" />
                    {!collapsed && <span>{name}</span>}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        );
        if (planned) {
          return (
            <details key={label} className="group border-t border-border pt-2"
              open={items.some(({ path }) => path === pathname) || undefined}>
              <summary aria-label={label} title={collapsed ? label : undefined}
                className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md text-secondary-foreground hover:bg-control-hover [&::-webkit-details-marker]:hidden ${collapsed ? 'justify-center' : 'px-3'}`}>
                <Layers3 size={17} aria-hidden="true" className="shrink-0" />
                {!collapsed && <>
                  <span className="font-medium">{label}</span>
                  <ChevronDown size={14} aria-hidden="true" className="ml-auto shrink-0 group-open:rotate-180" />
                </>}
              </summary>
              {links}
            </details>
          );
        }
        return (
          <section key={label} aria-label={label}>
            {!collapsed && <h2 className="mb-1 px-3 text-xs font-medium text-muted-foreground">{label}</h2>}
            {links}
          </section>
        );
      })}
    </nav>
  );
}

export default function Sidebar({ collapsed, onToggle }) {
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';

  return (
    <aside aria-label="Sidebar"
      className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-sidebar lg:flex ${collapsed ? 'w-16' : 'w-62'}`}>
      <div className={`flex min-h-16 shrink-0 items-center border-b border-border ${collapsed ? 'justify-center' : 'px-4'}`}>
        <Brand to={dashboardPath} compact={collapsed} />
      </div>
      <SidebarNavigation id="desktop-dashboard-navigation" collapsed={collapsed} />
      <div className="border-t border-border p-2">
        <Button variant="ghost" className="w-full" aria-label={toggleLabel} title={toggleLabel}
          aria-controls="desktop-dashboard-navigation" aria-expanded={!collapsed}
          icon={collapsed ? <PanelLeftOpen /> : <PanelLeftClose />} onClick={onToggle}>
          {!collapsed && toggleLabel}
        </Button>
      </div>
    </aside>
  );
}
