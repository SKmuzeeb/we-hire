import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { AppProviders } from '@/app/AppProviders'
import { routes } from '@/app/routes'
import { TOKEN_KEY, type Services } from '@/app/providers/ServicesContext'

export function renderRoute(path: string, services: Services, opts: { signedIn?: boolean } = {}) {
  sessionStorage.clear()
  if (opts.signedIn !== false) sessionStorage.setItem(TOKEN_KEY, 'staff-token')
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return { router, ...render(<AppProviders services={services}><RouterProvider router={router} /></AppProviders>) }
}
