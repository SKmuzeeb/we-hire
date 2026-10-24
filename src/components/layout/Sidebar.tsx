import { NavLink } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { demoReviewTasks } from '@/data/demo/reviews'
import { cn } from '@/utils/cn'
import { Logo } from './Logo'
import { developerNav, footerNav, primaryNav, type NavItem } from './navigation'

const pendingReviews = demoReviewTasks.filter((t) => t.status === 'pending' || t.status === 'in_review').length

function NavGroup({ items, label, onNavigate }: { items: NavItem[]; label?: string; onNavigate?: () => void }) {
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
                cn(
                  'group flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-primary-soft text-primary-ink'
                    : 'text-ink-secondary hover:bg-surface-muted hover:text-ink',
                )
              }
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{itemLabel}</span>
              {to === '/inbox' && pendingReviews > 0 && (
                <Badge tone="warning" className="px-1.5" aria-label={`${pendingReviews} open review tasks`}>
                  {pendingReviews}
                </Badge>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center border-b border-border px-4">
        <Logo subtitle="Acme Talent · Demo workspace" />
      </div>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
        <NavGroup items={primaryNav} onNavigate={onNavigate} />
        <NavGroup items={developerNav} label="Developer" onNavigate={onNavigate} />
        <div className="mt-auto">
          <NavGroup items={footerNav} onNavigate={onNavigate} />
        </div>
      </nav>
      <div className="border-t border-border px-4 py-3 text-[11px] leading-snug text-ink-muted">
        Reliable AI interviews. Transparent evaluation. Human decisions.
      </div>
    </div>
  )
}

export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-border bg-surface lg:block">
      <SidebarContent />
    </aside>
  )
}
