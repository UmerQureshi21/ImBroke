import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import App from '../App'
import { clearTokens } from '../api'
import { mockApi, XSS, SCRIPT } from './helpers'

const txns = [
  { id: 1, date: '2026-06-15', merchant: XSS, amount: 12.5, net_amount: 12.5, paybacks: [], category: 'Dining Out' },
  { id: 2, date: '2026-06-16', merchant: SCRIPT, amount: 4.75, net_amount: 4.75, paybacks: [], category: SCRIPT.slice(0, 50) },
]

function renderApp() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  clearTokens()
  vi.stubEnv('VITE_AUTO_EMAIL', '')
  vi.stubEnv('VITE_AUTO_PASSWORD', '')
})

const baseRoutes = {
  'POST /refresh': { body: { access_token: 'tok', name: 'Alice' } },
  'GET /budgets': { body: {} },
  'GET /categories': { body: ['Dining Out', 'Other'] },
  'GET /fixed-costs': { body: { items: [], total: 0 } },
  'GET /accounts': { body: [] },
}

describe('App', () => {
  it('restores the session name after a reload via /refresh', async () => {
    mockApi({ ...baseRoutes, 'GET /transactions': { body: [] } })
    renderApp()
    expect(await screen.findByText('Alice')).toBeInTheDocument()
  })

  it('renders hostile merchant/category strings as inert text', async () => {
    mockApi({ ...baseRoutes, 'GET /transactions': { body: txns } })
    renderApp()
    expect((await screen.findAllByText(SCRIPT.slice(0, 50))).length).toBeGreaterThan(0)
    await userEvent.click(screen.getAllByText('Dining Out', { selector: 'span' })[0])
    expect((await screen.findAllByText(XSS)).length).toBeGreaterThan(0)
    expect(document.querySelector('img[src="x"]')).toBeNull()
    expect(document.querySelectorAll('script')).toHaveLength(0)
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })

  it('does not render any CSV upload / AI import UI', async () => {
    mockApi({ ...baseRoutes, 'GET /transactions': { body: txns } })
    renderApp()
    await screen.findByText('Alice')
    expect(document.querySelector('input[type="file"]')).toBeNull()
    expect(screen.queryByText(/upload/i)).toBeNull()
    expect(screen.queryByText(/categorizing with ai/i)).toBeNull()
  })

  it.each([
    ['500 error', { status: 500, body: { detail: 'Internal server error.' } }],
    ['error object instead of list', { body: { detail: 'nope' } }],
    ['null body', { body: null }],
  ])('does not crash when /transactions returns %s', async (_label, resp) => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockApi({ ...baseRoutes, 'GET /transactions': resp, 'GET /budgets': resp, 'GET /categories': resp })
    renderApp()
    expect(await screen.findByText('Alice')).toBeInTheDocument()
    expect(screen.getByText('Sign out')).toBeInTheDocument()
    expect(errSpy).not.toHaveBeenCalledWith('[ErrorBoundary]', expect.anything(), expect.anything())
  })

  it('logs out by revoking the cookie session server-side', async () => {
    const { calls } = mockApi({ ...baseRoutes, 'GET /transactions': { body: [] }, 'POST /logout': { body: {} } })
    renderApp()
    await userEvent.click(await screen.findByText('Sign out'))
    await waitFor(() => expect(calls.some(c => c.method === 'POST' && c.path === '/logout')).toBe(true))
  })

  it('shows a server error when editing a transaction into a duplicate', async () => {
    mockApi({
      ...baseRoutes,
      'GET /transactions': { body: [{ id: 1, date: '2026-06-15', merchant: 'Coffee', amount: 3, net_amount: 3, paybacks: [], category: 'Dining Out' }] },
      'PATCH /transactions/1': { status: 409, body: { detail: 'A transaction with this date, merchant, and amount already exists.' } },
    })
    renderApp()
    await userEvent.click((await screen.findAllByText('Dining Out', { selector: 'span' }))[0])
    await userEvent.click(screen.getByTitle('Edit transaction'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/already exists/)
    // stays in edit mode so the user can fix it
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })
})

