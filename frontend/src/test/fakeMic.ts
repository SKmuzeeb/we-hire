import type { SpeechToTextProvider, TranscriptionStartOptions } from '@/services/speech/types'

/**
 * A fake speech recogniser for UI tests: the room "hears" whatever the test passes to `say` while it is listening.
 * `listening` is false while the room has recognition switched off (e.g. while the interviewer speaks).
 */
export function createFakeMic() {
  let opts: TranscriptionStartOptions | null = null
  const provider: SpeechToTextProvider = {
    id: 'browser',
    label: 'Test microphone',
    privacyNote: 'test',
    isSupported: () => true,
    start: (o) => {
      opts = o
    },
    stop: () => {
      opts = null
    },
  }
  return {
    provider,
    get listening() {
      return opts !== null
    },
    say(text: string) {
      if (!opts) throw new Error('The room is not listening right now')
      opts.onActivity()
      opts.onFinal(text, 0.9)
    },
  }
}
