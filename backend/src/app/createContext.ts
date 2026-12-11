import type { AppConfig } from '../config/env.ts'
import { getCollections } from '../db/collections.ts'
import { createEmailSender, type EmailSender } from '../email/sender.ts'
import type { Database } from '../db/client.ts'
import { FallbackProvider } from '../llm/FallbackProvider.ts'
import { GeminiProvider } from '../llm/GeminiProvider.ts'
import { GroqProvider } from '../llm/GroqProvider.ts'
import { OpenRouterProvider } from '../llm/OpenRouterProvider.ts'
import { StubProvider } from '../llm/StubProvider.ts'
import { TracedProvider } from '../llm/TracedProvider.ts'
import type { LLMProvider } from '../llm/types.ts'
import { initLangfuse } from '../observability/langfuse.ts'
import type { AppContext } from './context.ts'

/** The AI provider, wrapped for Langfuse tracing when the Langfuse keys are set. */
export function createLLM(cfg: AppConfig): LLMProvider {
  const llm = baseLLM(cfg)
  return initLangfuse(cfg) ? new TracedProvider(llm) : llm
}

function baseLLM(cfg: AppConfig): LLMProvider {
  if (cfg.LLM_PROVIDER === 'groq') {
    let backup: LLMProvider | undefined
    if (cfg.OPENROUTER_API_KEY) {
      backup = new OpenRouterProvider({
        apiKey: cfg.OPENROUTER_API_KEY,
        appUrl: cfg.FRONTEND_URL,
        fastModel: cfg.OPENROUTER_FAST_MODEL,
        smartModel: cfg.OPENROUTER_SMART_MODEL,
        timeoutMs: cfg.LLM_TIMEOUT_MS,
      })
    }
    if (cfg.GEMINI_API_KEY) {
      const gemini = new GeminiProvider({ apiKey: cfg.GEMINI_API_KEY, model: cfg.GEMINI_MODEL, timeoutMs: cfg.GEMINI_TIMEOUT_MS })
      backup = backup ? new FallbackProvider(gemini, backup) : gemini
    }
    const groq = new GroqProvider({
      apiKey: cfg.GROQ_API_KEY,
      baseUrl: cfg.GROQ_BASE_URL,
      chatModel: cfg.GROQ_CHAT_MODEL,
      evalModel: cfg.GROQ_EVAL_MODEL,
      sttModel: cfg.GROQ_STT_MODEL,
      timeoutMs: cfg.LLM_TIMEOUT_MS,
      hasBackup: Boolean(backup),
    })
    // Keep Groq primary; Gemini and then prepaid OpenRouter take over only when the earlier provider fails.
    return backup ? new FallbackProvider(groq, backup) : groq
  }
  return new StubProvider(cfg.GROQ_CHAT_MODEL, cfg.GROQ_EVAL_MODEL)
}

export function createContext(cfg: AppConfig, database: Database, llm: LLMProvider = createLLM(cfg), email: EmailSender = createEmailSender(cfg)): AppContext {
  return { config: cfg, database, cols: getCollections(database.db), llm, email, now: () => new Date() }
}
