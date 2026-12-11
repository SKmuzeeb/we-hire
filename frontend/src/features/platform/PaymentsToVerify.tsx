import { useState } from 'react'
import { toast } from 'sonner'
import { Check, ShieldCheck, X } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { PurchaseForReview } from '@/api/types'
import { formatDateTime } from '@/utils/format'

/** Match submitted UPI payments with the bank statement, then approve or reject them. */
export function PaymentsToVerify({ onUpdated }: { onUpdated?: () => void } = {}) {
  const { api } = useServices()
  const list = useAsync(() => api.purchasesForReview(), [], { pollMs: 30_000 })
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [working, setWorking] = useState<string | null>(null)

  const act = async (purchase: PurchaseForReview, approve: boolean) => {
    setWorking(purchase.purchaseId)
    try {
      if (approve) await api.approvePurchase(purchase.purchaseId)
      else await api.rejectPurchase(purchase.purchaseId, reasons[purchase.purchaseId]?.trim() || 'No matching payment in the bank statement')
      toast.success(approve ? `${purchase.interviews} credits added for ${purchase.companyName}` : 'Payment rejected')
      await list.reload()
      onUpdated?.()
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : 'That did not work')
    } finally {
      setWorking(null)
    }
  }

  return (
    <QueryState state={list} rows={3}>
      {({ purchases }) =>
        purchases.length === 0 ? (
          <Card>
            <EmptyState icon={ShieldCheck} title="Nothing to verify" description="Submitted UPI payments appear here." />
          </Card>
        ) : (
          <div className="space-y-3">
            {purchases.map((purchase) => (
              <Card key={purchase.purchaseId}>
                <CardContent className="flex flex-col gap-3 pt-6 md:flex-row md:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink">{purchase.companyName}</p>
                    <p className="text-sm text-ink-secondary">
                      ₹{purchase.amount.toLocaleString('en-IN')} · {purchase.planId} · {purchase.interviews} {purchase.interviews === 1 ? 'credit' : 'credits'} · ref{' '}
                      <span className="font-mono">{purchase.reference}</span>
                      {' · '}
                      {purchase.utr ? (
                        <>UTR <span className="font-mono font-medium">{purchase.utr}</span></>
                      ) : (
                        <span className="text-warning">No UTR — match by reference and amount</span>
                      )}
                      {' · '}
                      {formatDateTime(purchase.submittedAt ?? purchase.createdAt)}
                    </p>
                  </div>
                  <Input
                    className="md:w-56"
                    placeholder="Reason if rejecting"
                    value={reasons[purchase.purchaseId] ?? ''}
                    onChange={(event) => setReasons((current) => ({ ...current, [purchase.purchaseId]: event.target.value }))}
                  />
                  <div className="flex gap-2">
                    <Button variant="secondary" disabled={working === purchase.purchaseId} onClick={() => void act(purchase, false)}>
                      <X aria-hidden />
                      Reject
                    </Button>
                    <Button disabled={working === purchase.purchaseId} onClick={() => void act(purchase, true)}>
                      <Check aria-hidden />
                      Approve
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      }
    </QueryState>
  )
}
