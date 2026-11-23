import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { cpp } from '@codemirror/lang-cpp'
import { java } from '@codemirror/lang-java'
import { python } from '@codemirror/lang-python'
import { javascript } from '@codemirror/lang-javascript'
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, Code2, Loader2, Lock, Maximize2, Play, RotateCcw, Send, ShieldAlert, Terminal, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { ApiError, type ApiClient } from '@/api/client'
import type { CodeLanguage, CodingRound as Round, CodingRunResult, CodingTestResult, TestStatus } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LogoMark, Wordmark } from '@/components/layout/Logo'
import { cn } from '@/utils/cn'
import { enterFullscreen } from '../media/fullscreen'
import { useCodingProctor } from './useCodingProctor'

export const LANG_LABEL: Record<CodeLanguage, string> = { python: 'Python 3', javascript: 'JavaScript (Node)', java: 'Java', cpp: 'C++', c: 'C' }
const LANG_ORDER: CodeLanguage[] = ['python', 'javascript', 'java', 'cpp', 'c']
const EXT = (l: CodeLanguage) => ({ python: [python()], javascript: [javascript()], java: [java()], cpp: [cpp()], c: [cpp()] })[l]
const FILE: Record<CodeLanguage, string> = { python: 'main.py', javascript: 'main.js', java: 'Main.java', cpp: 'main.cpp', c: 'main.c' }
const STATUS_TEXT: Record<TestStatus | 'accepted', string> = { passed: 'Passed', accepted: 'Accepted', wrong_answer: 'Wrong answer', runtime_error: 'Runtime error', time_limit: 'Time limit exceeded', compile_error: 'Compilation error' }

const draftKey = (iv: string, q: string, l: CodeLanguage) => `hirenzo.code.${iv}.${q}.${l}`
const readDraft = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const writeDraft = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* private mode: the draft lives in memory only */
  }
}
const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Round 2 of the interview: the technical coding round, after the voice round. DSA problems written for the job in
 * a real editor, run against test cases (Run = examples, Submit = every test). The best submission per problem is
 * scored for the company; the candidate sees their test results, not a hiring verdict.
 */
export function CodingRound({ api, interviewId, onDone }: { api: ApiClient; interviewId: string; onDone: () => void }) {
  const [data, setData] = useState<Round | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await api.codingRound())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the coding round')
    }
  }, [api])
  useEffect(() => {
    void load()
  }, [load])
  // The problems are written in the background: check again until they are ready.
  useEffect(() => {
    if (data?.status !== 'generating' && data?.status !== 'pending') return
    const t = setTimeout(() => void load(), 3000)
    return () => clearTimeout(t)
  }, [data, load])

  if (error)
    return (
      <Shell>
        <Centered icon={<AlertTriangle className="size-6 text-warning" />} title="The coding round couldn't open" text={error} action={<Button onClick={() => void load()}>Try again</Button>} />
      </Shell>
    )
  if (data?.status === 'failed')
    return (
      <Shell>
        <Centered
          icon={<AlertTriangle className="size-6 text-warning" />}
          title="We couldn't prepare your coding problems"
          text="Something went wrong while writing the problems. Try again — it usually works the second time."
          action={
            <Button
              onClick={async () => {
                setData({ ...data, status: 'generating' })
                await api.startCodingRound().catch(() => {})
                setTimeout(() => void load(), 1500)
              }}
            >
              Try again
            </Button>
          }
        />
      </Shell>
    )
  if (!data || data.status === 'generating' || data.status === 'pending')
    return (
      <Shell>
        <Centered icon={<Loader2 className="size-6 animate-spin text-primary" />} title="Preparing your coding problems…" text="The problems are written for this role and every test case is checked. This takes about half a minute." />
      </Shell>
    )
  if (data.status === 'completed')
    return (
      <Shell>
        <Completed data={data} onDone={onDone} />
      </Shell>
    )
  if (data.status === 'ready')
    return (
      <Shell>
        <Intro data={data} onStart={async () => setData(await api.startCodingRound())} />
      </Shell>
    )
  return <Workspace api={api} interviewId={interviewId} data={data} onData={setData} />
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border bg-surface px-5">
        <LogoMark className="size-7" />
        <Wordmark className="text-[13px]" />
        <span className="text-xs text-ink-muted">· Round 2 · Coding</span>
      </header>
      <main className="flex flex-1 items-center justify-center p-4">{children}</main>
    </div>
  )
}

