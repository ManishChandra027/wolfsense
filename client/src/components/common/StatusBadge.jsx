const variants = {
  success: 'bg-success-surface text-success-foreground',
  danger: 'bg-error-surface text-error-foreground',
  warning: 'bg-warning-surface text-warning-foreground',
  info: 'bg-info-surface text-info-foreground',
  neutral: 'bg-elevated text-secondary-foreground',
};

export default function StatusBadge({ variant = 'neutral', className = '', children, ...props }) {
  const label = (typeof children === 'string' && children.trim()) || props['aria-label'];
  if (!label) return null;

  return (
    <span {...props} className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${variants[variant]} ${className}`}>
      {label}
    </span>
  );
}
