import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { ApiError } from '@/api/client'
import type { Me } from '@/api/types'
import { clearToken, readToken, saveToken, useServices } from './ServicesContext'

interface AuthState {
  me: Me | null
  loading: boolean
  error: string | null
  /** Email + password sign-in. Throws ApiError (e.g. 403 email_not_verified) for the screen to handle. */
  login(email: string, password: string): Promise<void>
  /** Keep a session token from register/verify/reset and load the user. */
  acceptSession(token: string): Promise<void>
  logout(): void
  /** Reload the signed-in user (e.g. after credits change). */
  refresh(): Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

/**
 * Staff session. The server issues a signed token after email + password (or an
 * emailed code); it is kept in localStorage and sent as a Bearer header. The
 * server re-checks the user, company and session version on every request, so a
 * disabled account or a password reset takes effect straight away.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { api } = useServices()
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(Boolean(readToken()))
  const [error, setError] = useState<string | null>(null)

  /** Ask the server who the stored token belongs to. A 401 (expired, revoked) clears it and shows sign-in. */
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
      if (e instanceof ApiError && e.status === 401) clearToken()
      setMe(null)
      setError(e instanceof ApiError && e.status === 401 ? null : e instanceof Error ? e.message : 'Sign-in failed')
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    void loadMe()
  }, [loadMe])

  const acceptSession = useCallback(
    async (token: string) => {
      saveToken(token)
      await loadMe()
    },
    [loadMe],
  )

  const login = useCallback(
    async (email: string, password: string) => {
      const r = await api.login({ email, password })
      await acceptSession(r.token)
    },
    [api, acceptSession],
  )

  const logout = useCallback(() => {
    clearToken()
    setMe(null)
  }, [])

  return <AuthContext.Provider value={{ me, loading, error, login, acceptSession, logout, refresh: loadMe }}>{children}</AuthContext.Provider>
}

/** Any screen calls useAuth() to get the signed-in user (`me`) and the sign-in/out functions. */
export function useAuth(): AuthState {
  const v = useContext(AuthContext)
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>')
  return v
}
