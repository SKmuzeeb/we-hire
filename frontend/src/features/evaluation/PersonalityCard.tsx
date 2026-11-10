import { useState } from 'react'
import { Quote, RefreshCw, Sparkles, UserRound } from 'lucide-react'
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
const LEVEL: Record<TraitLevel, { label: string; width: string }> = {
  high: { label: 'High', width: '100%' },
  moderate: { label: 'Moderate', width: '62%' },
  low: { label: 'Low', width: '28%' },
  not_enough_evidence: { label: 'Not enough evidence', width: '0%' },
}
const HONESTY: Record<HonestyLevel, { label: string; tone: BadgeTone }> = {
  high: { label: 'High', tone: 'success' },
  moderate: { label: 'Moderate', tone: 'warning' },
  low: { label: 'Low', tone: 'danger' },
  unclear: { label: 'Unclear', tone: 'neutral' },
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
  const h = p ? HONESTY[p.honesty.level] : null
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
            <section aria-label="Honesty" className="rounded-md border border-border bg-surface-muted p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-ink">Honesty level</span>
                <Badge tone={h!.tone}>{h!.label}</Badge>
                {p.honesty.level !== p.honesty.candor && <span className="text-xs text-ink-muted">(answers alone: {HONESTY[p.honesty.candor].label.toLowerCase()}; lowered by integrity signals)</span>}
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-secondary">
                {p.honesty.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </section>

            <section aria-label="Traits">
              <ul className="space-y-3">
                {p.traits.map((t) => (
                  <li key={t.trait} className="space-y-1">
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="font-medium text-ink">{TRAIT[t.trait]}</span>
                      <span className="text-ink-secondary">{LEVEL[t.level].label}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
                      <div className="h-full rounded-full bg-primary" style={{ width: LEVEL[t.level].width }} />
                    </div>
                    <p className="text-sm text-ink-secondary">{t.summary}</p>
                    {t.evidence.map((q) => (
                      <p key={q} className="flex gap-1.5 text-xs text-ink-muted">
                        <Quote aria-hidden className="mt-0.5 size-3 shrink-0" />
                        <span>“{q}”</span>
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Work style" className="space-y-2 text-sm">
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
