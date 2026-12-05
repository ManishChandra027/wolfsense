export default function Input({ invalid = false, className = '', ...props }) {
  return (
    <input
      {...props}
      aria-invalid={invalid ? true : props['aria-invalid']}
      className={`h-10 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground aria-invalid:border-danger disabled:cursor-not-allowed disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground sm:text-sm ${className}`}
    />
  );
}
