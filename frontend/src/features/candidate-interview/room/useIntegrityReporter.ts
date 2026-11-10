import { useCallback, useEffect, useRef } from 'react'
import type { ApiClient } from '@/api/client'
import type { IntegrityInput } from '@/api/types'
import { CameraJudge, loadDetector, type Detector } from './cameraCheck'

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
 * pasting, losing devices, and what the in-browser camera check sees: a phone, another person, nobody).
 * When the server asks for one, a camera frame taken at that moment is uploaded with it. Nothing here blocks or fails the interview; reporting errors are ignored.
 * Returns the `log` callback for useEnvironmentMonitor and `reportPaste` for the answer box.
 */
export function useIntegrityReporter({
  api,
  stream,
  questionId,
  cameraOn = true,
  detector = loadDetector,
}: {
  api: ApiClient
  stream: MediaStream | null
  questionId: string | null
  /** The candidate's camera toggle: no checks while it is off (black frames say nothing). */
  cameraOn?: boolean
  /** Loads the in-browser object detector (replaced in tests). */
  detector?: () => Promise<Detector>
}) {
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

  // Camera check: about one frame per second, looking for a phone, another person, or nobody in view.
  // Runs in this browser; only a finding is reported, with the frame from that moment.
  const cameraOnRef = useRef(cameraOn)
  cameraOnRef.current = cameraOn
  useEffect(() => {
    if (!stream || !stream.getVideoTracks().length) return
    let stopped = false
    let busy = false
    let model: Detector | null = null
    const judge = new CameraJudge()
    detector()
      .then((m) => (model = m))
      .catch(() => {}) // no WebGL/CPU support or the model failed to load: the interview goes on without camera checks
    const timer = setInterval(() => {
      const v = video.current
      if (stopped || busy || !model || !v || v.readyState < 2) return
      if (document.visibilityState === 'hidden' || !cameraOnRef.current) return judge.pause()
      busy = true
      model
        .detect(v)
        .then((detections) => {
          for (const f of judge.push(detections, Date.now())) void report({ kind: f.kind, detail: f.detail, occurredAt: new Date().toISOString() }, grabFrame(v))
        })
        .catch(() => {})
        .finally(() => (busy = false))
    }, 1000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [stream, detector, report])

  return { log, reportPaste }
}