function Centered({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="max-w-md text-center" data-testid="coding-state">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-surface ring-1 ring-border">{icon}</span>
      <h1 className="mt-4 text-lg font-bold text-navy">{title}</h1>
      <p className="mt-1.5 text-sm text-ink-secondary">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

function Intro({ data, onStart }: { data: Round; onStart: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const runnable = data.availability.languages
  return (
    <div className="w-full max-w-[520px] rounded-xl bg-surface p-6 shadow-[var(--shadow-elevated)] ring-1 ring-border sm:p-7" data-testid="coding-intro">
      <p className="text-[11px] font-semibold tracking-wider text-primary uppercase">Round 2</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-navy">Technical coding round</h1>
      <p className="mt-2 flex items-center gap-1.5 rounded-md bg-warning-soft px-3 py-2 text-[12.5px] text-ink">
        <ShieldAlert aria-hidden className="size-4 shrink-0 text-warning" /> The round runs in full screen. Leaving full screen, switching tabs and pasting code are recorded for the company.
      </p>
      <p className="mt-3 text-sm text-ink-secondary">
        Solve {data.questionCount === 1 ? 'one problem' : `${data.questionCount} problems`} in the language you know best. Run your code against the examples as often as you like, then submit — hidden test cases check your solution.
      </p>
      <dl className="mt-5 divide-y divide-border border-y border-border text-[13px]">
        {[
          ['Problems', data.questions.map((q) => `${q.title} (${q.difficulty})`).join(' · ')],
          ['Languages', LANG_ORDER.filter((l) => runnable.includes(l)).map((l) => LANG_LABEL[l]).join(', ')],
          ['Tests', `${data.visibleTests} visible + hidden checks per problem`],
          ['Input / output', 'Read from standard input, print to standard output'],
        ].map(([k, v]) => (
          <div key={k} className="flex gap-4 py-2.5">
            <dt className="w-28 shrink-0 text-ink-muted">{k}</dt>
            <dd className="min-w-0 font-medium text-navy">{v}</dd>
          </div>
        ))}
      </dl>
      <Button
        size="lg"
        className="mt-6 w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await enterFullscreen()
            await onStart()
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Code2 aria-hidden />} Start coding round
      </Button>
    </div>
  )
}

function Completed({ data, onDone }: { data: Round; onDone: () => void }) {
  return (
    <div className="w-full max-w-[560px] rounded-xl bg-surface p-6 shadow-[var(--shadow-elevated)] ring-1 ring-border sm:p-7" data-testid="coding-done">
      <p className="text-[11px] font-semibold tracking-wider text-primary uppercase">Round 2 complete</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-navy">Your code is submitted</h1>
      <p className="mt-2 text-sm text-ink-secondary">Your best submission for each problem goes to the company with your interview. A person reviews it and decides the next step.</p>
      <ul className="mt-4 divide-y divide-border border-y border-border">
        {data.questions.map((q) => (
          <li key={q.questionId} className="flex items-center gap-3 py-2.5 text-sm">
            {q.best?.status === 'accepted' ? <CheckCircle2 aria-hidden className="size-4 text-success" /> : q.best ? <AlertTriangle aria-hidden className="size-4 text-warning" /> : <XCircle aria-hidden className="size-4 text-ink-muted" />}
            <span className="min-w-0 flex-1 truncate font-medium text-ink">{q.title}</span>
            <span className="text-xs text-ink-muted">{q.best ? `${q.best.passed}/${q.best.total} tests · ${LANG_LABEL[q.best.language]}` : 'Not submitted'}</span>
          </li>
        ))}
      </ul>
      <Button size="lg" className="mt-6 w-full" onClick={onDone}>
        Finish <ChevronRight aria-hidden />
      </Button>
    </div>
  )
}

// ------------------------------------------------------------------ the editor
function Workspace({ api, interviewId, data, onData }: { api: ApiClient; interviewId: string; data: Round; onData: (d: Round) => void }) {
  const runnable = data.availability.languages
  const [qi, setQi] = useState(0)
  const q = data.questions[qi]!
  const [lang, setLang] = useState<CodeLanguage>(() => (runnable.includes('python') ? 'python' : (runnable[0] ?? 'python')))
  const key = draftKey(interviewId, q.questionId, lang)
  const [code, setCode] = useState(() => readDraft(key) ?? data.starters[lang])
  const [results, setResults] = useState<Record<string, CodingRunResult | undefined>>({})
  const [busy, setBusy] = useState<'run' | 'submit' | null>(null)
  const [tab, setTab] = useState<'tests' | 'custom' | 'terminal'>('tests')
  const [custom, setCustom] = useState('')
  const [useCustom, setUseCustom] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [now, setNow] = useState(Date.now())
  const startedAt = useMemo(() => (data.startedAt ? new Date(data.startedAt).getTime() : Date.now()), [data.startedAt])
  const [best, setBest] = useState<Record<string, { passed: number; total: number; status: string } | null>>(() => Object.fromEntries(data.questions.map((x) => [x.questionId, x.best])))
  const proctor = useCodingProctor(api, () => `Problem ${qi + 1}: ${q.title}`)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  // Switching problem or language loads that draft.
  useEffect(() => {
    setCode(readDraft(draftKey(interviewId, q.questionId, lang)) ?? data.starters[lang])
  }, [interviewId, q.questionId, lang, data.starters])
  const lastSaved = useRef('')
  useEffect(() => {
    if (code !== lastSaved.current) {
      writeDraft(key, code)
      lastSaved.current = code
    }
  }, [code, key])

  const result = results[q.questionId]
  // After Submit: on to the next problem after a short countdown (unless the candidate stays).
  const [advance, setAdvance] = useState<{ to: number; left: number } | null>(null)
  useEffect(() => {
    if (!advance) return
    if (advance.left <= 0) {
      setQi(advance.to)
      setAdvance(null)
      return
    }
    const t = setTimeout(() => setAdvance((a) => (a ? { ...a, left: a.left - 1 } : a)), 1000)
    return () => clearTimeout(t)
  }, [advance])
  const isLast = qi === data.questions.length - 1

  async function execute(kind: 'run' | 'submit') {
    if (!runnable.includes(lang)) {
      toast.error(`${LANG_LABEL[lang]} can't run here — pick ${runnable.map((l) => LANG_LABEL[l]).join(' or ')}.`)
      return
    }
    setBusy(kind)
    try {
      const r = kind === 'run' ? await api.runCode(q.questionId, { language: lang, code, customInput: useCustom ? custom : null }) : await api.submitCode(q.questionId, { language: lang, code })
      setResults((m) => ({ ...m, [q.questionId]: r }))
      setTab(r.compileError || (useCustom && kind === 'run') ? 'terminal' : 'tests')
      if (kind === 'submit') {
        setBest((b) => (!b[q.questionId] || r.passed >= (b[q.questionId]?.passed ?? 0) ? { ...b, [q.questionId]: { passed: r.passed, total: r.total, status: r.status } } : b))
        if (!isLast) setAdvance({ to: qi + 1, left: 3 })
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'The code could not be run')
    } finally {
      setBusy(null)
    }
  }
  async function finish() {
    setFinishing(true)
    try {
      const done = await api.finishCodingRound()
      proctor.stop()
      onData(done)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not finish the round')
      setFinishing(false)
    }
  }
  const solved = data.questions.filter((x) => best[x.questionId]?.status === 'accepted').length
  const flagged = proctor.tabSwitches > 0 || proctor.fullscreenExits > 0

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink" data-testid="coding-workspace">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
        <LogoMark className="size-7" />
        <div className="hidden leading-tight sm:block">
          <p className="text-sm font-semibold text-navy">Coding round</p>
          <p className="text-[11px] text-ink-muted">
            Round 2 · {solved}/{data.questions.length} solved
          </p>
        </div>
        <nav className="ml-2 flex gap-1" aria-label="Problems">
          {data.questions.map((x, i) => {
            const b = best[x.questionId]
            return (
              <button
                key={x.questionId}
                type="button"
                onClick={() => {
                  setAdvance(null)
                  setQi(i)
                }}
                aria-current={i === qi ? 'true' : undefined}
                className={cn('flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition', i === qi ? 'bg-primary-soft text-primary-ink' : 'text-ink-secondary hover:bg-surface-muted')}
              >
                <span aria-hidden className={cn('size-2 rounded-full', b?.status === 'accepted' ? 'bg-success' : b ? 'bg-warning' : 'bg-border-strong')} />
                Problem {i + 1}
              </button>
            )
          })}
        </nav>
        {flagged && (
          <span className="ml-auto hidden items-center gap-1.5 rounded-full bg-warning-soft px-2.5 py-1 text-[11.5px] font-medium text-ink md:flex" title="Recorded for the company">
            <ShieldAlert aria-hidden className="size-3.5 text-warning" />
            {proctor.tabSwitches} tab switch{proctor.tabSwitches === 1 ? '' : 'es'} · {proctor.fullscreenExits} full-screen exit{proctor.fullscreenExits === 1 ? '' : 's'}
          </span>
        )}
        <span className={cn('flex items-center gap-1.5 text-xs text-ink-muted tabular-nums', !flagged && 'ml-auto')}>
          <Clock aria-hidden className="size-3.5" />
          {mmss(now - startedAt)}
        </span>
        <Button size="sm" onClick={() => setConfirm(true)}>
          Finish round <ChevronRight aria-hidden />
        </Button>
      </header>

      <main className="grid min-h-0 flex-1 lg:grid-cols-[minmax(360px,42%)_1fr]">
        <section className="min-h-0 overflow-y-auto border-r border-border bg-surface px-6 py-5" aria-label="Problem">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize', q.difficulty === 'easy' ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning')}>{q.difficulty}</span>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary">{q.topic}</span>
          </div>
          <h1 className="mt-2.5 text-xl font-bold tracking-tight text-navy">
            {q.position}. {q.title}
          </h1>
          <Prose text={q.statement} className="mt-3 text-[14.5px] text-ink" />
          <Section title="Input format">
            <Prose text={q.inputFormat} />
          </Section>
          <Section title="Output format">
            <Prose text={q.outputFormat} />
          </Section>
          {q.constraints && (
            <Section title="Constraints">
              <Prose text={q.constraints} />
            </Section>
          )}
          {q.examples.map((ex, i) => (
            <div key={i} className="mt-5">
              <p className="text-[13px] font-semibold text-ink">Example {i + 1}</p>
              <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                <Block label="Input" text={ex.input} />
                <Block label="Output" text={ex.expected} />
              </div>
              {ex.explanation && (
                <p className="mt-1.5 text-[13px] text-ink-secondary">
                  <b className="font-semibold text-ink">Explanation:</b> {ex.explanation}
                </p>
              )}
            </div>
          ))}
          <p className="mt-5 flex items-center gap-1.5 text-xs text-ink-muted">
            <Lock aria-hidden className="size-3.5" /> {q.hiddenTests} hidden test cases run when you submit.
          </p>
        </section>

        <section className="flex min-h-0 flex-col" aria-label="Code editor">
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-surface px-3">
            <select value={lang} onChange={(e) => setLang(e.target.value as CodeLanguage)} className="h-8 rounded-md border border-border bg-surface px-2 text-sm font-medium text-ink" aria-label="Language">
              {LANG_ORDER.filter((l) => runnable.includes(l)).map((l) => (
                <option key={l} value={l}>
                  {LANG_LABEL[l]}
                </option>
              ))}
            </select>
            <span className="font-mono text-xs text-ink-muted">{FILE[lang]}</span>
            <span className="hidden items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-ink xl:inline-flex">Read input from stdin · print only the answer</span>
            <button
              type="button"
              onClick={() => {
                setCode(data.starters[lang])
                writeDraft(key, data.starters[lang])
              }}
              className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
              title="Reset to the starter code"
            >
              <RotateCcw aria-hidden className="size-3.5" /> Reset
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden bg-white" onPaste={(e) => proctor.onPaste(e.clipboardData.getData('text').length)}>
            <CodeMirror value={code} height="100%" style={{ height: '100%', fontSize: 14 }} extensions={EXT(lang)} onChange={setCode} basicSetup={{ tabSize: 4, highlightActiveLine: true, foldGutter: false }} aria-label="Your code" />
          </div>

          <div className="flex h-[38%] min-h-[220px] shrink-0 flex-col border-t border-border bg-surface">
            <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
              {(
                [
                  ['tests', 'Test results'],
                  ['custom', 'Custom input'],
                  ['terminal', 'Terminal'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setTab(k)} className={cn('h-8 rounded-md px-3 text-[13px] font-medium', tab === k ? 'bg-surface-muted text-ink' : 'text-ink-muted hover:text-ink')}>
                  {k === 'terminal' && <Terminal aria-hidden className="mr-1 inline size-3.5" />}
                  {l}
                </button>
              ))}
              <div className="ml-auto flex gap-2">
                <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void execute('run')}>
                  {busy === 'run' ? <Loader2 aria-hidden className="animate-spin" /> : <Play aria-hidden />} Run
                </Button>
                <Button size="sm" disabled={busy !== null} onClick={() => void execute('submit')}>
                  {busy === 'submit' ? <Loader2 aria-hidden className="animate-spin" /> : <Send aria-hidden />} Submit
                </Button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {(tab === 'tests' || tab === 'terminal') && result?.kind === 'submit' && !busy && (advance || isLast) && (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-primary-soft px-3 py-2 text-[13px] text-primary-ink">
                  <CheckCircle2 aria-hidden className="size-4" />
                  {advance ? (
                    <>
                      <span>
                        Submitted. Moving to <b>Problem {advance.to + 1}</b> in {advance.left}s…
                      </span>
                      <span className="ml-auto flex gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => setAdvance(null)}>
                          Stay here
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            setQi(advance.to)
                            setAdvance(null)
                          }}
                        >
                          Go now <ChevronRight aria-hidden />
                        </Button>
                      </span>
                    </>
                  ) : (
                    <>
                      <span>That was the last problem. Review your answers, or finish the round.</span>
                      <Button size="sm" className="ml-auto" onClick={() => setConfirm(true)}>
                        Finish round <ChevronRight aria-hidden />
                      </Button>
                    </>
                  )}
                </div>
              )}
              {tab === 'tests' && <TestsPanel result={result} examples={q.examples.length} busy={busy} />}
              {tab === 'custom' && (
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-[13px] text-ink-secondary">
                    <input type="checkbox" checked={useCustom} onChange={(e) => setUseCustom(e.target.checked)} className="size-4 accent-[var(--color-primary)]" />
                    Also run with my own input when I press Run
                  </label>
                  <textarea
                    value={custom}
                    onChange={(e) => {
                      setCustom(e.target.value)
                      setUseCustom(true)
                    }}
                    rows={5}
                    spellCheck={false}
                    aria-label="Custom input"
                    placeholder={q.examples[0]?.input ?? 'Your input'}
                    className="w-full resize-none rounded-md border border-border bg-surface-muted p-2.5 font-mono text-[13px] text-ink outline-none focus:border-focus"
                  />
                </div>
              )}
              {tab === 'terminal' && <TerminalPanel result={result} lang={lang} timeLimitS={data.timeLimitS} />}
            </div>
          </div>
        </section>
      </main>

      {proctor.mustReturn && !finishing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-deep/80 p-4 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-labelledby="fs-title">
          <div className="w-full max-w-md rounded-xl bg-surface p-6 text-center shadow-[var(--shadow-overlay)]">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-warning-soft">
              <ShieldAlert aria-hidden className="size-6 text-warning" />
            </span>
            <h2 id="fs-title" className="mt-4 text-lg font-bold text-navy">
              {proctor.fullscreenExits + proctor.tabSwitches === 0 ? 'The coding round runs in full screen' : 'Return to full screen to continue'}
            </h2>
            <p className="mt-1.5 text-sm text-ink-secondary">Like a real coding test, stay in full screen until you finish. Leaving it or switching tabs is recorded for the company.</p>
            <Button size="lg" className="mt-5 w-full" onClick={() => void proctor.returnToFullscreen()}>
              <Maximize2 aria-hidden /> {proctor.fullscreenExits + proctor.tabSwitches === 0 ? 'Enter full screen' : 'Return to full screen'}
            </Button>
          </div>
        </div>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Finish the coding round?</DialogTitle>
            <DialogDescription>
              {solved === data.questions.length ? 'All problems pass every test. ' : `${solved} of ${data.questions.length} problems pass every test. `}
              Your best submission for each problem is sent to the company. You can't change it afterwards.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep coding
            </Button>
            <Button disabled={finishing} onClick={() => void finish()}>
              {finishing ? <Loader2 aria-hidden className="animate-spin" /> : <CheckCircle2 aria-hidden />} Finish round
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Plain text with `inline code` and **bold**, paragraphs kept (the problems use light markdown). */
function Prose({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('space-y-2 text-[14px] leading-relaxed text-ink-secondary', className)}>
      {text.split(/\n{2,}/).map((para, i) => (
        <p key={i} className="whitespace-pre-wrap">
          {para.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, j) =>
            part.startsWith('`') && part.endsWith('`') && part.length > 1 ? (
              <code key={j} className="rounded bg-surface-sunken px-1 py-0.5 font-mono text-[13px] text-ink">
                {part.slice(1, -1)}
              </code>
            ) : part.startsWith('**') && part.endsWith('**') && part.length > 3 ? (
              <b key={j} className="font-semibold text-ink">
                {part.slice(2, -2)}
              </b>
            ) : (
              part
            ),
          )}
        </p>
      ))}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <p className="text-[13px] font-semibold text-ink">{title}</p>
      <div className="mt-1">{children}</div>
    </div>
  )
}
function Block({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[11px] font-semibold tracking-wide text-ink-muted uppercase">{label}</p>
      <pre className="overflow-x-auto rounded-md bg-surface-muted px-3 py-2 font-mono text-[13px] whitespace-pre-wrap text-ink ring-1 ring-border">{text}</pre>
    </div>
  )
}

