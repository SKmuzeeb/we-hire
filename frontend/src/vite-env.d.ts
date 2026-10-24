/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string
  readonly VITE_SPEECH_INPUT?: string
  readonly VITE_SILENCE_SECONDS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
