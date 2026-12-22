import React, { useEffect, Component, ReactNode, ErrorInfo, lazy, Suspense } from 'react';
import { useAppStore } from './store';
import LoadingScreen from './components/LoadingScreen';
import UpdateNotice from './components/UpdateNotice';
import './lib/install'; // listens for the install offer, which comes once and early

// Signed-out visitors never download the dashboard, and signed-in ones skip the sign-in page
const SignInScreen = lazy(() => import('./components/SignInScreen'));
const MainDashboard = lazy(() =>
  import('./components/MainDashboard').then((m) => ({ default: m.MainDashboard })),
);

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Unhandled React Error:', error, errorInfo);
    this.setState({ errorInfo });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="library-paper min-h-dvh w-full grid place-items-center px-5 py-12 text-[var(--text)]" role="alert">
          <div className="w-full max-w-lg">
            <h1 className="font-display font-bold text-[44px] sm:text-[60px] leading-[.95] tracking-[-0.045em]">Something broke</h1>
            <p className="mt-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
              This page ran into an error. Reload to carry on; your documents are safe in your Google Drive.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-7 h-12 px-6 rounded-full bg-[#16150f] dark:bg-white text-white dark:text-black text-[15px] font-medium cursor-pointer active:scale-[.98] transition-transform"
            >
              Reload
            </button>
            <details className="mt-8 text-[14px] text-[var(--text-muted)]">
              <summary className="cursor-pointer">Technical details</summary>
              <pre className="mt-3 max-h-60 overflow-auto rounded-2xl bg-black/[.05] dark:bg-white/[.06] p-4 font-mono text-[12px] whitespace-pre-wrap select-text">
                {this.state.error?.stack || this.state.error?.message || 'Unknown error'}
              </pre>
            </details>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppContent() {
  const needsAuth = useAppStore((s) => s.needsAuth);
  const loadingInit = useAppStore((s) => s.loadingInit);
  const initAuth = useAppStore((s) => s.initAuth);

  useEffect(() => {
    initAuth();
  }, [initAuth]);

  if (loadingInit) {
    return <LoadingScreen />;
  }

  return (
    <Suspense fallback={<LoadingScreen />}>
      {needsAuth ? <SignInScreen /> : <MainDashboard />}
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
      <UpdateNotice />
    </ErrorBoundary>
  );
}
