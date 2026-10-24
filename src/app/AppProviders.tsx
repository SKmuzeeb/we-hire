import type { ReactNode } from 'react'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/misc'

/** Cross-cutting providers. Service adapters (API, persistence, AI) are added here in later phases. */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={200}>
      {children}
      <Toaster position="bottom-right" richColors closeButton />
    </TooltipProvider>
  )
}
