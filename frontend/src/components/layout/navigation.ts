import { Activity, Bot, Building2, CircleDollarSign, CreditCard, FileBarChart2, FileSearch, FileText, FlaskConical, Inbox, LayoutDashboard, ListChecks, MessagesSquare, PhoneCall, Receipt, Settings, Users, type LucideIcon } from 'lucide-react'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
}

export const primaryNav: NavItem[] = [
  { label: 'Overview', to: '/', icon: LayoutDashboard },
  { label: 'Job Descriptions', to: '/job-descriptions', icon: FileText },
  { label: 'Resume Screening', to: '/resume-screening', icon: FileSearch },
  { label: 'Interviews', to: '/interviews', icon: ListChecks },
  { label: 'AI Interview Room', to: '/interview-room', icon: MessagesSquare },
  { label: 'Evaluation Reports', to: '/reports', icon: FileBarChart2 },
  { label: 'Review Inbox', to: '/inbox', icon: Inbox },
]

export const developerNav: NavItem[] = [
  { label: 'Simulation Lab', to: '/simulation', icon: FlaskConical },
  { label: 'Reliability Center', to: '/reliability', icon: Activity },
]

export const footerNav: NavItem[] = [
  { label: 'Plans & billing', to: '/billing', icon: CreditCard },
  { label: 'Team', to: '/team', icon: Users },
  { label: 'Settings', to: '/settings', icon: Settings },
]

/** The product admin's menu: cross-company aggregates only. */
export const platformNav: NavItem[] = [
  { label: 'Companies', to: '/platform', icon: Building2 },
  { label: 'Payments', to: '/platform/payments', icon: Receipt },
  { label: 'AI usage', to: '/platform/ai-usage', icon: Bot },
  { label: 'B2B Sales Room', to: '/sales', icon: PhoneCall },
]

/** Builder tools: only the product admin sees them (companies never do). */
export const toolsNav: NavItem[] = [
  { label: 'Costs', to: '/costs', icon: CircleDollarSign },
  { label: 'Simulation Lab', to: '/simulation', icon: FlaskConical },
  { label: 'Reliability Center', to: '/reliability', icon: Activity },
]

const all = [...primaryNav, ...developerNav, ...footerNav, ...platformNav]

export function titleForPath(pathname: string): string {
  if (pathname === '/') return 'Overview'
  const match = all.filter((n) => n.to !== '/' && pathname.startsWith(n.to)).sort((a, b) => b.to.length - a.to.length)[0]
  return match?.label ?? 'HIRENZO'
}
