// Minimal typings for @met4citizen/talkinghead (MIT), which ships plain ES modules without types.
declare module '@met4citizen/talkinghead' {
  export class TalkingHead {
    constructor(node: HTMLElement, opt?: Record<string, unknown>)
    lipsync: Record<string, unknown>
    audioCtx: AudioContext
    showAvatar(avatar: { url: string; body?: 'M' | 'F'; avatarMood?: string; lipsyncLang?: string }, onprogress?: ((e: ProgressEvent) => void) | null): Promise<void>
    speakAudio(r: Record<string, unknown>, opt?: Record<string, unknown> | null, onsubtitles?: ((node: unknown) => void) | null): void
    speakWithHands(delay?: number, prob?: number): void
    stopSpeaking(): void
    lookAhead(t: number): void
    makeEyeContact(t: number): void
    start(): void
    stop(): void
    dispose?(): void
  }
}

declare module '@met4citizen/talkinghead/modules/lipsync-en.mjs' {
  export class LipsyncEn {
    preProcessText(s: string): string
    wordsToVisemes(w: string): { visemes: string[]; times: number[]; durations: number[] }
  }
}
