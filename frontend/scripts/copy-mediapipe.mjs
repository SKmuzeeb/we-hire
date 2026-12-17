// Copies MediaPipe's WebAssembly runtime into public/mediapipe/wasm so the face model runs from
// HIRENZO's own server (no third-party scripts; allowed by the site's Content-Security-Policy).
// Only the SIMD build is shipped (every current browser supports it); without it the presence
// report is simply skipped. Runs before `npm run dev` and `npm run build`.
import { copyFileSync, mkdirSync } from 'node:fs'

const from = 'node_modules/@mediapipe/tasks-vision/wasm'
const to = 'public/mediapipe/wasm'
mkdirSync(to, { recursive: true })
// The *_module_* build is for the people/phone detector, which runs in a module Web Worker.
for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']) copyFileSync(`${from}/${file}`, `${to}/${file}`)
console.log('MediaPipe runtime copied to public/mediapipe/wasm')
