import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '@/api/client'
import { useServices } from '@/app/providers/ServicesContext'

/** Minimal types for Google Identity Services (https://accounts.google.com/gsi/client). */
interface GsiButtonOptions { type?: 'standard'; theme?: 'outline' | 'filled_blue'; size?: 'large'; text?: 'signin_with' | 'signup_with' | 'continue_with'; shape?: 'rectangular' | 'pill'; width?: number; logo_alignment?: 'left' | 'center' }
interface Gsi {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: 'popup'; auto_select?: boolean; cancel_on_tap_outside?: boolean; itp_support?: boolean }) => void
      renderButton: (el: HTMLElement, o: GsiButtonOptions) => void
    }
  }
}
declare global {
  interface Window { google?: Gsi }
}

let clientIdPromise: Promise<string | null> | null = null
let scriptPromise: Promise<void> | null = null
/** The client id comes from the server (per environment), so the same build works on dev, qa and production. */
const loadClientId = (api: ApiClient) => {
  if (!clientIdPromise) {
    clientIdPromise = api.googleConfig().then((c) => c.clientId).catch((error: unknown) => {
      clientIdPromise = null
      throw error
    })
  }
  return clientIdPromise
}
const loadScript = () =>
  (scriptPromise ??= new Promise<void>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve()
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      scriptPromise = null
      reject(new Error('Google sign-in could not load'))
    }
    document.head.appendChild(s)
  }))

/**
 * "Continue with Google". Renders nothing when Google sign-in isn't set up on this server.
 * `onCredential` gets Google's ID token; the server verifies it and signs in or creates the account.
 */
export function GoogleButton({ text, onCredential, disabled = false }: { text: 'signin_with' | 'signup_with'; onCredential: (credential: string) => void; disabled?: boolean }) {
  const { api } = useServices()
  const box = useRef<HTMLDivElement>(null)
  const [clientId, setClientId] = useState<string | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [configFailed, setConfigFailed] = useState(false)
  const cb = useRef(onCredential)
  cb.current = onCredential

  useEffect(() => {
    let gone = false
    void loadClientId(api)
      .then((id) => !gone && setClientId(id))
      .catch(() => !gone && setConfigFailed(true))
    return () => {
      gone = true
    }
  }, [api])

  useEffect(() => {
    if (!clientId || !box.current) return
    let gone = false
    loadScript()
      .then(() => {
        if (gone || !box.current || !window.google) return
        window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => r.credential && cb.current(r.credential), ux_mode: 'popup', auto_select: false, cancel_on_tap_outside: true, itp_support: true })
        box.current.innerHTML = ''
        window.google.accounts.id.renderButton(box.current, { type: 'standard', theme: 'outline', size: 'large', text, shape: 'rectangular', logo_alignment: 'center', width: Math.min(400, Math.max(220, box.current.offsetWidth || 320)) })
      })
      .catch(() => !gone && setFailed(true))
    return () => {
      gone = true
    }
  }, [clientId, text])

  if (clientId === null && !configFailed) return null
  if (clientId === undefined && !configFailed) return null
  return (
    <div className="space-y-4" data-testid="google-sign-in">
      <div className="flex items-center gap-3 text-xs text-ink-muted" aria-hidden>
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
      {configFailed ? (
        <p role="alert" className="text-center text-xs text-danger">Google sign-in is temporarily unavailable. Please use email and password, or try again later.</p>
      ) : failed ? (
        <p role="alert" className="text-center text-xs text-danger">Google sign-in couldn't load. Check your connection or use email and password.</p>
      ) : (
        <div ref={box} className={disabled ? 'pointer-events-none flex min-h-11 justify-center opacity-50' : 'flex min-h-11 justify-center'} />
      )}
    </div>
  )
}
