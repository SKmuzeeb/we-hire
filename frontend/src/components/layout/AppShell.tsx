import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/app/providers/AuthContext'
import { LoginPage } from '@/features/auth/LoginPage'
import { LoadingBlock } from '@/components/feedback/QueryState'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

/**
 * The gate in front of every company screen.
 * Still checking the session → show a loading box. Nobody signed in → show the sign-in screen
 * (LoginPage). Signed in → show the app (sidebar, top bar and the page).
 */
export function AppShell() {
  const { me, loading } = useAuth()
  const { pathname } = useLocation()
  if (loading) return <div className="mx-auto max-w-xl p-10"><LoadingBlock /></div>
  if (!me) return <LoginPage />
  // Send each user to their side of the app: the product admin only has cross-company views; company users never see them.
  const onPlatform = pathname === '/platform' || pathname.startsWith('/platform/')
  if (me.role === 'platform_admin' && !onPlatform) return <Navigate to="/platform" replace />
  if (me.role !== 'platform_admin' && onPlatform) return <Navigate to="/" replace />
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <Sidebar />
      <div className="lg:pl-60">
        <Topbar />
        <main id="main" className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
