import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-20 sm:py-28">
      <h1 className="text-4xl font-semibold tracking-tight text-neutral-950 sm:text-5xl">
        Page not found
      </h1>
      <Link
        to="/"
        className="mt-6 inline-flex items-center gap-2 rounded-sm text-neutral-800 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4"
      >
        <ArrowLeft aria-hidden="true" size={16} />
        Back to WolfSense
      </Link>
    </main>
  );
}
