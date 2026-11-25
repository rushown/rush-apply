import React, { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { useAuthStore, useAppStore } from './store';

// Lazy-loaded routes for code splitting
const Landing = React.lazy(() => import('./pages/Landing'));
const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const CVBuilder = React.lazy(() => import('./pages/CVBuilder'));
const ApplicationDetail = React.lazy(() => import('./pages/ApplicationDetail'));
const PrintView = React.lazy(() => import('./pages/PrintView'));

import Layout from './components/layout/Layout';
import FullPageLoader from './components/ui/FullPageLoader';
import CookieBanner from './components/ui/CookieBanner';
import ErrorBoundary from './components/ui/ErrorBoundary';

/** Gate private pages: wait for session check, then redirect anonymous users home. */
function RequireAuth({ children }: { children: React.ReactElement }) {
  const { user, ready } = useAuthStore();
  const setAuthOpen = useAppStore(s => s.setAuthOpen);
  useEffect(() => { if (ready && !user) setAuthOpen(true); }, [ready, user, setAuthOpen]);
  if (!user) return ready ? <Navigate to="/" replace /> : <FullPageLoader />;
  return children;
}

function NotFound() {
  return (
    <div className="max-w-xl mx-auto px-6 py-24 text-center">
      <p className="font-display text-5xl text-white mb-2">404</p>
      <p className="text-zinc-500 mb-6">This page doesn't exist.</p>
      <Link to="/" className="btn-primary text-sm">Browse jobs</Link>
    </div>
  );
}

export default function App() {
  const fetchProfile = useAuthStore(s => s.fetchProfile);
  const theme = useAppStore(s => s.theme);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Re-validate the session on load
  useEffect(() => { fetchProfile(); }, [fetchProfile]);

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<FullPageLoader />}>
          <Routes>
            <Route path="/print/cv" element={<RequireAuth><PrintView kind="profile" /></RequireAuth>} />
            <Route path="/print/application/:id" element={<RequireAuth><PrintView kind="application" /></RequireAuth>} />
            <Route path="/" element={<Layout />}>
              <Route index element={<Landing />} />
              <Route path="dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
              <Route path="resume" element={<RequireAuth><CVBuilder /></RequireAuth>} />
              <Route path="cv" element={<Navigate to="/resume" replace />} />
              <Route path="applications/:id" element={<RequireAuth><ApplicationDetail /></RequireAuth>} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
          <CookieBanner />
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