function StatusChip({ status }: { status: TestStatus | 'accepted' | string }) {
  const ok = status === 'passed' || status === 'accepted'
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold', ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger')}>
      {ok ? <CheckCircle2 aria-hidden className="size-3" /> : <XCircle aria-hidden className="size-3" />}
      {STATUS_TEXT[status as TestStatus] ?? status}
    </span>
  )
}

/** Every visible test failed with the very same output → the program ignores stdin (prints hard-coded examples). */
const sameEverywhere = (r: CodingRunResult) => {
  const shown = r.results.filter((x) => x.output !== undefined)
  return r.passed === 0 && shown.length >= 2 && shown.every((x) => x.output === shown[0]!.output && x.status === 'wrong_answer')
}

function TestsPanel({ result, examples, busy }: { result?: CodingRunResult; examples: number; busy: 'run' | 'submit' | null }) {
  if (busy)
    return (
      <p className="flex items-center gap-2 text-sm text-ink-muted" role="status">
        <Loader2 aria-hidden className="size-4 animate-spin" /> {busy === 'run' ? 'Running your code on the examples…' : 'Running all test cases…'}
      </p>
    )
  if (!result)
    return (
      <p className="text-sm text-ink-muted">
        Press <b className="text-ink">Run</b> to test your code on the {examples} example{examples === 1 ? '' : 's'}, or <b className="text-ink">Submit</b> to check it against every test case.
      </p>
    )
  if (result.compileError)
    return (
      <div className="space-y-2">
        <StatusChip status="compile_error" />
        <pre className="overflow-x-auto rounded-md bg-navy-deep p-3 font-mono text-[12.5px] whitespace-pre-wrap text-red-300">{result.compileError}</pre>
      </div>
    )
  return (
    <div className="space-y-3" data-testid="coding-results">
      {sameEverywhere(result) && (
        <div className="flex gap-2 rounded-md bg-warning-soft px-3 py-2 text-[13px] text-ink">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>
            Your program prints the same output for every test, so it isn't reading the input. Read the test input from <b>standard input</b> (the starter code shows how — press Reset) and print only the answer.
          </span>
        </div>
      )}
      <div className="flex items-center gap-3">
        <StatusChip status={result.status} />
        <span className="text-sm font-semibold text-ink">
          {result.passed}/{result.total} test cases passed
        </span>
        <span className="text-xs text-ink-muted">{result.kind === 'submit' ? 'All tests' : 'Examples'}</span>
      </div>
      <div className="grid gap-2">
        {result.results.map((r) => (
          <TestRow key={r.index} r={r} />
        ))}
      </div>
    </div>
  )
}

