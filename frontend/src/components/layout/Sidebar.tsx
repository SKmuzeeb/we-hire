import { NavLink } from 'react-router-dom'
import { PanelLeftClose } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { cn } from '@/utils/cn'
import { Logo } from './Logo'
import { developerNav, footerNav, platformNav, primaryNav, type NavItem } from './navigation'

function NavGroup({ items, label, pending, onNavigate }: { items: NavItem[]; label?: string; pending: number; onNavigate?: () => void }) {
  return (
    <div>
      {label && <p className="mb-1 px-3 text-[11px] font-medium tracking-wide text-ink-muted uppercase">{label}</p>}
      <ul className="space-y-0.5">
        {items.map(({ label: itemLabel, to, icon: Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={to === '/'}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn('group flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors', isActive ? 'bg-primary-soft text-primary-ink' : 'text-ink-secondary hover:bg-surface-muted hover:text-ink')
              }
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{itemLabel}</span>
              {to === '/inbox' && pending > 0 && (
                <Badge tone="warning" className="px-1.5" aria-label={`${pending} pending decisions`}>
                  {pending}
                </Badge>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function SidebarContent({ onNavigate, onClose }: { onNavigate?: () => void; onClose?: () => void }) {
  const { api } = useServices()
  const { me } = useAuth()
  const isPlatform = me?.role === 'platform_admin'
  // The product admin has no company inbox; don't poll an endpoint that would refuse them.
  const pending = useAsync(() => (isPlatform ? Promise.resolve(0) : api.inbox({ status: 'pending' }).then((x) => x.length)), [isPlatform], { pollMs: 30_000 })
  const count = pending.data ?? 0
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center border-b border-border px-4">
        <Logo subtitle={isPlatform ? 'Product admin' : (me?.tenantName ?? 'Workspace')} />
        {onClose && (
          <button type="button" onClick={onClose} className="ml-auto rounded-md p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink" aria-label="Close menu">
            <PanelLeftClose aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
        {isPlatform ? (
          <NavGroup items={platformNav} label="Product admin" pending={0} onNavigate={onNavigate} />
        ) : (
          <>
            <NavGroup items={primaryNav} pending={count} onNavigate={onNavigate} />
            <NavGroup items={developerNav} label="Developer" pending={count} onNavigate={onNavigate} />
            <div className="mt-auto">
              <NavGroup items={footerNav} pending={count} onNavigate={onNavigate} />
            </div>
          </>
        )}
      </nav>
      <div className="border-t border-border px-4 py-3 text-[11px] leading-snug text-ink-muted">Reliable AI interviews. Transparent evaluation. Human decisions.</div>
    </div>
  )
}

/** Desktop sidebar: open by default; its close icon hides it and the top bar's menu button brings it back. */
export function Sidebar({ open = true, onClose }: { open?: boolean; onClose?: () => void }) {
  return (
    <aside
      className={cn('fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-border bg-surface transition-transform duration-200 ease-out lg:block', !open && '-translate-x-full')}
      inert={!open}
      aria-hidden={!open}
      data-open={open}
    >
      <SidebarContent onClose={onClose} />
    </aside>
  )
}
