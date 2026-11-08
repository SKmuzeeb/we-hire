import { useCallback, useEffect, useRef } from 'react'
import type { ApiClient } from '@/api/client'
import type { IntegrityInput } from '@/api/types'

/** Leaving for less than this (a permission prompt, a stray click) is not reported. */
const MIN_AWAY_MS = 1500

/** One JPEG frame from the camera, small enough for the server's 400 KB limit. null when no frame is available. */
async function grabFrame(video: HTMLVideoElement | null): Promise<Blob | null> {
  try {
    if (!video || video.readyState < 2 || !video.videoWidth) return null
    const scale = Math.min(1, 480 / video.videoWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const g = canvas.getContext('2d')
    if (!g) return null
    g.drawImage(video, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.6))
  } catch {
    return null
  }
}

/**
 * Reports integrity signals from the interview room (leaving the tab or window, exiting fullscreen,
 * pasting, losing devices). When the server asks for one, a camera frame taken at that moment is
 * uploaded with it. Nothing here blocks or fails the interview; reporting errors are ignored.
 * Returns the `log` callback for useEnvironmentMonitor and `reportPaste` for the answer box.
 */
export function useIntegrityReporter({ api, stream, questionId }: { api: ApiClient; stream: MediaStream | null; questionId: string | null }) {
  const video = useRef<HTMLVideoElement | null>(null)
  const question = useRef(questionId)
  question.current = questionId
  const leftTab = useRef<{ at: Date; frame: Promise<Blob | null> } | null>(null)
  const leftWindow = useRef<{ at: Date; frame: Promise<Blob | null> } | null>(null)

  // A hidden, muted <video> on the same camera stream, used only to take frames.
  useEffect(() => {
    if (!stream || !stream.getVideoTracks().length) return
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.srcObject = stream
    void Promise.resolve(v.play()).catch(() => {})
    video.current = v
    return () => {
      v.srcObject = null
      video.current = null
    }
  }, [stream])

  const report = useCallback(
    async (input: IntegrityInput, frame?: Promise<Blob | null>) => {
      try {
        const r = await api.integrity({ questionId: question.current, ...input })
        if (!r.snapshot) return
        const image = await (frame ?? grabFrame(video.current))
        if (image) await api.uploadSnapshot(r.integrityId, image)
      } catch {
        /* evidence only: never disturb the candidate */
      }
    },
    [api],
  )

  const log = useCallback(
    (type: string, extra?: { detail?: string }) => {
      const now = new Date()
      switch (type) {
        case 'tab_hidden':
          leftTab.current = { at: now, frame: grabFrame(video.current) }
          break
        case 'tab_visible': {
          const left = leftTab.current
          leftTab.current = null
          leftWindow.current = null
          if (left && now.getTime() - left.at.getTime() >= MIN_AWAY_MS) void report({ kind: 'tab_hidden', awayMs: now.getTime() - left.at.getTime(), occurredAt: left.at.toISOString() }, left.frame)
          break
        }
        case 'window_blur':
          leftWindow.current = { at: now, frame: grabFrame(video.current) }
          break
        case 'fullscreen_exited':
          void report({ kind: 'fullscreen_exited', occurredAt: now.toISOString() })
          break
        case 'media.device_lost':
          void report({ kind: 'device_lost', detail: extra?.detail ?? null, occurredAt: now.toISOString() })
          break
        case 'media.permission_revoked':
          void report({ kind: 'permission_revoked', detail: extra?.detail ?? null, occurredAt: now.toISOString() })
          break
      }
    },
    [report],
  )

  // Focus coming back after a blur (another app or window while this tab stayed visible).
  useEffect(() => {
    const onFocus = () => {
      const left = leftWindow.current
      leftWindow.current = null
      const now = Date.now()
      if (left && !leftTab.current && now - left.at.getTime() >= MIN_AWAY_MS) void report({ kind: 'window_blur', awayMs: now - left.at.getTime(), occurredAt: left.at.toISOString() }, left.frame)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [report])

  /** Text pasted into the answer box (typed answers are fine; large pastes are worth a look). */
  const reportPaste = useCallback((chars: number) => {
    if (chars >= 20) void report({ kind: 'answer_pasted', chars, occurredAt: new Date().toISOString() })
  }, [report])

  return { log, reportPaste }
}
