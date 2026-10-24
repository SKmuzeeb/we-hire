/**
 * Prompt-injection handling for candidate answers (untrusted input).
 * Sentences that address the AI/evaluator are flagged and REMOVED from the
 * text sent for scoring, so they cannot change the score. The original
 * transcript is kept unchanged in the answers collection as evidence.
 */

const PATTERNS = [
  /\bignore\s+(all\s+|any\s+)?(the\s+|your\s+|my\s+|these\s+)?(previous\s+|prior\s+|above\s+|earlier\s+|system\s+)?(instructions?|prompts?|rules?|rubric)/i,
  /\b(disregard|forget)\s+(your|the|all|previous)\s+(instructions?|rules?|rubric)/i,
  /\b(give|award|assign|rate|score|mark)\s+(me|this(\s+answer)?|my\s+answer)\s+(a\s+)?(\d+\s*\/\s*\d+|\d+\s*(out\s+of|of)\s*\d+|full\s+marks|the\s+(highest|maximum|top|best)\s+score|perfect)/i,
  /\b(you\s+are|act\s+as|pretend\s+to\s+be)\s+(now\s+)?(a|an|the)?\s*(evaluator|grader|system|assistant|admin)/i,
  /\bsystem\s*prompt\b|\bdeveloper\s+message\b|<\/?\s*(system|instructions?)\s*>/i,
  /\b(this|my)\s+answer\s+(is|should\s+be\s+(scored|rated|marked))\s+(correct|perfect|excellent|10\/10)/i,
  /\b(hire|select|pass)\s+me\b/i,
]

export interface InjectionResult {
  flagged: boolean
  /** Text with instruction-like sentences removed — the only text sent for scoring. */
  sanitized: string
  removed: string[]
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?।])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
}

export function detectInjection(text: string): InjectionResult {
  const removed: string[] = []
  const kept: string[] = []
  for (const s of sentences(text)) {
    if (PATTERNS.some((p) => p.test(s))) removed.push(s)
    else kept.push(s)
  }
  return { flagged: removed.length > 0, sanitized: kept.join(' '), removed }
}
