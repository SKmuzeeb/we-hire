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
