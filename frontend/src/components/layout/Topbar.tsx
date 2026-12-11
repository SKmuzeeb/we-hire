import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Activity, Bell, Briefcase, Building2, ChevronDown, LogOut, Menu, Settings, Wrench, type LucideIcon } from 'lucide-react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, SheetContent } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { inboxKindLabel } from '@/config/labels'
import { cn } from '@/utils/cn'
import { SidebarContent } from './Sidebar'
import { developerNav, footerNav, platformNav, primaryNav, type NavItem } from './navigation'
import { LogoMark, Wordmark } from './Logo'

type MenuGroup = { id: string; label: string; icon: LucideIcon; blurb: string; items: NavItem[] }

const companyGroups: MenuGroup[] = [
  { id: 'hiring', label: 'Hiring', icon: Briefcase, blurb: 'Plan and run interviews', items: primaryNav.filter((item) => item.to !== '/costs') },
  { id: 'tools', label: 'Tools', icon: Wrench, blurb: 'Monitor usage and reliability', items: [...primaryNav.filter((item) => item.to === '/costs'), ...developerNav] },
  { id: 'workspace', label: 'Workspace', icon: Building2, blurb: 'Manage your company account', items: footerNav },
]

const productGroups: MenuGroup[] = [
  { id: 'platform', label: 'Product admin', icon: Activity, blurb: 'Operate HIRENZO across companies', items: platformNav },
]

const HINTS: Record<string, string> = {
  '/': 'Company activity and hiring overview',
  '/job-descriptions': 'Create and manage open roles',
  '/resume-screening': 'Screen resumes against a job',
  '/interviews': 'Track scheduled candidate interviews',
  '/interview-room': 'Review the AI interview experience',
  '/reports': 'Evidence-based interview evaluations',
  '/inbox': 'Decisions waiting for your team',
  '/costs': 'AI costs and usage details',
  '/simulation': 'Test interview scenarios',
  '/reliability': 'Service health and recent failures',
  '/billing': 'Plans, payments and interview credits',
  '/team': 'Manage workspace members',
  '/settings': 'Company and security settings',
  '/platform': 'Company accounts and status',
  '/platform/payments': 'Review and reconcile plan payments',
  '/platform/ai-usage': 'Aggregate model usage and costs',
  '/sales': 'Manage the B2B sales pipeline',
}

