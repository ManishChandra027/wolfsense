import Loader from './Loader.jsx';

const variants = {
  primary: 'border-transparent bg-primary text-primary-foreground enabled:hover:bg-primary-hover enabled:active:bg-primary-active',
  secondary: 'border-control-border bg-elevated text-foreground enabled:hover:bg-control-hover enabled:active:bg-control-active',
  outline: 'border-control-border bg-transparent text-foreground enabled:hover:bg-control-hover enabled:active:bg-control-active',
  ghost: 'border-transparent bg-transparent text-foreground enabled:hover:bg-control-hover enabled:active:bg-control-active',
  danger: 'border-transparent bg-danger text-danger-foreground enabled:hover:bg-danger-hover enabled:active:bg-danger-active',
};

const sizes = {
  sm: 'min-h-8 min-w-8 px-2.5 text-xs',
  default: 'min-h-10 min-w-10 px-3 text-sm',
  lg: 'min-h-11 min-w-11 px-4 text-sm',
};

export default function Button({
  type = 'button', variant = 'primary', size = 'default', disabled, loading, loadingText, icon,
  className = '', children, ...props
}) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || props['aria-busy']}
      className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-md border py-1.5 font-medium disabled:cursor-not-allowed disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {loading ? <Loader size="sm" label={null} /> : icon && (
        <span aria-hidden="true" className="inline-flex shrink-0 [&_svg]:size-4">{icon}</span>
      )}
      {loading && loadingText ? loadingText : children}
    </button>
  );
}
