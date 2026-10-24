import type { ReactNode } from 'react'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/misc'
import { AuthProvider } from './providers/AuthContext'
import { ServicesProvider, type Services } from './providers/ServicesContext'

export function AppProviders({ children, services }: { children: ReactNode; services?: Services }) {
  return (
    <ServicesProvider services={services}>
      <AuthProvider>
        <TooltipProvider delayDuration={200}>
          {children}
          <Toaster position="bottom-right" richColors closeButton />
        </TooltipProvider>
      </AuthProvider>
    </ServicesProvider>
  )
}
