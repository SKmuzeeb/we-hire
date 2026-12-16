import { useCallback, useEffect, useRef, useState } from 'react'
import type { FaceLandmarker } from '@mediapipe/tasks-vision'
import type { DetectorRequest, DetectorResponse } from './objectDetector.worker'

/** Camera summary for one stretch of answering (same fields as in HITA). */
export interface PresenceMetrics {
  durationSeconds: number
  frames: number
  facePresentPct: number
  eyeContactPct: number
  smilePct: number
  tensionPct: number
  browRaisePct: number
  lookAwayLongestSeconds: number
  headMovementDegPerSec: number
  blinksPerMinute: number
  multipleFacesPct: number
}

const FRAME_MS = 200 // 5 analyses per second is plenty for eye contact and expressions
/** People / phone detection runs in a Web Worker; a new frame is sent when the last one is done, at most this often. */
const OBJECT_MIN_INTERVAL_MS = 400
const MODEL_URL = '/mediapipe/face_landmarker.task'
// EfficientDet-Lite2 (COCO classes): finds people even when their face isn't visible (turned away, in the
// background), and phones — which the face model can't see at all.
const OBJECT_MODEL_URL = '/mediapipe/object_detector.tflite'
const WASM_URL = '/mediapipe/wasm'
const PERSON_SCORE = 0.5
const PHONE_SCORE = 0.45

/** A detected box in video pixels, for drawing on evidence snapshots. */
interface Box {
  kind: 'person' | 'phone' | 'face'
  x: number
  y: number
  w: number
  h: number
}

/** What the camera shows right now (updated ~5×/s for faces, ~2×/s for people and phones). */
export interface LivePresence {
  faceVisible: boolean
  lookingAtCamera: boolean
  faces: number
  /** People found by the object detector (bodies, not just faces); null until it has run once. */
  persons: number | null
  phone: boolean
}

// Thresholds on MediaPipe's blendshape scores (0–1) and head angles (degrees).
const HEAD_FACING_DEG = 15
const GAZE_SIDEWAYS = 0.45
const GAZE_UP_DOWN = 0.5
const SMILE = 0.35
const TENSION = 0.35
const BROW_RAISE = 0.45
const EYES_CLOSED = 0.5

interface Totals {
  frames: number
  faceFrames: number
  eyeFrames: number
  smileFrames: number
  tensionFrames: number
  browFrames: number
  multiFrames: number
  blinks: number
  eyesClosed: boolean
  movementDeg: number
  movementSeconds: number
  lookAwaySeconds: number
  lookAwayLongest: number
  measuredSeconds: number
  lastPose: { yaw: number; pitch: number; at: number } | null
}

const emptyTotals = (): Totals => ({
  frames: 0,
  faceFrames: 0,
  eyeFrames: 0,
  smileFrames: 0,
  tensionFrames: 0,
  browFrames: 0,
  multiFrames: 0,
  blinks: 0,
  eyesClosed: false,
  movementDeg: 0,
  movementSeconds: 0,
  lookAwaySeconds: 0,
  lookAwayLongest: 0,
  measuredSeconds: 0,
  lastPose: null,
})

let landmarkerPromise: Promise<FaceLandmarker | null> | null = null
let filesetPromise: ReturnType<typeof loadFileset> | null = null

async function loadFileset() {
  const vision = await import('@mediapipe/tasks-vision')
  return { vision, fileset: await vision.FilesetResolver.forVisionTasks(WASM_URL) }
}

/**
 * The people / phone detector, in a Web Worker so it never freezes the room (see objectDetector.worker.ts).
 * `detect` resolves with the detections, or null when the worker is busy or unavailable.
 */
