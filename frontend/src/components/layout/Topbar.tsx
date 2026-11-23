import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Bell, Building2, LogOut, Menu, PanelLeftOpen, Settings } from 'lucide-react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, SheetContent } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { inboxKindLabel } from '@/config/labels'
import { titleForPath } from './navigation'
import { SidebarContent } from './Sidebar'

function Notifications() {
  const { api } = useServices()
  const items = useAsync(() => api.inbox({ status: 'pending' }), [], { pollMs: 30_000 })
  const list = items.data ?? []
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications, ${list.length} pending decisions`} className="relative">
          <Bell aria-hidden />
          {list.length > 0 && <span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-warning ring-2 ring-surface" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80">
        <DropdownMenuLabel>Decisions waiting for a human</DropdownMenuLabel>
        {list.length === 0 && <DropdownMenuItem disabled>Nothing pending</DropdownMenuItem>}
        {list.slice(0, 6).map((t) => (
          <DropdownMenuItem key={t.itemId} asChild>
            <Link to={`/inbox?item=${t.itemId}`} className="flex-col items-start gap-0.5">
              <span className="font-medium text-ink">{inboxKindLabel[t.kind]}</span>
              <span className="font-mono text-xs text-ink-muted">{t.interviewId}</span>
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
  const initials = (me?.displayName ?? me?.userId ?? '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2 px-1.5" aria-label="Profile menu">
          <span className="flex size-7 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink">{initials}</span>
          <span className="hidden text-left leading-tight md:block">
            <span className="block text-xs font-medium text-ink">{me?.displayName ?? me?.userId}</span>
            <span className="block text-[11px] text-ink-muted capitalize">{me?.role}</span>
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>
          {me?.email}
          <br />
          <span className="font-mono text-[11px]">{me?.tenantId}</span>
        </DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <Settings aria-hidden />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={logout}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Topbar({ sidebarOpen = true, onOpenSidebar }: { sidebarOpen?: boolean; onOpenSidebar?: () => void } = {}) {
  const { pathname } = useLocation()
  const { me } = useAuth()
  const [mobileOpen, setMobileOpen] = useState(false)
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur sm:px-6">
      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" onClick={() => setMobileOpen(true)}>
          <Menu aria-hidden />
        </Button>
        <SheetContent className="right-auto left-0 max-w-64 border-r border-l-0" aria-describedby={undefined}>
          <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
          <SidebarContent onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Dialog>
      {!sidebarOpen && onOpenSidebar && (
        <Button variant="ghost" size="icon" className="hidden lg:inline-flex" aria-label="Open menu" onClick={onOpenSidebar}>
          <PanelLeftOpen aria-hidden />
        </Button>
      )}
      <p className="truncate text-sm font-semibold text-ink">{titleForPath(pathname)}</p>
      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <Badge className="hidden sm:inline-flex" title={me?.role === 'platform_admin' ? 'Product admin: aggregate views across companies only' : 'Tenant isolation: every request is scoped to this workspace by your signed token'}>
          <Building2 aria-hidden />
          {me?.role === 'platform_admin' ? 'Product admin' : (me?.tenantName ?? me?.tenantId)}
        </Badge>
        {me?.role !== 'platform_admin' && <Notifications />}
        <ProfileMenu />
      </div>
    </header>
  )
}
