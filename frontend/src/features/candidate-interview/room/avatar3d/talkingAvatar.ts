import type { Language } from '@/api/types'
import type { TextToSpeechProvider } from '@/services/speech/types'
import { LipRate, planLips, type LipPlan } from './lipPlan'

/** Free, CC0 3D interviewer rendered on the candidate's device (see public/avatars/CREDITS.md). */
export const AVATAR_URL = '/avatars/interviewer.glb'

export type AvatarMood = 'speaking' | 'thinking' | 'listening'

export interface AvatarDriver {
  lipSync(plan: LipPlan): void
  stopLips(): void
  setMood(state: AvatarMood): void
  dispose(): void
}

/** WebGL is required; without it (old devices, tests) the illustrated avatar is used instead. */
export function supportsWebGL() {
  try {
    const c = document.createElement('canvas')
    return Boolean(c.getContext('webgl2') ?? c.getContext('webgl'))
  } catch {
    return false
  }
}

/**
 * Load TalkingHead + the avatar into `el`. three.js and the model (~10 MB
 * gzip, cached after the first visit) load only for avatar interviews.
 */
export async function createTalkingAvatar(el: HTMLElement, onProgress?: (pct: number) => void): Promise<AvatarDriver> {
  const [{ TalkingHead }, { LipsyncEn }] = await Promise.all([import('@met4citizen/talkinghead'), import('@met4citizen/talkinghead/modules/lipsync-en.mjs')])
  const head = new TalkingHead(el, {
    // Lip-sync rules are attached below; TalkingHead's own dynamic import can't be resolved by the bundler.
    lipsyncModules: [],
    lipsyncLang: 'en',
    cameraView: 'upper',
    cameraRotateEnable: false,
    cameraPanEnable: false,
    cameraZoomEnable: false,
    avatarIdleEyeContact: 0.6,
    avatarSpeakingEyeContact: 0.8,
  })
  head.lipsync.en = new LipsyncEn()
  await head.showAvatar({ url: AVATAR_URL, body: 'F', avatarMood: 'neutral', lipsyncLang: 'en' }, (e: ProgressEvent) => {
    if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100))
  })

  return {
    lipSync(plan) {
      if (!plan.words.length) return
      const ctx = head.audioCtx as AudioContext
      void ctx.resume?.()
      // A silent track of the estimated length: TalkingHead times the visemes against it; the browser voice is what's heard.
      const audio = ctx.createBuffer(1, Math.max(1, Math.ceil((ctx.sampleRate * (plan.totalMs + 200)) / 1000)), ctx.sampleRate)
      head.speakAudio({ audio, words: plan.words, wtimes: plan.wtimes, wdurations: plan.wdurations, visemes: plan.visemes, vtimes: plan.vtimes, vdurations: plan.vdurations }, { lipsyncLang: 'en' })
      head.speakWithHands(400, 0.35)
    },
    stopLips() {
      head.stopSpeaking()
    },
    setMood(state) {
      if (state === 'thinking') head.lookAhead(900)
      else head.makeEyeContact(state === 'listening' ? 2500 : 1200)
    },
    dispose() {
      try {
        head.stop()
        head.dispose?.()
      } catch {
        /* already torn down */
      }
    },
  }
}

/**
 * Wrap the browser voice so every spoken line also moves the 3D avatar's lips.
 * The speaking rate is learned from each finished line, so lips and voice stay
 * in step on this device.
 */
export function withAvatarLips(voice: TextToSpeechProvider, driver: () => AvatarDriver | null): TextToSpeechProvider {
  const rate = new LipRate()
  return {
    isSupported: () => voice.isSupported(),
    cancel: () => {
      driver()?.stopLips()
      voice.cancel()
    },
    dispose: () => {
      driver()?.stopLips()
      if (voice.dispose) voice.dispose()
      else voice.cancel()
    },
    async speak(text: string, language: Language) {
      const d = driver()
      d?.lipSync(planLips(text, rate.get(language)))
      const started = performance.now()
      try {
        await voice.speak(text, language)
      } finally {
        d?.stopLips()
        rate.learn(language, text, performance.now() - started)
      }
    },
  }
}
