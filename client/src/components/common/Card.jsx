export default function Card({ className = '', children, ...props }) {
  return (
    <div {...props} className={`rounded-lg border border-border bg-surface p-5 sm:p-6 ${className}`}>
      {children}
    </div>
  );
}
