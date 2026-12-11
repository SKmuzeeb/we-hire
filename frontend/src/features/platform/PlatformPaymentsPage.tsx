import { Link } from 'react-router-dom'
import { Building2, IndianRupee, Receipt } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { inr } from './PlatformOverviewPage'
import { PaymentsToVerify } from './PaymentsToVerify'

export function PlatformPaymentsPage() {
  const { api } = useServices()
  const overview = useAsync(() => api.platformOverview(), [], { pollMs: 30_000 })

  return (
    <>
      <PageHeader
        title="Payment review"
        description="Verify manual UPI payments against the bank statement. Approved credits are reflected in the company account and billing history."
        breadcrumbs={[{ label: 'Product admin', to: '/platform' }, { label: 'Payments' }]}
        actions={
          <Button variant="secondary" size="sm" asChild>
            <Link to="/platform">
              <Building2 aria-hidden />
              Companies
            </Link>
          </Button>
        }
      />
      <QueryState state={overview} rows={3}>
        {(data) => (
          <div className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-3">
              <Card>
                <CardContent className="flex items-center gap-3 pt-5">
                  <span className="flex size-10 items-center justify-center rounded-full bg-surface-muted text-ink">
                    <Receipt aria-hidden className="size-5" />
                  </span>
                  <div>
                    <p className="text-sm text-ink-secondary">Pending verification</p>
                    <p className="text-2xl font-semibold tabular-nums text-ink">{data.totals.pendingPayments}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 pt-5">
                  <span className="flex size-10 items-center justify-center rounded-full bg-surface-muted text-ink">
                    <Building2 aria-hidden className="size-5" />
                  </span>
                  <div>
                    <p className="text-sm text-ink-secondary">Paying companies</p>
                    <p className="text-2xl font-semibold tabular-nums text-ink">{data.totals.payingCompanies}</p>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex items-center gap-3 pt-5">
                  <span className="flex size-10 items-center justify-center rounded-full bg-surface-muted text-ink">
                    <IndianRupee aria-hidden className="size-5" />
                  </span>
                  <div>
                    <p className="text-sm text-ink-secondary">Total plan revenue</p>
                    <p className="text-2xl font-semibold tabular-nums text-ink">{inr(data.totals.revenue)}</p>
                  </div>
                </CardContent>
              </Card>
            </div>
            <div>
              <h2 className="mb-1 text-lg font-semibold text-ink">UPI payments to verify</h2>
              <p className="mb-4 text-sm text-ink-secondary">Check the amount and UTR in your bank statement before approving.</p>
              <PaymentsToVerify onUpdated={() => void overview.reload(true)} />
            </div>
          </div>
        )}
      </QueryState>
    </>
  )
}