describe('transaction cards', () => {
  it('shows the card on a transaction and moves it to another card', async () => {
    const { calls } = mockApi({
      ...baseRoutes,
      'GET /accounts': { body: [{ id: 1, name: 'AMEX Cobalt', kind: 'credit' }, { id: 2, name: 'TD Visa', kind: 'credit' }] },
      'GET /transactions': { body: [{ id: 5, date: '2026-06-15', merchant: 'Coffee', amount: 3, net_amount: 3, paybacks: [], category: 'Dining Out', account_id: 1 }] },
      'PATCH /transactions/5': { body: {} },
    })
    renderApp()
    await userEvent.click((await screen.findAllByText('Dining Out', { selector: 'span' }))[0])
    expect(await screen.findByText('AMEX Cobalt', { selector: 'span' })).toBeInTheDocument()
    await userEvent.click(screen.getByTitle('Edit transaction'))
    const editRow = screen.getByLabelText('Card', { selector: 'select[aria-label]' }).closest('li') as HTMLElement
    await userEvent.selectOptions(within(editRow).getByLabelText('Card'), 'TD Visa')
    await userEvent.click(within(editRow).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.find(c => c.method === 'PATCH')?.body).toMatchObject({ account_id: 2 }))
  })
})

describe('net totals', () => {
  it('counts a purchase at its cost after paybacks', async () => {
    mockApi({
      ...baseRoutes,
      'GET /transactions': { body: [
        { id: 1, date: '2026-12-06', merchant: 'Watch', amount: 1174.07, net_amount: 574.07, category: 'Other', account_id: null,
          paybacks: [{ id: 1, amount: 600, date: '2026-12-07', from_name: null }] },
      ] },
    })
    renderApp()
    expect(await screen.findByText('$574.07', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Other/ })).toHaveTextContent('$574.07')
  })
})

describe('payback rows', () => {
  const watch = {
    id: 1, date: '2026-12-06', merchant: 'Watch', amount: 1174.07, net_amount: 574.07, category: 'Other', account_id: null,
    paybacks: [{ id: 8, amount: 600, date: '2026-12-07', from_name: 'Sam' }],
  }

  it('shows the original amount crossed out, the net and each payback', async () => {
    mockApi({ ...baseRoutes, 'GET /transactions': { body: [watch] } })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: /Other/ }))
    expect(screen.getByText('$1,174.07')).toHaveClass('line-through')
    expect(screen.getByRole('list', { name: 'Paybacks for Watch' })).toHaveTextContent('↩ $600.00 from Sam · 2026-12-07')
  })

  it('marks a fully paid-back purchase and disables adding more', async () => {
    mockApi({ ...baseRoutes, 'GET /transactions': { body: [{ ...watch, amount: 600, net_amount: 0 }] } })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: /Other/ }))
    expect(screen.getByText('Fully paid back')).toBeInTheDocument()
    expect(screen.getByTitle('Add payback')).toBeDisabled()
  })

  it('removes a payback after confirming', async () => {
    const { calls } = mockApi({ ...baseRoutes, 'GET /transactions': { body: [watch] }, 'DELETE /paybacks/8': { body: { deleted: 8 } } })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: /Other/ }))
    await userEvent.click(screen.getByTitle('Remove payback'))
    await waitFor(() => expect(calls.some(c => c.method === 'DELETE' && c.path === '/paybacks/8')).toBe(true))
  })
})

