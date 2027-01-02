import { useState } from 'react'
import type { Transaction } from '../types'
import { apiFetch, errorMessage } from '../api'
import { formatMoney, splitShareCents } from '../money'

interface Props {
  transaction: Transaction
  onSaved: () => void
  onCancel: () => void
}

type Mode = 'single' | 'split'

interface PaybackItem {
  amount: number
  date: string
  from_name?: string
}

function today(): string {
  return new Date().toLocaleDateString('en-CA')
}

export default function PaybackForm({ transaction, onSaved, onCancel }: Props) {
  const [mode, setMode] = useState<Mode>('single')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today)
  const [fromName, setFromName] = useState('')
  const [people, setPeople] = useState('2')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const peopleCount = Number(people)
  const validSplit = Number.isInteger(peopleCount) && peopleCount >= 2 && peopleCount <= 51
  const shareCents = validSplit ? splitShareCents(transaction.amount, peopleCount) : 0
  const yourShareCents = Math.round(transaction.amount * 100) - shareCents * (peopleCount - 1)

  const items = (): PaybackItem[] => {
    if (mode === 'split') {
      return Array.from({ length: peopleCount - 1 }, () => ({ amount: shareCents / 100, date }))
    }
    const from = fromName.trim()
    return [{ amount: Number(amount), date, ...(from ? { from_name: from } : {}) }]
  }

  const canSave = mode === 'split' ? validSplit && shareCents > 0 : Number(amount) > 0

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      const res = await apiFetch(`/transactions/${transaction.id}/paybacks`, {
        method: 'POST',
        body: JSON.stringify({ items: items() }),
      })
      if (!res.ok) {
        setError(await errorMessage(res))
        return
      }
      onSaved()
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'text-sm sm:text-xs border border-gray-200 rounded-md px-2 py-2 sm:py-1.5 min-w-0 focus:outline-none focus:border-green-400 bg-surface text-gray-700'
  const tabCls = (m: Mode) =>
    `text-xs px-3 py-1.5 rounded-md whitespace-nowrap cursor-pointer transition-colors ${mode === m ? 'bg-green-600 text-white' : 'text-gray-500 hover:bg-gray-100'}`

  return (
    <form onSubmit={save} aria-label="Add payback" className="mt-1 mb-2 p-3 border border-green-300 rounded-lg bg-green-50/20">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs text-gray-500 min-w-0 truncate">Paid back for {transaction.merchant}</span>
        <div className="flex gap-1" role="group" aria-label="Payback type">
          <button type="button" aria-pressed={mode === 'single'} onClick={() => setMode('single')} className={tabCls('single')}>One payback</button>
          <button type="button" aria-pressed={mode === 'split'} onClick={() => setMode('split')} className={tabCls('split')}>Split</button>
        </div>
      </div>

      {error && <p role="alert" className="text-xs text-red-600 font-light mb-2">{error}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-[6rem_8.5rem_1fr] gap-2">
        {mode === 'single' ? (
          <>
            <input type="number" aria-label="Payback amount" required min="0.01" step="0.01" placeholder="0.00"
              value={amount} onChange={e => setAmount(e.target.value)} className={inputCls} />
            <input type="date" aria-label="Payback date" required value={date} onChange={e => setDate(e.target.value)} className={inputCls} />
            <input type="text" aria-label="From" placeholder="From (optional)" maxLength={100}
              value={fromName} onChange={e => setFromName(e.target.value)} className={`${inputCls} col-span-2 sm:col-span-1`} />
          </>
        ) : (
          <>
            <label className="flex items-center gap-2 text-xs text-gray-500">
              People
              <input type="number" aria-label="People including you" min="2" max="51" step="1"
                value={people} onChange={e => setPeople(e.target.value)} className={`${inputCls} w-full`} />
            </label>
            <input type="date" aria-label="Payback date" required value={date} onChange={e => setDate(e.target.value)} className={inputCls} />
            <p className="col-span-2 sm:col-span-1 self-center text-xs text-gray-500">
              {validSplit
                ? `${peopleCount - 1} paybacks of ${formatMoney(shareCents / 100)} · you pay ${formatMoney(yourShareCents / 100)}`
                : 'Enter 2 to 51 people, including you.'}
            </p>
          </>
        )}
      </div>

      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onCancel}
          className="text-gray-500 hover:text-gray-700 text-sm sm:text-xs px-3 py-2 sm:py-1.5 rounded-md hover:bg-gray-100 cursor-pointer transition-colors">
          Cancel
        </button>
        <button type="submit" disabled={!canSave || saving}
          className="bg-green-600 text-white hover:bg-green-700 text-sm sm:text-xs px-4 py-2 sm:py-1.5 rounded-md disabled:opacity-40 cursor-pointer transition-colors">
          {saving ? 'Saving…' : 'Add payback'}
        </button>
      </div>
    </form>
  )
}
