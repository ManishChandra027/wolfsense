export default function Card({ className = '', children, compact = false, ...props }) {
  return (
    <div {...props} className={`rounded-lg border border-border bg-surface ${compact ? 'p-3 sm:p-4' : 'p-5 sm:p-6'} ${className}`}>
      {children}
    </div>
  );
}
