import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import Loader from '../components/common/Loader.jsx';
import Brand from '../components/layout/Brand.jsx';

export default function AuthLayout({ children }) {
  return (
    <div className="auth-layout grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[44%_1fr] lg:grid-rows-1">
      <header className="relative isolate flex h-[clamp(3.5rem,calc(100dvh-35rem),8rem)] flex-col justify-center overflow-hidden bg-[#021411] px-6 text-white sm:px-12 lg:sticky lg:top-0 lg:h-dvh lg:justify-start lg:px-[4vw] lg:py-[5vh]">
        <img src="/wolf-aurora.jpg" alt="" fetchPriority="high"
          className="absolute inset-0 -z-20 size-full object-cover object-[center_49%] lg:object-[center_44%]" />
        <div className="absolute inset-0 -z-10 bg-black/30 bg-linear-to-r from-black/80 via-black/30 to-transparent lg:bg-linear-to-b lg:from-black/50 lg:via-transparent" />
        <div className="text-xl tracking-tight [&_svg]:size-7 [&_svg]:text-emerald-400">
          <Brand />
        </div>
        <div className="mt-[6vh] hidden lg:block">
          <p className="text-[clamp(2.5rem,3.7vw,4.75rem)] leading-[1.06] font-semibold tracking-tight">
            Keep watch.<br /><span className="text-emerald-300">Stay ahead.</span>
          </p>
          <p className="mt-5 max-w-sm text-base leading-relaxed text-white/90">
            Track uptime and response times across your websites and APIs.
          </p>
        </div>
      </header>
      <main className="flex min-w-0 items-center justify-center px-4 py-3 sm:px-8">
        <div className="w-full min-w-0 max-w-[29rem]">
          <Suspense fallback={<Loader label="Loading page" className="m-5" />}>
            {children ?? <Outlet />}
          </Suspense>
        </div>
      </main>
    </div>
  );
}
