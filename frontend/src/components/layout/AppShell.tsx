import { useEffect } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '@/app/providers/AuthContext'
import { LoginPage } from '@/features/auth/LoginPage'
import { LoadingBlock } from '@/components/feedback/QueryState'
import { Topbar } from './Topbar'

const welcomedKey = (tenantId: string) => `vivaxai.welcomed.${tenantId}`
/** True only the first time it is asked for this company in this browser. */
function firstVisit(tenantId: string): boolean {
  try {
    if (localStorage.getItem(welcomedKey(tenantId))) return false
    localStorage.setItem(welcomedKey(tenantId), '1')
    return true
  } catch {
    return false
  }
}

/**
 * The gate in front of every company screen.
 * Still checking the session → show a loading box. Nobody signed in → show the sign-in screen
 * (LoginPage). Signed in → show the app (top navigation and the page).
 */
export function AppShell() {
  const { me, loading } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  // A new company's admin sees the welcome screen (demo video + plans) once, after the first sign-in.
  useEffect(() => {
    if (pathname === '/' && me?.role === 'admin' && me.creditsRequired && !me.credits && firstVisit(me.tenantId)) {
      navigate('/billing?welcome=1', { replace: true })
    }
  }, [me, navigate, pathname])
  if (loading) return <div className="mx-auto max-w-xl p-10"><LoadingBlock /></div>
  if (!me) return <LoginPage />
  // Send each user to their side of the app: the product admin only has cross-company views; company users never see them.
  const onPlatform = pathname === '/platform' || pathname.startsWith('/platform/') || pathname === '/sales'
  if (me.role === 'platform_admin' && !onPlatform) return <Navigate to="/platform" replace />
  if (me.role !== 'platform_admin' && onPlatform) return <Navigate to="/" replace />
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <Topbar />
      <main id="main" className="mx-auto w-full max-w-[1320px] px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
        <Outlet />
      </main>
    </div>
  )
}
