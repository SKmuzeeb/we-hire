import { useEffect, useRef, useState } from 'react'
import type { SessionEventType } from '@/types/session'
import { isFullscreen } from '../media/fullscreen'

type Log = (type: SessionEventType, extra?: { detail?: string }) => void

/**
 * Observes fullscreen, tab visibility, focus, network and media devices.
 * Everything is logged for reviewers; nothing here fails or scores the
 * interview automatically.
 */
export function useEnvironmentMonitor({ stream, log }: { stream: MediaStream | null; log: Log }) {
  const [fullscreen, setFullscreen] = useState(isFullscreen)
  const [leftFullscreen, setLeftFullscreen] = useState(false)
  const [wasHidden, setWasHidden] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [deviceLost, setDeviceLost] = useState<string | null>(null)
  const logRef = useRef(log)
  logRef.current = log

  useEffect(() => {
    const onFs = () => {
      const fs = isFullscreen()
      setFullscreen(fs)
      if (fs) {
        setLeftFullscreen(false)
        logRef.current('fullscreen_entered')
      } else {
        setLeftFullscreen(true)
        logRef.current('fullscreen_exited')
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setWasHidden(true)
        logRef.current('tab_hidden')
      } else {
        logRef.current('tab_visible')
      }
    }
    const onBlur = () => {
      if (document.visibilityState === 'visible') logRef.current('window_blur')
    }
    const onOnline = () => {
      setOnline(true)
      logRef.current('network.online')
    }
    const onOffline = () => {
      setOnline(false)
      logRef.current('network.offline')
    }
    document.addEventListener('fullscreenchange', onFs)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      document.removeEventListener('fullscreenchange', onFs)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  // Device unplugged or permission revoked → track ends.
  useEffect(() => {
    if (!stream) return
    setDeviceLost(null)
    const tracks = stream.getTracks()
    const handlers = tracks.map((t) => {
      const onEnded = () => {
        const what = t.kind === 'video' ? 'Camera' : 'Microphone'
        setDeviceLost(what)
        logRef.current('media.device_lost', { detail: `${what} track ended (${t.label || 'unknown device'})` })
      }
      t.addEventListener('ended', onEnded)
      return () => t.removeEventListener('ended', onEnded)
    })
    return () => handlers.forEach((off) => off())
  }, [stream])

  // Permission revoked mid-session (where the Permissions API supports it).
  useEffect(() => {
    if (!navigator.permissions?.query) return
    const statuses: PermissionStatus[] = []
    let cancelled = false
    for (const name of ['camera', 'microphone'] as const) {
      navigator.permissions
        .query({ name: name as PermissionName })
        .then((status) => {
          if (cancelled) return
          statuses.push(status)
          status.onchange = () => {
            if (status.state === 'denied') {
              setDeviceLost(name === 'camera' ? 'Camera' : 'Microphone')
              logRef.current('media.permission_revoked', { detail: `${name} permission revoked` })
            }
          }
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
      statuses.forEach((s) => (s.onchange = null))
    }
  }, [])

  return {
    fullscreen,
    leftFullscreen,
    wasHidden,
    online,
    deviceLost,
    dismissHidden: () => setWasHidden(false),
    clearDeviceLost: () => setDeviceLost(null),
  }
}
