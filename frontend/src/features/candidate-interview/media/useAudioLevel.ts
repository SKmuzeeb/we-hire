import { useEffect, useState } from 'react'

/** Live microphone input level (0–1) for a meter. Returns 0 when Web Audio is unavailable. */
export function useAudioLevel(stream: MediaStream | null, enabled = true) {
  const [level, setLevel] = useState(0)

  useEffect(() => {
    const audio = stream?.getAudioTracks().filter((t) => t.readyState === 'live') ?? []
    if (!enabled || audio.length === 0 || typeof AudioContext === 'undefined') {
      setLevel(0)
      return
    }
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    ctx.createMediaStreamSource(new MediaStream(audio)).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    let raf = 0
    let last = 0
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick)
      if (t - last < 66) return // ~15 fps is plenty for a meter
      last = t
      analyser.getFloatTimeDomainData(buf)
      let sum = 0
      for (const v of buf) sum += v * v
      setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      void ctx.close().catch(() => {})
    }
  }, [stream, enabled])

  return level
}
