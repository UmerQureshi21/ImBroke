import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PaybackForm from '../components/PaybackForm'
import { clearTokens } from '../api'
import { mockApi } from './helpers'
import type { Transaction } from '../types'

beforeEach(() => clearTokens())

const meal: Transaction = {
  id: 4, date: '2026-12-20', merchant: 'Dinner', amount: 100, net_amount: 100,
  category: 'Dining Out', account_id: null, paybacks: [],
}

describe('PaybackForm', () => {
  it('adds one payback with who it was from', async () => {
    const onSaved = vi.fn()
    const { calls } = mockApi({ 'POST /transactions/4/paybacks': { status: 201, body: {} } })
    render(<PaybackForm transaction={meal} onSaved={onSaved} onCancel={vi.fn()} />)
    await userEvent.type(screen.getByLabelText('Payback amount'), '60')
    await userEvent.type(screen.getByLabelText('From'), 'Sam')
    await userEvent.click(screen.getByRole('button', { name: 'Add payback' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(calls[0].body).toEqual({ items: [{ amount: 60, date: new Date().toLocaleDateString('en-CA'), from_name: 'Sam' }] })
  })

  it('splits a bill: 4 people on $100 adds 3 paybacks of $25', async () => {
    const { calls } = mockApi({ 'POST /transactions/4/paybacks': { status: 201, body: {} } })
    render(<PaybackForm transaction={meal} onSaved={vi.fn()} onCancel={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Split' }))
    await userEvent.clear(screen.getByLabelText('People including you'))
    await userEvent.type(screen.getByLabelText('People including you'), '4')
    expect(screen.getByText('3 paybacks of $25.00 · you pay $25.00')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add payback' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    const items = (calls[0].body as { items: { amount: number }[] }).items
    expect(items.map(i => i.amount)).toEqual([25, 25, 25])
  })

  it('keeps Add payback disabled until an amount is entered', () => {
    render(<PaybackForm transaction={meal} onSaved={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Add payback' })).toBeDisabled()
  })

  it('rejects a split of fewer than 2 people', async () => {
    render(<PaybackForm transaction={meal} onSaved={vi.fn()} onCancel={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Split' }))
    await userEvent.clear(screen.getByLabelText('People including you'))
    await userEvent.type(screen.getByLabelText('People including you'), '1')
    expect(screen.getByText('Enter 2 to 51 people, including you.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add payback' })).toBeDisabled()
  })

  it('shows the server error when paybacks would exceed the purchase', async () => {
    const onSaved = vi.fn()
    mockApi({ 'POST /transactions/4/paybacks': { status: 400, body: { detail: "Paybacks can't add up to more than the purchase." } } })
    render(<PaybackForm transaction={meal} onSaved={onSaved} onCancel={vi.fn()} />)
    await userEvent.type(screen.getByLabelText('Payback amount'), '150')
    await userEvent.click(screen.getByRole('button', { name: 'Add payback' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('more than the purchase')
    expect(onSaved).not.toHaveBeenCalled()
  })
})
