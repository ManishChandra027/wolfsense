import { useEffect, useId, useRef } from 'react';

export default function MonitorDialog({ title, children, busy, onCancel }) {
  const titleId = useId();
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected && !opener.matches(':disabled')) opener.focus();
      else document.querySelector('[data-monitor-heading]')?.focus();
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-auto rounded-lg border border-border bg-surface p-4 text-foreground backdrop:bg-black/50 sm:p-6">
      <h2 id={titleId} className="mb-4 text-xl font-semibold">{title}</h2>
      {children}
    </dialog>
  );
}