function startObjectDetector() {
  let state: 'loading' | 'ready' | 'unavailable' = 'loading'
  let busy = false
  let pending: ((r: DetectorResponse & { type: 'result' }) => void) | null = null
  let worker: Worker | null = null
  try {
    worker = new Worker(new URL('./objectDetector.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    state = 'unavailable'
  }
  if (worker) {
    worker.onmessage = (e: MessageEvent<DetectorResponse>) => {
      const msg = e.data
      if (msg.type === 'ready') state = 'ready'
      else if (msg.type === 'unavailable') {
        state = 'unavailable'
        console.warn('[presence] object detector unavailable:', msg.message)
      } else {
        busy = false
        pending?.(msg)
        pending = null
      }
    }
    worker.onerror = (e) => {
      state = 'unavailable'
      console.warn('[presence] object detector worker failed:', e.message)
    }
    worker.postMessage({ type: 'init', origin: location.origin, modelUrl: OBJECT_MODEL_URL, scoreThreshold: Math.min(PERSON_SCORE, PHONE_SCORE) } satisfies DetectorRequest)
  }
  return {
    get available() {
      return state === 'ready'
    },
    get busy() {
      return busy
    },
    async detect(video: HTMLVideoElement): Promise<(DetectorResponse & { type: 'result' })['detections'] | null> {
      if (!worker || state !== 'ready' || busy) return null
      busy = true
      try {
        const frame = await createImageBitmap(video)
        const result = new Promise<DetectorResponse & { type: 'result' }>((ok) => (pending = ok))
        worker.postMessage({ type: 'detect', frame, timestamp: performance.now() } satisfies DetectorRequest, [frame])
        return (await result).detections
      } catch {
        busy = false
        return null
      }
    },
    stop() {
      worker?.terminate()
      worker = null
      pending = null
    },
  }
}

/** Loads the face model once (on the device; nothing is uploaded). Resolves null if this browser can't run it. */
function loadLandmarker(): Promise<FaceLandmarker | null> {
  landmarkerPromise ??= (async () => {
    try {
      const { vision, fileset } = await (filesetPromise ??= loadFileset())
      const { FaceLandmarker } = vision
      const options = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO' as const,
        numFaces: 2,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      })
      return await FaceLandmarker.createFromOptions(fileset, options('GPU')).catch(() => FaceLandmarker.createFromOptions(fileset, options('CPU')))
    } catch (error) {
      console.warn('[presence] face model unavailable:', (error as Error).message)
      return null
    }
  })()
  return landmarkerPromise
}

/** Loads the face model ahead of time (on the camera-check screen) so its one-off start-up never stalls the interview. */
export function warmUpPresenceModels() {
  void loadLandmarker()
}

/**
 * Presence tracking for the interview room: eye contact, smiles, tension, head movement and blinks,
 * measured on the device from the camera while the candidate answers (`measuring`), plus who and what
 * is in view (faces, people, a phone) for the integrity checks. Only the numbers leave the browser
 * (takeSample → sent with each answer); video never does, and a single snapshot only for a flagged moment.
 */
