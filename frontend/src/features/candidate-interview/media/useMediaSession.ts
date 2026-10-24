import { useCallback, useEffect, useRef, useState } from 'react'
import { classifyMediaError, mediaError, type MediaErrorInfo } from './mediaErrors'

export type MediaStatus = 'idle' | 'requesting' | 'ready' | 'error'

export interface DeviceOption {
  deviceId: string
  label: string
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop())
}

/**
 * Owns the candidate's camera + microphone stream for the whole interview.
 * Tracks are always stopped on unmount, and whenever `stop()` is called.
 */
export function useMediaSession() {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [status, setStatus] = useState<MediaStatus>('idle')
  const [error, setError] = useState<MediaErrorInfo | null>(null)
  const [cameras, setCameras] = useState<DeviceOption[]>([])
  const [microphones, setMicrophones] = useState<DeviceOption[]>([])
  const [cameraId, setCameraId] = useState<string>('')
  const [microphoneId, setMicrophoneId] = useState<string>('')
  const streamRef = useRef<MediaStream | null>(null)

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const map = (kind: MediaDeviceKind, fallback: string) =>
        all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ deviceId: d.deviceId, label: d.label || `${fallback} ${i + 1}` }))
      setCameras(map('videoinput', 'Camera'))
      setMicrophones(map('audioinput', 'Microphone'))
    } catch {
      /* device listing is best-effort */
    }
  }, [])

  const request = useCallback(
    async (opts: { cameraId?: string; microphoneId?: string } = {}) => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError(mediaError(window.isSecureContext ? 'unknown' : 'insecure'))
        setStatus('error')
        return null
      }
      setStatus('requesting')
      setError(null)
      stopStream(streamRef.current)
      const cam = opts.cameraId ?? cameraId
      const mic = opts.microphoneId ?? microphoneId
      try {
        const next = await navigator.mediaDevices.getUserMedia({
          video: { ...(cam ? { deviceId: { exact: cam } } : {}), width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true, noiseSuppression: true },
        })
        streamRef.current = next
        setStream(next)
        setStatus('ready')
        const v = next.getVideoTracks()[0]?.getSettings().deviceId
        const a = next.getAudioTracks()[0]?.getSettings().deviceId
        if (v) setCameraId(v)
        if (a) setMicrophoneId(a)
        void refreshDevices()
        return next
      } catch (err) {
        streamRef.current = null
        setStream(null)
        setError(classifyMediaError(err))
        setStatus('error')
        return null
      }
    },
    [cameraId, microphoneId, refreshDevices],
  )

  const stop = useCallback(() => {
    stopStream(streamRef.current)
    streamRef.current = null
    setStream(null)
    setStatus('idle')
  }, [])

  useEffect(() => {
    const md = navigator.mediaDevices
    md?.addEventListener?.('devicechange', refreshDevices)
    return () => {
      md?.removeEventListener?.('devicechange', refreshDevices)
      stopStream(streamRef.current)
    }
  }, [refreshDevices])

  return {
    stream,
    status,
    error,
    cameras,
    microphones,
    cameraId,
    microphoneId,
    request,
    stop,
    selectCamera: (id: string) => {
      setCameraId(id)
      return request({ cameraId: id })
    },
    selectMicrophone: (id: string) => {
      setMicrophoneId(id)
      return request({ microphoneId: id })
    },
  }
}

export type MediaSession = ReturnType<typeof useMediaSession>

export function hasLiveTrack(stream: MediaStream | null, kind: 'audio' | 'video') {
  const tracks = kind === 'audio' ? stream?.getAudioTracks() : stream?.getVideoTracks()
  return !!tracks?.some((t) => t.readyState === 'live')
}
