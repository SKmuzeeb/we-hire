import type { ReactNode } from 'react'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/misc'
import type { Services } from '@/services'
import { ServicesProvider } from './providers/ServicesContext'

/** Cross-cutting providers: service adapters (persistence, AI, speech), tooltips, toasts. */
export function AppProviders({ children, services }: { children: ReactNode; services?: Services }) {
  return (
    <ServicesProvider services={services}>
      <TooltipProvider delayDuration={200}>
        {children}
        <Toaster position="bottom-right" richColors closeButton />
      </TooltipProvider>
    </ServicesProvider>
  )
}
