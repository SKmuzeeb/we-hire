import { useState } from 'react'
import { ChevronDown, Quote, RefreshCw, Sparkles, UserRound } from 'lucide-react'
import type { ApiClient } from '@/api/client'
import type { HonestyLevel, PersonalityReport, PersonalityTrait, TraitLevel } from '@/api/types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/utils/format'

const TRAIT: Record<PersonalityTrait, string> = {
  communication: 'Communication',
  structured_thinking: 'Structured thinking',
  ownership: 'Ownership',
  collaboration: 'Collaboration',
  adaptability: 'Adaptability',
  confidence: 'Confidence',
}
type InsightLevel = TraitLevel | HonestyLevel
const LEVEL: Record<InsightLevel, { label: string; fill: number; tone: BadgeTone; short: string; stroke: string; text: string }> = {
  high: { label: 'High', fill: 1, tone: 'success', short: 'H', stroke: 'stroke-success', text: 'text-success' },
  moderate: { label: 'Moderate', fill: 0.67, tone: 'warning', short: 'M', stroke: 'stroke-warning', text: 'text-warning' },
  low: { label: 'Low', fill: 0.34, tone: 'danger', short: 'L', stroke: 'stroke-danger', text: 'text-danger' },
  not_enough_evidence: { label: 'Not enough evidence', fill: 0, tone: 'neutral', short: '—', stroke: 'stroke-ink-muted', text: 'text-ink-muted' },
  unclear: { label: 'Unclear', fill: 0, tone: 'neutral', short: '?', stroke: 'stroke-ink-muted', text: 'text-ink-muted' },
}

function LevelCircle({ label, level }: { label: string; level: InsightLevel }) {
  const config = LEVEL[level]
  const radius = 19
  const circumference = 2 * Math.PI * radius

  return (
    <span role="img" aria-label={`${label} level: ${config.label}`} className={`relative grid size-12 shrink-0 place-items-center ${config.text}`}>
      <svg aria-hidden className="absolute inset-0 size-full -rotate-90" viewBox="0 0 48 48">
        <circle cx="24" cy="24" r={radius} fill="none" className="stroke-surface-sunken" strokeWidth="4" />
        <circle
          cx="24"
          cy="24"
          r={radius}
          fill="none"
          className={`${config.stroke} transition-[stroke-dashoffset] duration-300`}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - config.fill)}
        />
      </svg>
      <span aria-hidden className="relative text-xs font-semibold">{config.short}</span>
    </span>
  )
}

/** Personality, work style and honesty for the reviewer. Shows a Generate button when it does not exist yet. */
export function PersonalityCard({ api, reportId, initial, canGenerate }: { api: ApiClient; reportId: string; initial: PersonalityReport | null; canGenerate: boolean }) {
  const [p, setP] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const generate = async () => {
    setBusy(true)
    setError(null)
    try {
      setP(await api.generatePersonality(reportId))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate the report')
    } finally {
      setBusy(false)
    }
  }
  const honestyLevel = p ? LEVEL[p.honesty.level] : null
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <UserRound aria-hidden className="size-4" />
            Personality &amp; honesty
          </CardTitle>
          <CardDescription>AI observations from what the candidate said, with their own words as evidence. Not a psychometric test, and never part of the score.</CardDescription>
        </div>
        {canGenerate && (
          <Button size="sm" variant={p ? 'ghost' : 'secondary'} disabled={busy} onClick={() => void generate()}>
            {p ? <RefreshCw aria-hidden /> : <Sparkles aria-hidden />}
            {busy ? 'Working…' : p ? 'Regenerate' : 'Generate'}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {!p ? (
          <p className="text-sm text-ink-secondary">{busy ? 'Reading the answers…' : 'Not generated yet. It is made automatically after scoring; you can also generate it now.'}</p>
        ) : (
          <>
            <section aria-label="Honesty">
              <details className="group rounded-xl border border-border bg-surface">
                <summary className="flex cursor-pointer list-none items-center gap-3 p-3 [&::-webkit-details-marker]:hidden">
                  <LevelCircle label="Honesty" level={p.honesty.level} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">Honesty</span>
                    <span className="block text-xs text-ink-muted">AI observation · open for details</span>
                  </span>
                  <Badge tone={honestyLevel!.tone}>{honestyLevel!.label}</Badge>
                  <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
                </summary>
                <div className="space-y-2 border-t border-border px-4 py-3">
                  {p.honesty.level !== p.honesty.candor && (
                    <p className="text-xs text-ink-muted">
                      (answers alone: {LEVEL[p.honesty.candor].label.toLowerCase()}; lowered by integrity signals)
                    </p>
                  )}
                  {p.honesty.reasons.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-5 text-sm text-ink-secondary">
                      {p.honesty.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                    </ul>
                  ) : (
                    <p className="text-sm text-ink-muted">No additional honesty details were generated.</p>
                  )}
                </div>
              </details>
            </section>

            <section aria-label="Traits">
              <ul className="grid gap-2 sm:grid-cols-2">
                {p.traits.map((trait) => {
                  const level = LEVEL[trait.level]
                  const label = TRAIT[trait.trait]
                  return (
                    <li key={trait.trait}>
                      <details className="group h-full rounded-xl border border-border bg-surface">
                        <summary className="flex cursor-pointer list-none items-center gap-3 p-3 [&::-webkit-details-marker]:hidden">
                          <LevelCircle label={label} level={trait.level} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-ink">{label}</span>
                            <span className="block text-xs text-ink-muted">Open for evidence</span>
                          </span>
                          <Badge tone={level.tone}>{level.label}</Badge>
                          <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
                        </summary>
                        <div className="space-y-2 border-t border-border px-3 py-3">
                          <p className="text-sm leading-relaxed text-ink-secondary">{trait.summary}</p>
                          {trait.evidence.length > 0 ? (
                            <ul className="space-y-2">
                              {trait.evidence.map((quote) => (
                                <li key={quote} className="flex gap-1.5 text-xs text-ink-muted">
                                  <Quote aria-hidden className="mt-0.5 size-3 shrink-0" />
                                  <span>“{quote}”</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-ink-muted">No direct evidence was recorded for this trait.</p>
                          )}
                        </div>
                      </details>
                    </li>
                  )
                })}
              </ul>
            </section>

            <section aria-label="Work style" className="space-y-2 text-sm">
              <details className="group rounded-xl border border-border bg-surface">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
                  Work style, strengths &amp; watch-outs
                  <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
                </summary>
                <div className="space-y-2 border-t border-border px-3 py-3">
                  <p className="text-ink-secondary">
                    <span className="font-medium text-ink">Work style: </span>
                    {p.workStyle}
                  </p>
                  {p.strengths.length > 0 && (
                    <p className="text-ink-secondary">
                      <span className="font-medium text-ink">Strengths: </span>
                      {p.strengths.join(' · ')}
                    </p>
                  )}
                  {p.watchouts.length > 0 && (
                    <p className="text-ink-secondary">
                      <span className="font-medium text-ink">Watch-outs: </span>
                      {p.watchouts.join(' · ')}
                    </p>
                  )}
                </div>
              </details>
            </section>
            <p className="font-mono text-[11px] text-ink-muted">
              {p.modelId} · {p.promptVersion} · {formatDateTime(p.createdAt)}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
