/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_MODE?: string
  readonly VITE_API_BASE_URL?: string
  readonly VITE_AI_PROVIDER?: string
  readonly VITE_AI_PROVIDER_CHAIN?: string
  readonly VITE_AI_PROXY_URL?: string
  readonly VITE_AI_TIMEOUT_MS?: string
  readonly VITE_OLLAMA_URL?: string
  readonly VITE_OLLAMA_MODEL?: string
  readonly VITE_SPEECH_INPUT?: string
  readonly VITE_SILENCE_SECONDS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
