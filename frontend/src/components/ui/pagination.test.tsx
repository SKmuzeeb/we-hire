import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LazyList, Paginated } from './pagination'

const items = Array.from({ length: 34 }, (_, i) => `Row ${i + 1}`)
const list = (rows: string[]) => (
  <ul>
    {rows.map((r) => (
      <li key={r}>{r}</li>
    ))}
  </ul>
)

describe('grid paging', () => {
  it('shows 10 records per page and moves between pages', async () => {
    const user = userEvent.setup()
    render(
      <Paginated items={items} noun="rows">
        {list}
      </Paginated>,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(10)
    expect(screen.getByText('Showing 1–10 of 34 rows')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByText('Row 11')).toBeInTheDocument()
    expect(screen.queryByText('Row 10')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Page 4' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.getByText('Showing 31–34 of 34 rows')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
  })

  it('has no page buttons when everything fits on one page', () => {
    render(
      <Paginated items={items.slice(0, 7)} noun="rows">
        {list}
      </Paginated>,
    )
    expect(screen.getByText('Showing 1–7 of 7 rows')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
  })

  it('lazy lists load 10 more at a time', async () => {
    const user = userEvent.setup()
    render(<LazyList items={items}>{list}</LazyList>)
    expect(screen.getAllByRole('listitem')).toHaveLength(10)
    await user.click(screen.getByRole('button', { name: 'Show more (24 left)' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(20)
    await user.click(screen.getByRole('button', { name: /show more/i }))
    await user.click(screen.getByRole('button', { name: /show more/i }))
    expect(screen.getAllByRole('listitem')).toHaveLength(34)
    expect(screen.queryByRole('button', { name: /show more/i })).not.toBeInTheDocument()
  })
})
