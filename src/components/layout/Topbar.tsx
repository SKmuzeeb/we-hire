import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Bell, Building2, Check, ChevronsUpDown, LogOut, Menu, Settings, UserRound } from 'lucide-react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, SheetContent } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { demoReviewTasks } from '@/data/demo/reviews'
import { DemoDataBadge } from '@/components/feedback/Notices'
import { titleForPath } from './navigation'
import { SidebarContent } from './Sidebar'

const openTasks = demoReviewTasks.filter((t) => t.status === 'pending' || t.status === 'in_review')

function WorkspaceSelector() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm" className="hidden sm:inline-flex" aria-label="Switch workspace">
          <Building2 aria-hidden />
          Acme Talent
          <ChevronsUpDown aria-hidden className="text-ink-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        <DropdownMenuItem>
          <Check aria-hidden className="text-primary" />
          Acme Talent (demo)
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>Switching tenants requires the backend</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Notifications() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications, ${openTasks.length} open review tasks`} className="relative">
          <Bell aria-hidden />
          {openTasks.length > 0 && (
            <span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-warning ring-2 ring-surface" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80">
        <DropdownMenuLabel>Review tasks needing attention</DropdownMenuLabel>
        {openTasks.map((t) => (
          <DropdownMenuItem key={t.id} asChild>
            <Link to={`/inbox?task=${t.id}`} className="flex-col items-start gap-0.5">
              <span className="font-medium text-ink">{t.candidateName}</span>
              <span className="text-xs text-ink-muted">{t.reason}</span>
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2 px-1.5" aria-label="Profile menu">
          <span className="flex size-7 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink">
            SP
          </span>
          <span className="hidden text-left leading-tight md:block">
            <span className="block text-xs font-medium text-ink">Sam Patel</span>
            <span className="block text-[11px] text-ink-muted">Reviewer</span>
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>Signed in as Sam Patel (demo user)</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <Settings aria-hidden />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem disabled>
          <UserRound aria-hidden />
          Profile — requires backend auth
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>
          <LogOut aria-hidden />
          Sign out — requires backend auth
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Topbar() {
  const { pathname } = useLocation()
  const [mobileOpen, setMobileOpen] = useState(false)
  const title = titleForPath(pathname)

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

      <p className="truncate text-sm font-semibold text-ink">{title}</p>
      <DemoDataBadge className="hidden md:inline-flex" />

      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <WorkspaceSelector />
        <Notifications />
        <ProfileMenu />
      </div>
    </header>
  )
}
