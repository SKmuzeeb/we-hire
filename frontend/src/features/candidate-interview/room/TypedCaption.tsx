import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/utils/cn'

/** Roughly how fast the browser voice speaks (characters per second), and how fast to type when it is silent. */
const SPEAKING_CPS = 15
const SILENT_CPS = 55

/**
 * Technical terms in the question (API, React.memo, SQL, Node.js, C#…) are highlighted when the interviewer
 * says them. Only taken from the question text the candidate already sees, never from the hidden key points.
 */
export function termsOf(question: string): Set<string> {
  const out = new Set<string>()
  for (const sentence of sentencesOf(question)) {
    sentence.split(/\s+/).forEach((raw, i) => {
      const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}#+]+$/gu, '')
      if (w.length < 2) return
      // Acronyms and code-like words (SQL, useMemo, React.memo, C#, Node.js, HTTP2), and product names: a capitalised word mid-sentence (React, Docker).
      if (/[A-Z].*[A-Z]|[a-z][A-Z]|\.\w|[#+]|\d/.test(w) || (i > 0 && /^[A-Z][a-z]/.test(w))) out.add(w.toLowerCase())
    })
  }
  return out
}

/** Sentences end at . ! ? followed by a space or the end, so "React.memo" or "Node.js" does not end one. */
const sentencesOf = (text: string) => (text.match(/[\s\S]*?(?:[.!?]+(?=\s|$)|$)\s*/g) ?? []).filter((s) => s.length > 0)

interface Token {
  text: string
  /** 'lead' = "Question 2 of 5."; 'ask' = part of a question sentence; 'say' = everything else. */
  role: 'lead' | 'ask' | 'say'
  term: boolean
}

function tokenize(text: string, terms: Set<string>): Token[] {
  const tokens: Token[] = []
  // Sentences that end with "?" are the question itself; the rest (a reaction, a greeting) is set lighter.
  // "Question 2 of 5." becomes a small gradient label wherever it appears (after a reaction, too).
  for (const sentence of sentencesOf(text)) {
    if (/^Question \d+ of \d+\.$/.test(sentence.trim())) {
      tokens.push({ text: sentence, role: 'lead', term: false })
      continue
    }
    const ask = sentence.trim().endsWith('?')
    for (const part of sentence.split(/(\s+)/)) {
      if (!part) continue
      const bare = part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}#+]+$/gu, '').toLowerCase()
      tokens.push({ text: part, role: ask ? 'ask' : 'say', term: !!bare && terms.has(bare) })
    }
  }
  return tokens
}

/**
 * The interviewer's line, typed as it is spoken: at speaking pace while the voice plays, and finished at once
 * when the voice stops. The full text is always available to screen readers.
 */
export function TypedCaption({ text, speaking, question }: { text: string; speaking: boolean; question: string }) {
  const [shown, setShown] = useState(0)
  const speakingRef = useRef(speaking)
  const wasSpeaking = useRef(false)
  const tokens = useMemo(() => tokenize(text, termsOf(question)), [text, question])

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(text.length)
      return
    }
    setShown(0)
    let last = performance.now()
    let n = 0
    const timer = setInterval(() => {
      const now = performance.now()
      n = Math.min(text.length, n + ((now - last) / 1000) * (speakingRef.current ? SPEAKING_CPS : SILENT_CPS))
      last = now
      setShown(Math.floor(n))
      if (n >= text.length) clearInterval(timer)
    }, 33)
    return () => clearInterval(timer)
  }, [text])

  // When the voice finishes, show the rest at once.
  useEffect(() => {
    speakingRef.current = speaking
    if (wasSpeaking.current && !speaking) setShown(text.length)
    wasSpeaking.current = speaking
  }, [speaking, text.length])

  let left = shown
  const typing = shown < text.length
  return (
    <>
      <p aria-hidden className="text-left text-2xl leading-snug font-medium tracking-tight text-balance sm:text-[1.75rem]">
        {tokens.map((t, i) => {
          if (left <= 0) return null
          const part = t.text.slice(0, left)
          left -= t.text.length
          if (/^\s+$/.test(part)) return part
          return (
            <span
              key={i}
              className={cn(
                'motion-safe:animate-[wh-word-in_.3s_ease-out_both]',
                t.role === 'lead' && 'my-1.5 block w-fit bg-gradient-to-r from-primary to-accent bg-clip-text text-sm font-bold tracking-wider text-transparent uppercase',
                t.role === 'say' && 'text-ink-secondary',
                t.role === 'ask' && 'font-semibold text-ink',
                t.term && 'bg-gradient-to-r from-primary to-accent bg-clip-text font-bold text-transparent',
              )}
            >
              {part}
            </span>
          )
        })}
        {typing && <span className="ml-0.5 inline-block h-[1.1em] w-[3px] translate-y-[0.18em] rounded-full bg-primary motion-safe:animate-[wh-caret_1s_steps(2)_infinite]" />}
      </p>
      <p className="sr-only" aria-live="polite">
        {text}
      </p>
    </>
  )
}
