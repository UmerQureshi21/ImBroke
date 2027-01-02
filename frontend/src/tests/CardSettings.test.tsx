import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CardSettings from '../components/CardSettings'
import { clearTokens } from '../api'
import { mockApi } from './helpers'

beforeEach(() => clearTokens())

const amex = { id: 3, name: 'AMEX Cobalt', kind: 'credit' as const }

describe('CardSettings', () => {
  it('adds a card with its type', async () => {
    const onRefresh = vi.fn()
    const { calls } = mockApi({ 'POST /accounts': { status: 201, body: { id: 1, name: 'TD Debit', kind: 'debit' } } })
    render(<CardSettings accounts={[]} onRefresh={onRefresh} />)
    await userEvent.type(screen.getByPlaceholderText('New card name'), 'TD Debit')
    await userEvent.selectOptions(screen.getByLabelText('New card type'), 'debit')
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }))
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
    expect(calls[0].body).toEqual({ name: 'TD Debit', kind: 'debit' })
  })

  it('shows Save only after the card is changed', async () => {
    render(<CardSettings accounts={[amex]} onRefresh={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    await userEvent.type(screen.getByLabelText('Card name'), ' Card')
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('saves a rename and confirms it', async () => {
    const onRefresh = vi.fn()
    const { calls } = mockApi({ 'PATCH /accounts/3': { body: { ...amex, name: 'Cobalt' } } })
    render(<CardSettings accounts={[amex]} onRefresh={onRefresh} />)
    await userEvent.clear(screen.getByLabelText('Card name'))
    await userEvent.type(screen.getByLabelText('Card name'), 'Cobalt')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Saved ✓')).toBeInTheDocument()
    expect(calls[0].body).toEqual({ name: 'Cobalt', kind: 'credit' })
    expect(onRefresh).toHaveBeenCalledOnce()
  })

  it('shows a duplicate-name error from the server', async () => {
    mockApi({ 'POST /accounts': { status: 409, body: { detail: 'A card with this name already exists.' } } })
    render(<CardSettings accounts={[amex]} onRefresh={vi.fn()} />)
    await userEvent.type(screen.getByPlaceholderText('New card name'), 'AMEX Cobalt')
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already exists')
  })

  it('deletes a card only after confirming', async () => {
    const onRefresh = vi.fn()
    const { calls } = mockApi({ 'DELETE /accounts/3': { body: { deleted: 3 } } })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    render(<CardSettings accounts={[amex]} onRefresh={onRefresh} />)
    await userEvent.click(screen.getByTitle('Delete card'))
    expect(calls).toHaveLength(0)
    await userEvent.click(screen.getByTitle('Delete card'))
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
    expect(confirm).toHaveBeenCalledTimes(2)
  })
})
