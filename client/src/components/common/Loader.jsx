import { LoaderCircle } from 'lucide-react';

const sizes = { sm: 'size-4', default: 'size-5', lg: 'size-7' };

export default function Loader({ size = 'default', label = 'Loading', className = '' }) {
  return (
    <span role={label ? 'status' : undefined} className={`inline-flex shrink-0 items-center ${className}`}>
      <LoaderCircle aria-hidden="true" className={`${sizes[size]} motion-safe:animate-spin`} />
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
