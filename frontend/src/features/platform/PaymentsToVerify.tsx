import { useState } from 'react'
import { toast } from 'sonner'
import { Check, X } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { PurchaseForReview } from '@/api/types'
import { formatDateTime } from '@/utils/format'

/**
 * UPI plan payments waiting for the product admin. Check the bank statement for the amount, the
 * UPI transaction number and the reference in the note, then approve (credits are added) or reject.
 */
export function PaymentsToVerify() {
  const { api } = useServices()
  const list = useAsync(() => api.purchasesForReview(), [], { pollMs: 30_000 })
  const [working, setWorking] = useState<string | null>(null)

  const act = async (p: PurchaseForReview, approve: boolean) => {
    let reason = ''
    if (!approve) {
      reason = window.prompt(`Why is ${p.reference} rejected? The company sees this.`, 'No matching payment in the bank statement') ?? ''
      if (!reason.trim()) return
    }
    setWorking(p.purchaseId)
    try {
      if (approve) await api.approvePurchase(p.purchaseId)
      else await api.rejectPurchase(p.purchaseId, reason.trim())
      toast.success(approve ? `${p.interviews} credits added for ${p.companyName}` : 'Payment rejected')
      await list.reload()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'That did not work')
    } finally {
      setWorking(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Plan payments</CardTitle>
          <CardDescription>Match the amount, UPI transaction number and reference against your bank statement before approving.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <QueryState state={list} rows={3}>
          {({ purchases }) =>
            purchases.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-muted">No payments yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Company</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>UPI transaction no.</TableHead>
                    <TableHead>Reference</TableHead>
                    <TableHead>Submitted</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {purchases.map((p) => (
                    <TableRow key={p.purchaseId}>
                      <TableCell className="font-medium text-ink">{p.companyName}</TableCell>
                      <TableCell className="capitalize">
                        {p.planId} · {p.interviews}
                      </TableCell>
                      <TableCell className="tabular-nums">₹{p.amount.toLocaleString('en-IN')}</TableCell>
                      <TableCell className="font-mono text-xs">{p.utr ?? '—'}</TableCell>
                      <TableCell className="font-mono text-xs">{p.reference}</TableCell>
                      <TableCell className="text-xs text-ink-muted">{p.submittedAt ? formatDateTime(p.submittedAt) : '—'}</TableCell>
                      <TableCell className="text-right">
                        {p.status === 'submitted' ? (
                          <div className="flex justify-end gap-2">
                            <Button size="sm" disabled={working === p.purchaseId} onClick={() => void act(p, true)}>
                              <Check aria-hidden /> Approve
                            </Button>
                            <Button size="sm" variant="secondary" disabled={working === p.purchaseId} onClick={() => void act(p, false)}>
                              <X aria-hidden /> Reject
                            </Button>
                          </div>
                        ) : (
                          <Badge tone={p.status === 'approved' ? 'success' : 'danger'}>{p.status === 'approved' ? 'Approved' : 'Rejected'}</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          }
        </QueryState>
      </CardContent>
    </Card>
  )
}
