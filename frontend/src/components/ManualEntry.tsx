import { useState, useEffect } from 'react'
import { apiFetch, errorMessage } from '../api'
import type { Account } from '../types'

interface Props {
  categories: string[]
  accounts: Account[]
  onSave: () => void
}

function today(): string {
  return new Date().toLocaleDateString('en-CA')
}

export default function ManualEntry({ categories, accounts, onSave }: Props) {
  const [date, setDate] = useState(today)
  const [merchant, setMerchant] = useState('')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState(categories[0] ?? '')
  const [accountId, setAccountId] = useState('')

  useEffect(() => {
    if (category === '' && categories.length > 0) setCategory(categories[0])
  }, [categories, category])
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)

  useEffect(() => {
    if (!message || message.error) return
    const timer = setTimeout(() => setMessage(null), 3000)
    return () => clearTimeout(timer)
  }, [message])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    try {
      const res = await apiFetch('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          date,
          merchant,
          amount: parseFloat(amount),
          category,
          ...(accountId ? { account_id: Number(accountId) } : {}),
        }),
      })
      if (!res.ok) throw new Error(await errorMessage(res))
      // Date and card stay: entries are usually added in runs from one statement.
      setMerchant('')
      setAmount('')
      setCategory(categories[0] ?? '')
      setMessage({ text: 'Transaction added.', error: false })
      onSave()
    } catch (e: unknown) {
      setMessage({ text: e instanceof Error ? e.message : 'Something went wrong.', error: true })
    } finally {
      setSaving(false)
    }
  }

  const inputClass = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 bg-surface placeholder-gray-400 focus:outline-none focus:border-green-400 focus:ring-1 focus:ring-green-400 transition-colors'
  const selectClass = `${inputClass} pr-8`

  return (
    <section className="bg-surface border border-gray-200 rounded-xl p-5 mb-4">
      <h2 className="text-sm font-normal text-gray-700 mb-4">Add a transaction</h2>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_0.8fr_1.2fr_1.2fr_auto] gap-3 items-end">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Date</label>
            <input
              type="date"
              required
              value={date}
              onChange={e => setDate(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Description</label>
            <input
              type="text"
              required
              placeholder="Merchant name"
              value={merchant}
              onChange={e => setMerchant(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Amount ($)</label>
            <input
              type="number"
              required
              min="0.01"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Category</label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className={selectClass}
            >
              {categories.map(c => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="manual-card" className="block text-xs text-gray-500 mb-1">Card</label>
            <select
              id="manual-card"
              value={accountId}
              onChange={e => setAccountId(e.target.value)}
              className={selectClass}
            >
              <option value="">No card</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="bg-green-600 text-white text-sm font-light px-4 py-2 rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Add'}
          </button>
        </div>
        {message && (
          <p role={message.error ? 'alert' : 'status'} className={`text-xs font-light ${message.error ? 'text-red-600' : 'text-green-600'}`}>
            {message.text}
          </p>
        )}
      </form>
    </section>
  )
}
