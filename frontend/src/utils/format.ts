const dateTime = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

export function formatDateTime(iso: string | Date | null | undefined) {
  if (!iso) return '—'
  return dateTime.format(new Date(iso))
}

export function formatRelative(iso: string | Date, now: Date = new Date()) {
  const diffMs = now.getTime() - new Date(iso).getTime()
  const future = diffMs < 0
  const minutes = Math.round(Math.abs(diffMs) / 60_000)
  const fmt = (v: string) => (future ? `in ${v}` : `${v} ago`)
  if (minutes < 1) return future ? 'in <1m' : 'just now'
  if (minutes < 60) return fmt(`${minutes}m`)
  const hours = Math.round(minutes / 60)
  if (hours < 48) return fmt(`${hours}h`)
  return fmt(`${Math.round(hours / 24)}d`)
}

export function formatUsd(v: number, digits = 4) {
  return `$${v.toFixed(digits)}`
}

export function formatDuration(totalSeconds: number) {
  const s = Math.max(0, Math.round(totalSeconds))
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}
