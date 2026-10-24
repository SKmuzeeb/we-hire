import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { ApiError } from '@/api/client'
import type { Me } from '@/api/types'
import { readToken, TOKEN_KEY, useServices } from './ServicesContext'

interface AuthState {
  me: Me | null
  loading: boolean
  error: string | null
  login(userId: string): Promise<void>
  logout(): void
}

const AuthContext = createContext<AuthState | null>(null)

/**
 * DEVELOPMENT-ONLY sign-in: the backend issues a signed dev token for a seeded
 * user (enabled by DEV_LOGIN_ENABLED). The token is kept in sessionStorage for
 * this tab only. Production needs a real identity provider — see docs/SECURITY.md.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { api } = useServices()
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(Boolean(readToken()))
  const [error, setError] = useState<string | null>(null)

  const loadMe = useCallback(async () => {
    if (!readToken()) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      setMe(await api.me())
      setError(null)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        try {
          sessionStorage.removeItem(TOKEN_KEY)
        } catch {
          /* ignore */
        }
      }
      setMe(null)
      setError(e instanceof Error ? e.message : 'Sign-in failed')
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    void loadMe()
  }, [loadMe])

  const login = useCallback(
    async (userId: string) => {
      const r = await api.devLogin(userId)
      try {
        sessionStorage.setItem(TOKEN_KEY, r.token)
      } catch {
        /* storage unavailable: token lives only in memory for this page */
      }
      await loadMe()
    },
    [api, loadMe],
  )

  const logout = useCallback(() => {
    try {
      sessionStorage.removeItem(TOKEN_KEY)
    } catch {
      /* ignore */
    }
    setMe(null)
  }, [])

  return <AuthContext.Provider value={{ me, loading, error, login, logout }}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const v = useContext(AuthContext)
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>')
  return v
}
