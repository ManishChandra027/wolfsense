import { Activity } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function Brand({ to = '/', compact = false, onClick }) {
  return (
    <Link to={to} onClick={onClick} aria-label={to === '/' ? 'WolfSense home' : 'WolfSense overview'}
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md font-semibold ${compact ? 'w-11 justify-center' : ''}`}>
      <Activity className="shrink-0 text-primary" size={20} aria-hidden="true" />
      {!compact && <span>WolfSense</span>}
    </Link>
  );
}
