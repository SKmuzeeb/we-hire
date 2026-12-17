import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '@/app/providers/AuthContext'

/** Builder tools (costs, simulation, reliability): product admin only. Company users are sent to the overview. */
export function ProductAdminOnly({ children }: { children: ReactNode }) {
  const { me } = useAuth()
  if (!me) return null
  return me.role === 'platform_admin' ? <>{children}</> : <Navigate to="/" replace />
}
