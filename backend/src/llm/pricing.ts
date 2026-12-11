/**
 * Groq on-demand prices (USD). Defaults as published by third-party trackers
 * in Oct 2026 — verify on https://console.groq.com/docs/models and override
 * with env vars if they change:
 *   gpt-oss-20b:  $0.075 / 1M input, $0.30 / 1M output
 *   gpt-oss-120b: $0.15  / 1M input, $0.60 / 1M output
 *   whisper-large-v3-turbo: $0.04 / audio hour
 */
export interface ModelPrice {
  inputPerM: number
  outputPerM: number
  audioPerHour: number
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d)

export function priceTable(env: Record<string, string | undefined> = process.env): Record<string, ModelPrice> {
  return {
    'openai/gpt-oss-20b': { inputPerM: num(env.PRICE_GPT_OSS_20B_IN, 0.075), outputPerM: num(env.PRICE_GPT_OSS_20B_OUT, 0.3), audioPerHour: 0 },
    'openai/gpt-oss-120b': { inputPerM: num(env.PRICE_GPT_OSS_120B_IN, 0.15), outputPerM: num(env.PRICE_GPT_OSS_120B_OUT, 0.6), audioPerHour: 0 },
    'whisper-large-v3-turbo': { inputPerM: 0, outputPerM: 0, audioPerHour: num(env.PRICE_WHISPER_TURBO_HOUR, 0.04) },
  }
}

/** Cost of one call. Stub calls are priced "as if" on the configured Groq model so load runs project real cost. */
export function costUsd(model: string, usage: { inputTokens: number; outputTokens: number; audioSeconds: number; costUsd?: number }, table = priceTable()): number {
  if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd >= 0) return Math.round(usage.costUsd * 1e8) / 1e8
  const p = table[model.replace(/^groq:/, '')]
  if (!p) return 0
  const cost = (usage.inputTokens / 1e6) * p.inputPerM + (usage.outputTokens / 1e6) * p.outputPerM + (usage.audioSeconds / 3600) * p.audioPerHour
  return Math.round(cost * 1e8) / 1e8
}