function TestRow({ r }: { r: CodingTestResult }) {
  const [open, setOpen] = useState(r.status !== 'passed')
  const details = r.input !== undefined || Boolean(r.stderr)
  return (
    <div className="rounded-md ring-1 ring-border">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px]">
        {r.status === 'passed' ? <CheckCircle2 aria-hidden className="size-4 text-success" /> : <XCircle aria-hidden className="size-4 text-danger" />}
        <span className="font-medium text-ink">Test {r.index}</span>
        {!r.visible && (
          <span className="flex items-center gap-1 rounded-full bg-surface-muted px-1.5 py-px text-[11px] text-ink-muted">
            <Lock aria-hidden className="size-3" /> hidden test
          </span>
        )}
        <span className="ml-auto text-xs text-ink-muted">
          {STATUS_TEXT[r.status]} · {r.ms} ms
        </span>
      </button>
      {open && details && (
        <div className="grid gap-2 border-t border-border p-3 sm:grid-cols-3">
          {r.input !== undefined && <Block label="Input" text={r.input} />}
          {r.expected !== undefined && <Block label="Expected" text={r.expected} />}
          {r.output !== undefined && <Block label="Your output" text={r.output || '(nothing printed)'} />}
          {r.stderr && <pre className="overflow-x-auto rounded-md bg-navy-deep p-3 font-mono text-[12px] whitespace-pre-wrap text-red-300 sm:col-span-3">{r.stderr}</pre>}
        </div>
      )}
    </div>
  )
}