export function usePresenceTracker({ stream, enabled, measuring }: { stream: MediaStream | null; enabled: boolean; measuring: boolean }) {
  const [ready, setReady] = useState(false)
  const [live, setLive] = useState<LivePresence | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const boxesRef = useRef<Box[]>([])
  const totals = useRef<Totals>(emptyTotals())
  const measuringRef = useRef(measuring)
  measuringRef.current = measuring

  useEffect(() => {
    const videoTrack = stream?.getVideoTracks().find((t) => t.readyState === 'live')
    if (!enabled || !stream || !videoTrack) {
      setLive(null)
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setInterval> | undefined
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = new MediaStream([videoTrack])
    void video.play().catch(() => undefined)
    videoRef.current = video

    const detector = startObjectDetector()
    let lastObjectsAt = 0
    let objects: { persons: number | null; phone: boolean; boxes: Box[] } = { persons: null, phone: false, boxes: [] }

    void loadLandmarker().then((landmarker) => {
      if (stopped || !landmarker) return
      setReady(true)
      let lastAt = performance.now()
      timer = setInterval(() => {
        if (video.readyState < 2 || !videoTrack.enabled) return
        const now = performance.now()
        const dt = Math.min(1, (now - lastAt) / 1000)
        lastAt = now
        let result
        try {
          result = landmarker.detectForVideo(video, now)
        } catch {
          return
        }
        // People and phones: handed to the worker; its answer updates `objects` whenever it arrives.
        if (detector.available && !detector.busy && now - lastObjectsAt >= OBJECT_MIN_INTERVAL_MS) {
          lastObjectsAt = now
          void detector.detect(video).then((found) => {
            if (!found || stopped) return
            const boxes: Box[] = []
            let persons = 0
            let phone = false
            for (const d of found) {
              if (d.category === 'person' && d.score >= PERSON_SCORE) {
                persons++
                boxes.push({ kind: 'person', x: d.x, y: d.y, w: d.w, h: d.h })
              } else if (d.category === 'cell phone' && d.score >= PHONE_SCORE) {
                phone = true
                boxes.push({ kind: 'phone', x: d.x, y: d.y, w: d.w, h: d.h })
              }
            }
            objects = { persons, phone, boxes }
          })
        }
        const faces = result.faceLandmarks.length
        // Face boxes (normalised landmarks → video pixels), for evidence snapshots.
        const faceBoxes: Box[] = result.faceLandmarks.map((pts) => {
          const xs = pts.map((p) => p.x)
          const ys = pts.map((p) => p.y)
          const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
          return { kind: 'face', x: x0 * video.videoWidth, y: y0 * video.videoHeight, w: (x1 - x0) * video.videoWidth, h: (y1 - y0) * video.videoHeight }
        })
        boxesRef.current = [...objects.boxes, ...faceBoxes]
        const scores = new Map((result.faceBlendshapes[0]?.categories ?? []).map((c) => [c.categoryName, c.score]))
        const s = (name: string) => scores.get(name) ?? 0
        const m = result.facialTransformationMatrixes?.[0]?.data
        // Head rotation from the face's transformation matrix (column-major 4×4).
        const yaw = m ? (Math.atan2(m[8]!, m[10]!) * 180) / Math.PI : 0
        const pitch = m ? (Math.asin(Math.max(-1, Math.min(1, -m[9]!))) * 180) / Math.PI : 0
        const facing = Math.abs(yaw) < HEAD_FACING_DEG && Math.abs(pitch) < HEAD_FACING_DEG
        const gazeSideways = Math.max(s('eyeLookOutLeft'), s('eyeLookInLeft'), s('eyeLookOutRight'), s('eyeLookInRight'))
        const gazeUpDown = Math.max(s('eyeLookUpLeft'), s('eyeLookDownLeft'), s('eyeLookUpRight'), s('eyeLookDownRight'))
        const eyesClosed = (s('eyeBlinkLeft') + s('eyeBlinkRight')) / 2 > EYES_CLOSED
        const lookingAtCamera = faces > 0 && facing && gazeSideways < GAZE_SIDEWAYS && gazeUpDown < GAZE_UP_DOWN && !eyesClosed
        setLive((prev) =>
          prev && prev.faces === faces && prev.lookingAtCamera === lookingAtCamera && prev.persons === objects.persons && prev.phone === objects.phone
            ? prev
            : { faceVisible: faces > 0, lookingAtCamera, faces, persons: objects.persons, phone: objects.phone },
        )

        if (!measuringRef.current) {
          totals.current.lastPose = null
          return
        }
        const t = totals.current
        t.frames++
        t.measuredSeconds += dt
        if (faces > 1) t.multiFrames++
        if (lookingAtCamera) {
          t.eyeFrames++
          t.lookAwaySeconds = 0
        } else {
          t.lookAwaySeconds += dt
          t.lookAwayLongest = Math.max(t.lookAwayLongest, t.lookAwaySeconds)
        }
        if (faces === 0) {
          t.lastPose = null
          return
        }
        t.faceFrames++
        const smiling = (s('mouthSmileLeft') + s('mouthSmileRight')) / 2 > SMILE
        if (smiling) t.smileFrames++
        // A real smile also lowers the brows (the eyes squint), so tension only counts without a smile.
        else if ((s('browDownLeft') + s('browDownRight')) / 2 > TENSION || (s('mouthPressLeft') + s('mouthPressRight')) / 2 > TENSION + 0.05) t.tensionFrames++
        if (s('browInnerUp') > BROW_RAISE || (s('browOuterUpLeft') + s('browOuterUpRight')) / 2 > BROW_RAISE) t.browFrames++
        if (eyesClosed && !t.eyesClosed) t.blinks++
        t.eyesClosed = eyesClosed
        if (t.lastPose) {
          t.movementDeg += Math.hypot(yaw - t.lastPose.yaw, pitch - t.lastPose.pitch)
          t.movementSeconds += (now - t.lastPose.at) / 1000
        }
        t.lastPose = { yaw, pitch, at: now }
      }, FRAME_MS)
    })

    return () => {
      stopped = true
      clearInterval(timer)
      detector.stop()
      video.srcObject = null
      videoRef.current = null
    }
  }, [stream, enabled])

  /** The numbers for the answer just given (null if nothing was measured), and a fresh start for the next one. */
  const takeSample = useCallback((): PresenceMetrics | null => {
    const t = totals.current
    totals.current = emptyTotals()
    if (t.frames < 10) return null
    const pct = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0)
    const faceSeconds = t.measuredSeconds * (t.faceFrames / t.frames)
    return {
      durationSeconds: Math.round(t.measuredSeconds * 10) / 10,
      frames: t.frames,
      facePresentPct: pct(t.faceFrames, t.frames),
      eyeContactPct: pct(t.eyeFrames, t.frames),
      smilePct: pct(t.smileFrames, t.faceFrames),
      tensionPct: pct(t.tensionFrames, t.faceFrames),
      browRaisePct: pct(t.browFrames, t.faceFrames),
      lookAwayLongestSeconds: Math.round(t.lookAwayLongest * 10) / 10,
      headMovementDegPerSec: t.movementSeconds ? Math.min(360, Math.round((t.movementDeg / t.movementSeconds) * 10) / 10) : 0,
      blinksPerMinute: faceSeconds > 5 ? Math.min(300, Math.round((t.blinks / faceSeconds) * 600) / 10) : 0,
      multipleFacesPct: pct(t.multiFrames, t.frames),
    }
  }, [])

  /**
   * The current camera frame as a small JPEG (evidence for a flagged moment), or null without a camera.
   * `highlight` draws red boxes around what was detected: the phone, or the people / faces.
   */
  const captureSnapshot = useCallback((highlight?: 'phone' | 'people'): string | null => {
    const video = videoRef.current
    if (!video || video.readyState < 2 || !video.videoWidth) return null
    const canvas = document.createElement('canvas')
    canvas.width = 480
    canvas.height = Math.round((480 * video.videoHeight) / video.videoWidth)
    const g = canvas.getContext('2d')
    if (!g) return null
    g.drawImage(video, 0, 0, canvas.width, canvas.height)
    const scale = canvas.width / video.videoWidth
    const boxes = boxesRef.current.filter((b) => (highlight === 'phone' ? b.kind === 'phone' : highlight === 'people' ? b.kind !== 'phone' : false))
    // People mode: prefer body boxes; add face boxes only if no bodies were found.
    const shown = highlight === 'people' && boxes.some((b) => b.kind === 'person') ? boxes.filter((b) => b.kind === 'person') : boxes
    g.lineWidth = 3
    g.font = 'bold 13px Arial'
    for (const b of shown) {
      const [x, y, w, h] = [b.x * scale, b.y * scale, b.w * scale, b.h * scale]
      g.strokeStyle = '#ef4444'
      g.strokeRect(x, y, w, h)
      const label = b.kind === 'phone' ? 'Phone' : 'Person'
      g.fillStyle = '#ef4444'
      g.fillRect(x, Math.max(0, y - 18), g.measureText(label).width + 10, 18)
      g.fillStyle = '#fff'
      g.fillText(label, x + 5, Math.max(13, y - 5))
    }
    return canvas.toDataURL('image/jpeg', 0.7)
  }, [])

  return { ready, live, takeSample, captureSnapshot }
}
