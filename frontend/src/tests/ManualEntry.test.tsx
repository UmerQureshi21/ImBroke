import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ManualEntry from '../components/ManualEntry'
import { clearTokens } from '../api'
import { mockApi, XSS } from './helpers'

beforeEach(() => clearTokens())

async function fill(merchant: string, amount = '12.50') {
  const date = document.querySelector('input[type="date"]') as HTMLInputElement
  await userEvent.clear(date)
  await userEvent.type(date, '2026-06-15')
  await userEvent.type(screen.getByPlaceholderText('Merchant name'), merchant)
  await userEvent.type(screen.getByPlaceholderText('0.00'), amount)
  await userEvent.click(screen.getByRole('button', { name: /add/i }))
}

describe('ManualEntry', () => {
  it('posts the transaction as JSON data and calls onSave', async () => {
    const onSave = vi.fn()
    const { calls } = mockApi({ 'POST /transactions': { body: { id: 1 } } })
    render(<ManualEntry categories={['Dining Out', 'Other']} accounts={[]} onSave={onSave} />)
    await fill(XSS)
    expect(await screen.findByText('Transaction added.')).toBeInTheDocument()
    expect(calls[0].body).toEqual({ date: '2026-06-15', merchant: XSS, amount: 12.5, category: 'Dining Out' })
    expect(onSave).toHaveBeenCalledOnce()
    expect(document.querySelector('img')).toBeNull()
  })

  it('shows duplicate (409) errors from the server', async () => {
    const onSave = vi.fn()
    mockApi({ 'POST /transactions': { status: 409, body: { detail: 'A transaction with this date, merchant, and amount already exists.' } } })
    render(<ManualEntry categories={['Other']} accounts={[]} onSave={onSave} />)
    await fill('Coffee')
    expect(await screen.findByText(/already exists/)).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows field-level validation errors (422)', async () => {
    mockApi({ 'POST /transactions': { status: 422, body: { detail: 'Invalid request.', errors: [{ loc: ['body', 'amount'], msg: 'Input should be greater than or equal to 0.01' }] } } })
    render(<ManualEntry categories={['Other']} accounts={[]} onSave={vi.fn()} />)
    await fill('Coffee', '5')
    expect(await screen.findByText(/amount: Input should be greater/)).toBeInTheDocument()
  })

  it('survives a non-JSON 502 from the proxy', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502 })))
    render(<ManualEntry categories={['Other']} accounts={[]} onSave={vi.fn()} />)
    await fill('Coffee')
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument()
  })
})

describe('ManualEntry defaults', () => {
  it("starts on today's date", () => {
    render(<ManualEntry categories={['Other']} accounts={[]} onSave={vi.fn()} />)
    expect((document.querySelector('input[type="date"]') as HTMLInputElement).value).toBe(new Date().toLocaleDateString('en-CA'))
  })

  it('keeps the date after adding and clears the success message', async () => {
    mockApi({ 'POST /transactions': { body: { id: 1 } } })
    render(<ManualEntry categories={['Other']} accounts={[]} onSave={vi.fn()} />)
    await fill('Coffee')
    expect(await screen.findByText('Transaction added.')).toBeInTheDocument()
    expect((document.querySelector('input[type="date"]') as HTMLInputElement).value).toBe('2026-06-15')
    await waitFor(() => expect(screen.queryByText('Transaction added.')).toBeNull(), { timeout: 4000 })
  })
})

describe('ManualEntry card', () => {
  const accounts = [{ id: 7, name: 'AMEX Cobalt', kind: 'credit' as const }]

  it('sends the chosen card and keeps it selected for the next entry', async () => {
    const { calls } = mockApi({ 'POST /transactions': { body: { id: 1 } } })
    render(<ManualEntry categories={['Other']} accounts={accounts} onSave={vi.fn()} />)
    await userEvent.selectOptions(screen.getByLabelText('Card'), 'AMEX Cobalt')
    await fill('Coffee')
    await screen.findByText('Transaction added.')
    expect(calls[0].body).toMatchObject({ account_id: 7 })
    expect((screen.getByLabelText('Card') as HTMLSelectElement).value).toBe('7')
  })

  it('omits account_id when no card is chosen', async () => {
    const { calls } = mockApi({ 'POST /transactions': { body: { id: 1 } } })
    render(<ManualEntry categories={['Other']} accounts={accounts} onSave={vi.fn()} />)
    await fill('Coffee')
    await screen.findByText('Transaction added.')
    expect(calls[0].body).not.toHaveProperty('account_id')
  })
})