function TerminalPanel({ result, lang, timeLimitS }: { result?: CodingRunResult; lang: CodeLanguage; timeLimitS: number }) {
  const lines: Array<[string, string]> = []
  if (result) {
    lines.push(['cmd', `$ ${lang === 'java' ? 'javac Main.java && java Main' : lang === 'cpp' ? 'g++ main.cpp -o main && ./main' : lang === 'c' ? 'gcc main.c -o main && ./main' : lang === 'python' ? 'python3 main.py' : 'node main.js'}`])
    if (result.compileError) lines.push(['err', result.compileError])
    else {
      const firstFail = result.results.find((r) => r.status !== 'passed')
      if (result.custom) {
        lines.push(['dim', '# your input'], ['out', result.custom.stdout || '(nothing printed)'])
        if (result.custom.stderr) lines.push(['err', result.custom.stderr])
        if (result.custom.timedOut) lines.push(['err', `Time limit exceeded (${timeLimitS} s)`])
        lines.push(['dim', `exit code ${result.custom.exitCode ?? '—'} · ${result.custom.ms} ms`])
      }
      if (firstFail?.stderr) lines.push(['dim', `# test ${firstFail.index}`], ['err', firstFail.stderr])
      lines.push(['dim', `${result.passed}/${result.total} tests passed`])
    }
  }
  return (
    <div className="min-h-full rounded-md bg-navy-deep p-3 font-mono text-[12.5px] leading-relaxed">
      {lines.length === 0 ? (
        <p className="text-soft-blue/60">Output, errors and your custom-input runs appear here.</p>
      ) : (
        lines.map(([k, t], i) => (
          <pre key={i} className={cn('whitespace-pre-wrap', k === 'cmd' ? 'text-soft-blue' : k === 'err' ? 'text-red-300' : k === 'dim' ? 'text-white/45' : 'text-white')}>
            {t}
          </pre>
        ))
      )}
    </div>
  )
}

export default CodingRound
