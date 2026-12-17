const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * True when recognised "speech" is really the interviewer's own voice coming back through the speakers: most of
 * its words (at least 3) appear in what the interviewer just said. Such text is not recorded as an answer.
 */
export function isEcho(heard: string, interviewerSaid: string | null | undefined) {
  if (!interviewerSaid) return false
  const h = words(heard)
  if (h.length < 3) return false
  const said = new Set(words(interviewerSaid))
  return h.filter((w) => said.has(w)).length / h.length >= 0.7
}

/** A short, standalone pause request is not an interview answer. */
export function isThinkingRequest(heard: string) {
  const text = heard
    .trim()
    .toLowerCase()
    .replace(/[,!?…]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/g, '')
    .trim()
  return text.length <= 80 && /^(?:(?:no|okay|ok|uh|um|sure)\s+)*(?:wait(?:\s+(?:(?:a|just a)\s+)?(?:moment|minute|second))?|hold on(?:\s+(?:a\s+)?moment)?|give me\s+(?:just\s+)?(?:a\s+)?(?:moment|minute|second)|let me\s+(?:think|remember)(?:\s+for\s+(?:a\s+)?(?:moment|minute|second))?|one\s+sec(?:ond)?|just\s+a\s+second|not yet|i need\s+(?:a moment|a second|to think))(?:\s+please)?$/i.test(text)
}
