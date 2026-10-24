import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { AppProviders } from '@/app/AppProviders'
import { routes } from '@/app/routes'
import type { Services } from '@/services'
import { createTestServices } from './testServices'

export function renderRoute(path: string, services: Services = createTestServices()) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return {
    router,
    services,
    ...render(
      <AppProviders services={services}>
        <RouterProvider router={router} />
      </AppProviders>,
    ),
  }
}