describe('group by', () => {
  it('regroups the overview by card and hides category budgets', async () => {
    mockApi({
      ...baseRoutes,
      'GET /budgets': { body: { 'Dining Out': 100 } },
      'GET /accounts': { body: [{ id: 1, name: 'AMEX Cobalt', kind: 'credit' }] },
      'GET /transactions': { body: [
        { id: 1, date: '2026-06-15', merchant: 'Coffee', amount: 3, net_amount: 3, paybacks: [], category: 'Dining Out', account_id: 1 },
        { id: 2, date: '2026-06-16', merchant: 'Lunch', amount: 9, net_amount: 9, paybacks: [], category: 'Other', account_id: null },
      ] },
    })
    renderApp()
    expect(await screen.findByText('$100.00 budget')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Group by'), 'card')
    expect(screen.getByRole('heading', { name: 'By Card' })).toBeInTheDocument()
    expect(screen.getAllByText('AMEX Cobalt', { selector: 'span' }).length).toBeGreaterThan(0)
    expect(screen.getAllByText('No card', { selector: 'span' }).length).toBeGreaterThan(0)
    expect(screen.queryByText('$100.00 budget')).toBeNull()
  })
})

describe('CategorySettings', () => {
  it('URL-encodes category names in DELETE paths', async () => {
    const evil = '../../transactions/1?x=#'
    const { fetchMock } = mockApi({
      ...baseRoutes,
      'GET /categories': { body: [evil] },
      'GET /transactions': { body: [] },
      'DELETE *': { body: {} },
    })
    renderApp()
    await userEvent.click(await screen.findByText('Categories & Budgets'))
    await screen.findAllByText(evil)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await userEvent.click(screen.getByTitle('Remove category'))
    await waitFor(() => expect(fetchMock.mock.calls.some(c => (c[1] as RequestInit)?.method === 'DELETE')).toBe(true))
    const url = String(fetchMock.mock.calls.find(c => (c[1] as RequestInit)?.method === 'DELETE')![0])
    expect(url.endsWith('/categories/' + encodeURIComponent(evil))).toBe(true)
    expect(url).not.toContain('../')
  })

  it('surfaces validation errors when adding a category', async () => {
    mockApi({
      ...baseRoutes,
      'GET /transactions': { body: [] },
      'POST /categories': { status: 422, body: { detail: 'Invalid request.', errors: [{ loc: ['body', 'name'], msg: 'String should have at most 50 characters' }] } },
    })
    renderApp()
    await userEvent.click(await screen.findByText('Categories & Budgets'))
    await userEvent.type(screen.getByPlaceholderText('New category name'), 'x'.repeat(60))
    const settings = screen.getByPlaceholderText('New category name').closest('section') as HTMLElement
    await userEvent.click(within(settings).getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('name: String should have at most 50 characters')
  })
})

describe('transaction rows', () => {
  const routes = {
    ...baseRoutes,
    'GET /transactions': { body: [{ id: 9, date: '2026-06-15', merchant: 'Coffee', amount: 22.6, net_amount: 22.6, paybacks: [], category: 'Dining Out', account_id: null }] },
    'DELETE /transactions/9': { body: { deleted: 9 } },
  }

  it('opens a category from a keyboard-reachable button', async () => {
    mockApi(routes)
    renderApp()
    const header = await screen.findByRole('button', { name: /Dining Out/ })
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTitle('Edit transaction').closest('ul')).toHaveAttribute('inert')
    await userEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTitle('Edit transaction').closest('ul')).not.toHaveAttribute('inert')
  })

  it('shows the amount to two decimals when editing', async () => {
    mockApi(routes)
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: /Dining Out/ }))
    await userEvent.click(screen.getByTitle('Edit transaction'))
    expect(screen.getByLabelText('Amount')).toHaveValue(22.6)
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('22.60')
  })

  it('deletes a transaction only after confirming', async () => {
    const { calls } = mockApi(routes)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: /Dining Out/ }))
    await userEvent.click(screen.getByTitle('Delete transaction'))
    expect(calls.some(c => c.method === 'DELETE')).toBe(false)
    await userEvent.click(screen.getByTitle('Delete transaction'))
    await waitFor(() => expect(calls.some(c => c.method === 'DELETE' && c.path === '/transactions/9')).toBe(true))
    expect(confirm).toHaveBeenCalledWith('Delete Coffee ($22.60) on 2026-06-15?')
  })
})

describe('CategorySettings budgets and deletes', () => {
  it('saves a budget only when Save is pressed, then confirms it', async () => {
    const { calls } = mockApi({ ...baseRoutes, 'GET /transactions': { body: [] }, 'POST /budgets': { body: {} } })
    renderApp()
    await userEvent.click(await screen.findByText('Categories & Budgets'))
    const input = await screen.findByLabelText('Other monthly budget')
    await userEvent.type(input, '200')
    await userEvent.tab()
    expect(calls.some(c => c.path === '/budgets' && c.method === 'POST')).toBe(false)
    const row = input.closest('div.grid') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.find(c => c.path === '/budgets' && c.method === 'POST')?.body).toEqual({ category: 'Other', monthly_limit: 200 }))
    expect(await within(row).findByText('Saved ✓')).toBeInTheDocument()
  })

  it('does not delete a category when the confirm is cancelled', async () => {
    const { calls } = mockApi({ ...baseRoutes, 'GET /transactions': { body: [] }, 'DELETE *': { body: {} } })
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderApp()
    await userEvent.click(await screen.findByText('Categories & Budgets'))
    await userEvent.click((await screen.findAllByTitle('Remove category'))[0])
    expect(calls.some(c => c.method === 'DELETE')).toBe(false)
  })
})

describe('App load errors', () => {
  it('shows an error instead of an empty account when loading fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockApi({ ...baseRoutes, 'GET /transactions': { status: 500, body: { detail: 'Internal server error.' } } })
    renderApp()
    const alert = await screen.findByText("Couldn't load your data. Check your connection and try again.")
    expect(alert.closest('[role="alert"]')).not.toBeNull()
  })

  it('retries and clears the error once loading succeeds', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let n = 0
    mockApi({
      ...baseRoutes,
      'GET /transactions': () => (n++ === 0 ? { status: 500 } : { body: txns }),
    })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(screen.queryByText("Couldn't load your data. Check your connection and try again.")).toBeNull(),
    )
    expect((await screen.findAllByText(SCRIPT.slice(0, 50))).length).toBeGreaterThan(0)
  })
})
