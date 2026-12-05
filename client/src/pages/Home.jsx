import { Activity } from 'lucide-react';
import Card from '../components/common/Card.jsx';
import ThemeSwitcher from '../components/common/ThemeSwitcher.jsx';

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-4 pt-6 pb-16 sm:px-8 sm:pt-8">
      <div className="flex justify-end">
        <ThemeSwitcher />
      </div>
      <Card className="mt-12 sm:mt-20">
        <div className="mb-5 inline-flex size-10 items-center justify-center rounded-md bg-success-surface text-success-foreground">
          <Activity aria-hidden="true" size={20} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">WolfSense</h1>
        <p className="mt-2 text-base text-secondary-foreground">Application monitoring and DevOps platform.</p>
      </Card>
    </main>
  );
}
