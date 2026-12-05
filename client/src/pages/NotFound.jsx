import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import Card from '../components/common/Card.jsx';

export default function NotFound({ returnPath = '/', returnLabel = 'Back to WolfSense' }) {
  return (
    <Card>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Page not found</h1>
      <Link to={returnPath}
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-md font-medium text-primary underline underline-offset-4 hover:text-foreground">
        <ArrowLeft aria-hidden="true" size={16} />
        {returnLabel}
      </Link>
    </Card>
  );
}
