import { createContext, useContext, useState, type ReactNode } from 'react'
import { createServices, type Services } from '@/services'

const ServicesContext = createContext<Services | null>(null)

export function ServicesProvider({ services, children }: { services?: Services; children: ReactNode }) {
  const [value] = useState(() => services ?? createServices())
  return <ServicesContext.Provider value={value}>{children}</ServicesContext.Provider>
}

export function useServices(): Services {
  const value = useContext(ServicesContext)
  if (!value) throw new Error('useServices must be used inside <ServicesProvider>')
  return value
}
