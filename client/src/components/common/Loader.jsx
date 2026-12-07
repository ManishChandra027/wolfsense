import { LoaderCircle } from 'lucide-react';

const sizes = { sm: 'size-4', default: 'size-5', lg: 'size-7' };

export default function Loader({ size = 'default', label = 'Loading', className = '' }) {
  return (
    <span role={label ? 'status' : undefined} className={`inline-flex items-center gap-2 text-sm text-secondary-foreground ${className}`}>
      <LoaderCircle aria-hidden="true" className={`${sizes[size]} motion-safe:animate-spin`} />
      {label && <span>{label}</span>}
    </span>
  );
}