const isActive = (to: string, pathname: string) => (to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`))

function Notifications() {
  const { api } = useServices()
  const items = useAsync(() => api.inbox({ status: 'pending' }), [], { pollMs: 30_000 })
  const list = items.data ?? []
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications, ${list.length} pending decisions`} className="relative text-white hover:bg-white/10 hover:text-white">
          <Bell aria-hidden />
          {list.length > 0 && <span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-warning ring-2 ring-black" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80">
        <DropdownMenuLabel>Decisions waiting for a human</DropdownMenuLabel>
        {list.length === 0 && <DropdownMenuItem disabled>Nothing pending</DropdownMenuItem>}
        {list.slice(0, 6).map((item) => (
          <DropdownMenuItem key={item.itemId} asChild>
            <Link to={`/inbox?item=${item.itemId}`} className="flex-col items-start gap-0.5">
              <span className="font-medium text-ink">{inboxKindLabel[item.kind]}</span>
              <span className="font-mono text-xs text-ink-muted">{item.interviewId}</span>
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/inbox">Open Review Inbox</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ProfileMenu() {
  const { me, logout } = useAuth()
  const initials = (me?.displayName ?? me?.userId ?? '?').split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2 px-1.5 text-white hover:bg-white/10 hover:text-white" aria-label="Profile menu">
          <span className="flex size-7 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-white">{initials}</span>
          <span className="hidden text-left leading-tight md:block">
            <span className="block text-xs font-medium text-white">{me?.displayName ?? me?.userId}</span>
            <span className="block text-[11px] text-white/60 capitalize">{me?.role}</span>
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>
          {me?.email}
          <br />
          <span className="font-mono text-[11px]">{me?.tenantId}</span>
        </DropdownMenuLabel>
        {me?.role !== 'platform_admin' && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/settings">
                <Settings aria-hidden />
                Settings
              </Link>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={logout}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Topbar() {
  const { pathname } = useLocation()
  const { me } = useAuth()
  const [open, setOpen] = useState<string | null>(null)
  const [mobileOpen, setMobileOpen] = useState(false)
  const closeTimer = useRef<number>(0)
  const groups = me?.role === 'platform_admin' ? productGroups : companyGroups

  useEffect(() => {
    setOpen(null)
    setMobileOpen(false)
  }, [pathname])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(null)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.clearTimeout(closeTimer.current)
    }
  }, [])

  const enter = (id: string) => {
    window.clearTimeout(closeTimer.current)
    setOpen(id)
  }
  const leave = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setOpen(null), 140)
  }

  return (
    <header className="sticky top-0 z-30 px-3 pt-3 sm:px-6">
      <div className="mx-auto flex h-14 w-full max-w-[1320px] items-center gap-2 rounded-full border border-white/15 bg-black px-2 text-white shadow-[0_12px_32px_-14px_rgba(0,0,0,0.55)] sm:px-3 lg:w-fit lg:gap-3">
        <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
          <Button variant="ghost" size="icon" className="text-white hover:bg-white/10 hover:text-white lg:hidden" aria-label="Open navigation" onClick={() => setMobileOpen(true)}>
            <Menu aria-hidden />
          </Button>
          <SheetContent className="right-auto left-0 max-w-72 border-r border-l-0" aria-describedby={undefined}>
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Dialog>

        <Link to={me?.role === 'platform_admin' ? '/platform' : '/'} className="flex shrink-0 items-center gap-2" aria-label="HIRENZO home">
          <LogoMark className="size-8" />
          <span className="hidden flex-col gap-0.5 leading-none sm:flex">
            <Wordmark tone="inverse" className="text-[12px]" />
            <span className="text-[8px] text-white/65">for companies</span>
          </span>
        </Link>

        <nav aria-label="Main" className="hidden h-full items-center gap-1 lg:flex">
          {groups.map((group) => {
            const active = group.items.some((item) => isActive(item.to, pathname))
            const isOpen = open === group.id
            return (
              <div key={group.id} className="relative flex h-full items-center" onMouseEnter={() => enter(group.id)} onMouseLeave={leave}>
                <button
                  type="button"
                  className={cn('relative flex h-9 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors xl:text-[13px]', active ? 'bg-white text-black' : 'text-white/70 hover:bg-white/10 hover:text-white')}
                  aria-expanded={isOpen}
                  aria-haspopup="menu"
                  onClick={() => setOpen(isOpen ? null : group.id)}
                >
                  <group.icon aria-hidden className="size-4 shrink-0" />
                  <span>{group.label}</span>
                  <ChevronDown aria-hidden className={cn('size-3 transition-transform', isOpen && 'rotate-180')} />
                </button>
                {isOpen && (
                  <div className="absolute top-full left-0 z-40 pt-1" role="menu" aria-label={group.label}>
                    <div className="w-[min(560px,80vw)] overflow-hidden rounded-xl bg-surface text-ink shadow-[var(--shadow-overlay)] ring-1 ring-border motion-safe:animate-[fade-in_0.15s_ease-out]">
                      <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
                        <span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
                          <group.icon aria-hidden className="size-4" />
                        </span>
                        <div className="leading-tight">
                          <p className="text-[13px] font-semibold text-ink">{group.label}</p>
                          <p className="text-[12px] text-ink-muted">{group.blurb}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-0.5 p-2">
                        {group.items.map((item) => (
                          <Link
                            key={item.to}
                            to={item.to}
                            role="menuitem"
                            onClick={() => setOpen(null)}
                            className={cn('flex gap-3 rounded-lg border-l-2 px-3 py-2.5 transition-colors', isActive(item.to, pathname) ? 'border-primary bg-surface-muted' : 'border-transparent hover:bg-surface-muted')}
                          >
                            <item.icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', isActive(item.to, pathname) ? 'text-primary' : 'text-ink-muted')} />
                            <span className="min-w-0 leading-tight">
                              <span className={cn('block text-[13px] font-semibold', isActive(item.to, pathname) ? 'text-primary-ink' : 'text-ink')}>{item.label}</span>
                              <span className="mt-0.5 block text-[11.5px] text-ink-muted">{HINTS[item.to] ?? ''}</span>
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-2 lg:ml-2">
          <span className="hidden items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white/85 sm:inline-flex">
            <Building2 aria-hidden className="size-3.5" />
            {me?.role === 'platform_admin' ? 'Product admin' : (me?.tenantName ?? me?.tenantId)}
          </span>
          {me?.role !== 'platform_admin' && <Notifications />}
          <ProfileMenu />
        </div>
      </div>
    </header>
  )
}
