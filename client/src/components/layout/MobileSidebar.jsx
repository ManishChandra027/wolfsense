import { X } from 'lucide-react';
import { dashboardPath } from '../../config/navigation.js';
import Button from '../common/Button.jsx';
import Brand from './Brand.jsx';
import { SidebarNavigation } from './Sidebar.jsx';

export default function MobileSidebar({ id, dialogRef, onClose }) {
  function dismiss() {
    dialogRef.current.close();
  }

  function navigate(event) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) dismiss();
  }

  return (
    <dialog ref={dialogRef} id={id} aria-label="Dashboard navigation"
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      className="dashboard-drawer fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 max-w-[90vw] overflow-hidden border-r border-border bg-sidebar text-foreground backdrop:bg-black/50">
      <div className="flex h-full flex-col">
        <div className="flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
          <Button variant="ghost" size="lg" icon={<X />} className="order-last"
            aria-label="Close navigation" onClick={dismiss} />
          <Brand to={dashboardPath} onClick={navigate} />
        </div>
        <SidebarNavigation onNavigate={navigate} />
      </div>
    </dialog>
  );
}
