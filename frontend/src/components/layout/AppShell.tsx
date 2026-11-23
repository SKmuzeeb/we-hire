import { useEffect, useState } from 'react'
import { cn } from '@/utils/cn'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '@/app/providers/AuthContext'
import { LoginPage } from '@/features/auth/LoginPage'
import { LoadingBlock } from '@/components/feedback/QueryState'
import { Sidebar } from './Sidebar'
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
 * (LoginPage). Signed in → show the app (sidebar, top bar and the page).
 */
export function AppShell() {
  const { me, loading } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(true)
  // A new company's admin sees the welcome screen (demo video + plans) once, after the first sign-in.
  useEffect(() => {
    if (me?.role === 'admin' && me.creditsRequired && !me.credits && firstVisit(me.tenantId)) navigate('/billing?welcome=1', { replace: true })
  }, [me, navigate])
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
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className={cn('transition-[padding] duration-200 ease-out', sidebarOpen && 'lg:pl-60')}>
        <Topbar sidebarOpen={sidebarOpen} onOpenSidebar={() => setSidebarOpen(true)} />
        <main id="main" className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
