import { Toaster } from 'sonner';
import { useTheme } from './hooks/useTheme.js';
import AppRouter from './routes/AppRouter.jsx';

export default function App() {
  const { resolvedTheme } = useTheme();

  return (
    <>
      <AppRouter />
      <Toaster
        theme={resolvedTheme}
        position="bottom-right"
        className="wolfsense-toaster"
        closeButton
        richColors
      />
    </>
  );
}
