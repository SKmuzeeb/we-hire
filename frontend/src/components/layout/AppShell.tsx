import { Outlet } from 'react-router-dom'
import { useAuth } from '@/app/providers/AuthContext'
import { LoginPage } from '@/features/auth/LoginPage'
import { LoadingBlock } from '@/components/feedback/QueryState'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

/** Recruiter workspace. Requires a signed-in staff user. */
export function AppShell() {
  const { me, loading } = useAuth()
  if (loading) return <div className="mx-auto max-w-xl p-10"><LoadingBlock /></div>
  if (!me) return <LoginPage />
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
