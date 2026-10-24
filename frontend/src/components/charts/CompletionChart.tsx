import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc'

export interface CompletionPoint {
  day: string
  completed: number
  interrupted: number
}

const series = [
  { key: 'completed', label: 'Completed', color: 'var(--color-series-1)' },
  { key: 'interrupted', label: 'Interrupted', color: 'var(--color-series-2)' },
] as const

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: { dataKey?: unknown; value?: unknown }[]; label?: unknown }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-[var(--shadow-overlay)]">
      <p className="mb-1 font-medium text-ink">{String(label)}</p>
      {series.map((s) => {
        const value = payload.find((p) => p.dataKey === s.key)?.value
        return (
          <p key={s.key} className="flex items-center gap-2 text-ink-secondary">
            <span aria-hidden className="size-2 rounded-sm" style={{ background: s.color }} />
            {s.label}
            <span className="ml-auto pl-4 font-medium text-ink tabular-nums">{String(value ?? 0)}</span>
          </p>
        )
      })}
    </div>
  )
}

export function CompletionChart({ data }: { data: CompletionPoint[] }) {
  return (
    <Tabs defaultValue="chart">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ul className="flex items-center gap-4 text-xs text-ink-secondary" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </li>
          ))}
        </ul>
        <TabsList aria-label="Display as">
          <TabsTrigger value="chart">Chart</TabsTrigger>
          <TabsTrigger value="table">Table</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="chart">
        <div className="h-60" role="img" aria-label="Stacked bar chart of completed and interrupted interviews per day for the last 14 days">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -20 }} barCategoryGap="28%">
              <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="0" />
              <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--color-ink-muted)' }} interval="preserveStartEnd" />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--color-ink-muted)' }} />
              <Tooltip cursor={{ fill: 'var(--color-surface-muted)' }} content={<ChartTooltip />} />
              <Bar dataKey="completed" stackId="a" fill="var(--color-series-1)" stroke="var(--color-surface)" strokeWidth={2} />
              <Bar dataKey="interrupted" stackId="a" fill="var(--color-series-2)" stroke="var(--color-surface)" strokeWidth={2} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </TabsContent>
      <TabsContent value="table">
        <div className="max-h-60 overflow-y-auto rounded-md border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead>
                <TableHead className="text-right">Completed</TableHead>
                <TableHead className="text-right">Interrupted</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((d) => (
                <TableRow key={d.day}>
                  <TableCell>{d.day}</TableCell>
                  <TableCell className="text-right tabular-nums">{d.completed}</TableCell>
                  <TableCell className="text-right tabular-nums">{d.interrupted}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </TabsContent>
    </Tabs>
  )
}
