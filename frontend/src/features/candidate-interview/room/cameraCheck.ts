import type { IntegrityKind } from '@/api/types'

/** One object the detector found in a camera frame (COCO-SSD class names: "person", "cell phone", …). */
export interface Detection {
  class: string
  score: number
}
export interface CameraFinding {
  kind: Extract<IntegrityKind, 'phone_detected' | 'multiple_people' | 'candidate_absent'>
  detail: string
}

/** Seconds of nobody in view before it is reported. */
const ABSENT_SECONDS = 5
/** After a finding, the same kind is not reported again for this long (one photo per moment, not one per second). */
const COOLDOWN_MS = 30_000

/**
 * Decides from the detections of one frame per second whether something worth a reviewer's look is happening.
 * A single confident frame is enough (a phone flashed for a second); a less confident sighting needs two of the
 * last three frames, so one blurry frame does not raise a flag. Pure, so it can be tested without a camera.
 */
export class CameraJudge {
  private phone: number[] = []
  private people: number[] = []
  private emptyFor = 0
  private absentReported = false
  private last: Partial<Record<CameraFinding['kind'], number>> = {}

  private ready(kind: CameraFinding['kind'], now: number) {
    if (now - (this.last[kind] ?? -Infinity) < COOLDOWN_MS) return false
    this.last[kind] = now
    return true
  }

  push(detections: Detection[], now: number): CameraFinding[] {
    const out: CameraFinding[] = []
    const persons = detections.filter((d) => d.class === 'person' && d.score >= 0.6)
    const phoneScore = Math.max(0, ...detections.filter((d) => d.class === 'cell phone').map((d) => d.score))

    this.phone = [...this.phone, phoneScore].slice(-3)
    if ((phoneScore >= 0.6 || this.phone.filter((s) => s >= 0.4).length >= 2) && this.ready('phone_detected', now))
      out.push({ kind: 'phone_detected', detail: `Phone visible on camera (confidence ${Math.round(Math.max(...this.phone) * 100)}%)` })

    this.people = [...this.people, persons.length].slice(-3)
    const crowd = (persons.length >= 2 && persons.filter((p) => p.score >= 0.75).length >= 2) || this.people.filter((n) => n >= 2).length >= 2
    if (crowd && this.ready('multiple_people', now)) out.push({ kind: 'multiple_people', detail: `${Math.max(...this.people)} people visible on camera` })

    // Nobody in view, not even a faint "person": counts towards absence; anyone back in view resets it.
    if (detections.some((d) => d.class === 'person' && d.score >= 0.3)) {
      this.emptyFor = 0
      this.absentReported = false
    } else if (++this.emptyFor >= ABSENT_SECONDS && !this.absentReported) {
      this.absentReported = true
      out.push({ kind: 'candidate_absent', detail: `No one in front of the camera for ${this.emptyFor} s` })
    }
    return out
  }

  /** The camera was switched off or the tab hidden: frames say nothing about the room. */
  pause() {
    this.emptyFor = 0
  }
}

export interface Detector {
  detect(video: HTMLVideoElement): Promise<Detection[]>
}

/**
 * The object detector (COCO-SSD, lite MobileNet v2), loaded on demand from this site (/models), running in the
 * browser on the GPU when available. No video or frame leaves the device for this.
 */
export async function loadDetector(): Promise<Detector> {
  const tf = await import('@tensorflow/tfjs-core')
  await Promise.all([import('@tensorflow/tfjs-converter'), import('@tensorflow/tfjs-backend-cpu'), import('@tensorflow/tfjs-backend-webgl')])
  // The model also switches to the CPU backend briefly on its own; both are registered above.
  if (!(await tf.setBackend('webgl').catch(() => false))) await tf.setBackend('cpu')
  await tf.ready()
  const coco = await import('@tensorflow-models/coco-ssd')
  const model = await coco.load({ base: 'lite_mobilenet_v2', modelUrl: '/models/coco-ssd-lite/model.json' })
  return { detect: (video) => model.detect(video, 10, 0.3) }
}
