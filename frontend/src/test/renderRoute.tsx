import { render } from '@testing-library/react'
import { MemoryRouter, useRoutes } from 'react-router-dom'
import { AppProviders } from '@/app/AppProviders'
import { routes } from '@/app/routes'
import { TOKEN_KEY, type Services } from '@/app/providers/ServicesContext'

function AppRoutes() {
  return useRoutes(routes)
}

/**
 * Render the real route table at `path`. A plain MemoryRouter (not the data
 * router) so redirects work under jsdom: data-router navigations build fetch
 * Requests whose AbortSignal Node's fetch rejects in the test environment.
 */
export function renderRoute(path: string, services: Services, opts: { signedIn?: boolean } = {}) {
  sessionStorage.clear()
  if (opts.signedIn !== false) sessionStorage.setItem(TOKEN_KEY, 'staff-token')
  return render(
    <AppProviders services={services}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  )
}
