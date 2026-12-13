import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { lazy, Suspense } from 'react'
import { PixelLoader } from './loader/PixelLoader'

// Each page loads when it's first needed: someone opening a download link never fetches the upload page,
// the email animation or the sign-in code.
const UploadPage = lazy(() => import('./pages/UploadPage').then((m) => ({ default: m.UploadPage })))
const CreatedPage = lazy(() => import('./pages/CreatedPage').then((m) => ({ default: m.CreatedPage })))
const RecentPage = lazy(() => import('./pages/RecentPage').then((m) => ({ default: m.RecentPage })))
const DownloadPage = lazy(() => import('./pages/DownloadPage').then((m) => ({ default: m.DownloadPage })))
const DevicesPage = lazy(() => import('./pages/DevicesPage').then((m) => ({ default: m.DevicesPage })))
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })))
const OwnerPage = lazy(() => import('./pages/OwnerPage').then((m) => ({ default: m.OwnerPage })))
const OpenLinkPage = lazy(() => import('./pages/OpenLinkPage').then((m) => ({ default: m.OpenLinkPage })))
const pageLoading = <main className="page narrow"><PixelLoader /></main>
const page = (el: React.ReactNode) => <Suspense fallback={pageLoading}>{el}</Suspense>
import { AuthProvider } from './lib/auth'
import { RequireSignIn } from './components/RequireSignIn'
import { EMBED } from './lib/config'
import './styles.css'
import { useEffect } from 'react'
import { currentSplashMs, splashRemaining } from './loader/splash'

/**
 * Takes the first loading screen away once the app is ready *and* the animation has had its moment (see splash.ts).
 * The app itself is already drawn underneath, hidden, so it appears the instant the screen goes.
 */
function BootCleanup() {
  useEffect(() => {
    const wait = splashRemaining(currentSplashMs(EMBED), performance.now())
    const id = setTimeout(() => document.getElementById('boot')?.remove(), wait)
    return () => clearTimeout(id)
  }, [])
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BootCleanup />
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route element={<Layout />}>
            {/* Recipients open a link without signing in */}
            <Route path="/d/:token" element={page(<DownloadPage />)} />
            <Route path="/open" element={page(<OpenLinkPage />)} />
            {/* The owner's way in */}
            <Route path="/owner" element={page(<OwnerPage />)} />
            {/* The sender's pages */}
            <Route element={<RequireSignIn />}>
              <Route path="/" element={page(<UploadPage />)} />
              <Route path="/created/:token" element={page(<CreatedPage />)} />
              <Route path="/recent" element={page(<RecentPage />)} />
              <Route path="/devices" element={page(<DevicesPage />)} />
              <Route path="/notifications" element={page(<NotificationsPage />)} />
              <Route path="*" element={page(<UploadPage />)} />
            </Route>
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)

// Lets the installed app open offline and load fast. Production builds only, and never inside an embed.
if ('serviceWorker' in navigator && import.meta.env.PROD && !EMBED) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* no service worker (private mode, blocked): the site works exactly as before */
    })
  })
}
