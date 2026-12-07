import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import Loader from '../components/common/Loader.jsx';
import ThemeSwitcher from '../components/common/ThemeSwitcher.jsx';
import Brand from '../components/layout/Brand.jsx';

export default function AuthLayout({ children }) {
  return (
    <div className="mx-auto max-w-md px-4 pt-6 pb-14 sm:px-6 sm:pt-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Brand />
        <ThemeSwitcher compact />
      </header>
      <main className="mt-6 sm:mt-8">
        <Suspense fallback={<Loader label="Loading page" className="m-5" />}>
          {children ?? <Outlet />}
        </Suspense>
      </main>
    </div>
  );
}
