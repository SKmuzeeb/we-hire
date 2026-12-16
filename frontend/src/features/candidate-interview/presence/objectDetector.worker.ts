/// <reference lib="webworker" />
/**
 * People / phone detection off the main thread. EfficientDet-Lite2 takes from ~100 ms (laptop) to over
 * a second (slow CPU) per frame; on the page itself that froze the interview room twice a second.
 * Here it runs beside the page: the room sends a camera frame (ImageBitmap), gets boxes back, and the
 * UI never waits. Uses MediaPipe's ES-module WASM build, which module workers can load.
 */
import { ObjectDetector } from '@mediapipe/tasks-vision'

export type DetectorRequest = { type: 'init'; origin: string; modelUrl: string; scoreThreshold: number } | { type: 'detect'; frame: ImageBitmap; timestamp: number }
export type DetectorResponse =
  | { type: 'ready' }
  | { type: 'unavailable'; message: string }
  | { type: 'result'; detections: { category: string; score: number; x: number; y: number; w: number; h: number }[] }

const scope = self as unknown as DedicatedWorkerGlobalScope
let detector: ObjectDetector | null = null
let lastTimestamp = 0

scope.onmessage = async (e: MessageEvent<DetectorRequest>) => {
  const msg = e.data
  if (msg.type === 'init') {
    try {
      detector = await ObjectDetector.createFromOptions(
        { wasmLoaderPath: `${msg.origin}/mediapipe/wasm/vision_wasm_module_internal.js`, wasmBinaryPath: `${msg.origin}/mediapipe/wasm/vision_wasm_module_internal.wasm` },
        {
          // CPU on purpose: the int8 model is built for it, and on some GPUs it loads but finds nothing.
          baseOptions: { modelAssetPath: `${msg.origin}${msg.modelUrl}`, delegate: 'CPU' },
          runningMode: 'VIDEO',
          scoreThreshold: msg.scoreThreshold,
          maxResults: 6,
          categoryAllowlist: ['person', 'cell phone'],
        },
      )
      scope.postMessage({ type: 'ready' } satisfies DetectorResponse)
    } catch (error) {
      scope.postMessage({ type: 'unavailable', message: (error as Error).message } satisfies DetectorResponse)
    }
    return
  }
  const frame = msg.frame
  try {
    if (!detector) return scope.postMessage({ type: 'result', detections: [] } satisfies DetectorResponse)
    lastTimestamp = Math.max(lastTimestamp + 1, Math.round(msg.timestamp)) // VIDEO mode needs increasing timestamps
    const found = detector.detectForVideo(frame, lastTimestamp).detections
    const detections = found.flatMap((d) => {
      const c = d.categories[0]
      const b = d.boundingBox
      return c && b ? [{ category: c.categoryName, score: c.score, x: b.originX, y: b.originY, w: b.width, h: b.height }] : []
    })
    scope.postMessage({ type: 'result', detections } satisfies DetectorResponse)
  } catch {
    scope.postMessage({ type: 'result', detections: [] } satisfies DetectorResponse)
  } finally {
    frame.close()
  }
}
