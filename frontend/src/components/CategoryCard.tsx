import { useState } from 'react'
import type { Account, CategorySummary, Payback, Transaction } from '../types'
import { apiFetch, errorMessage } from '../api'
import { formatMoney } from '../money'
import PaybackForm from './PaybackForm'

interface Props {
  category: string
  summary: CategorySummary
  budget?: number
  spillover?: number
  expanded: boolean
  categories: string[]
  accounts: Account[]
  onToggle: () => void
  onUpdate: () => void
}

interface EditDraft {
  date: string
  merchant: string
  amount: string
  category: string
  account_id: number | null
}

export default function CategoryCard({ category, summary, budget, spillover = 0, expanded, categories, accounts, onToggle, onUpdate }: Props) {
  const effective = summary.total + spillover
  const pct = budget ? effective / budget : 0
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null)
  const [savingId, setSavingId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [paybackFor, setPaybackFor] = useState<number | null>(null)

  const handleDelete = async (t: Transaction) => {
    if (!window.confirm(`Delete ${t.merchant} (${formatMoney(t.amount)}) on ${t.date}?`)) return
    const id = t.id
    setDeletingId(id)
    setError('')
    try {
      const res = await apiFetch(`/transactions/${id}`, { method: 'DELETE' })
      if (!res.ok) setError(await errorMessage(res))
    } catch {
      setError('Network error. Please try again.')
    }
    setDeletingId(null)
    onUpdate()
  }

  const handleEditSave = async (id: number) => {
    if (!editDraft) return
    setSavingId(id)
    setError('')
    let ok = false
    try {
      const res = await apiFetch(`/transactions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...editDraft, amount: Number(editDraft.amount) }),
      })
      ok = res.ok
      if (!ok) setError(await errorMessage(res))
    } catch {
      setError('Network error. Please try again.')
    }
    setSavingId(null)
    if (!ok) return
    setEditingId(null)
    setEditDraft(null)
    onUpdate()
  }

  const removePayback = async (t: Transaction, p: Payback) => {
    const from = p.from_name ? ` from ${p.from_name}` : ''
    if (!window.confirm(`Remove the ${formatMoney(p.amount)} payback${from} on ${t.merchant}?`)) return
    setError('')
    try {
      const res = await apiFetch(`/paybacks/${p.id}`, { method: 'DELETE' })
      if (!res.ok) setError(await errorMessage(res))
    } catch {
      setError('Network error. Please try again.')
    }
    onUpdate()
  }

  const cardName = (id: number | null) => accounts.find(a => a.id === id)?.name

  const openEdit = (t: Transaction) => {
    setEditingId(t.id)
    setEditDraft({ date: t.date, merchant: t.merchant, amount: t.amount.toFixed(2), category: t.category, account_id: t.account_id })
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditDraft(null)
  }

  const inputCls = 'text-sm sm:text-xs border border-gray-200 rounded-md px-2 py-2 sm:py-1.5 min-w-0 focus:outline-none focus:border-green-400 bg-surface text-gray-700'

  return (
    <div
      className={`bg-surface border rounded-xl p-5 cursor-pointer transition-all ${
        expanded
          ? 'border-green-400 col-span-full'
          : 'border-gray-200 hover:border-green-300 hover:shadow-sm'
      }`}
      onClick={onToggle}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={e => { e.stopPropagation(); onToggle() }}
        className="w-full flex justify-between items-center text-left cursor-pointer"
      >
        <span className="font-light text-[0.95rem] text-gray-900">{category}</span>
        <div className="flex items-center gap-2.5">
          <span className="font-normal text-[1.1rem] text-green-600">{formatMoney(summary.total)}</span>
          <span
            className={`text-gray-400 text-lg leading-none inline-block transition-transform duration-300 ${
              expanded ? 'rotate-90 text-green-600' : ''
            }`}
          >
            ›
          </span>
        </div>
      </button>

      <div className="mt-1 text-xs text-gray-400">
        {summary.count} transaction{summary.count !== 1 ? 's' : ''}
      </div>

      {budget !== undefined && (
        <div className="mt-3">
          <div className="flex justify-between text-xs text-gray-500 mb-1.5">
            <span>{formatMoney(effective)} spent</span>
            <span>{formatMoney(budget)} budget</span>
          </div>
          {spillover > 0 && (
            <div className="flex justify-between text-xs text-amber-600 mb-1.5">
              <span>↪ Carried from last month</span>
              <span>+{formatMoney(spillover)}</span>
            </div>
          )}
          <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${
                pct >= 1 ? 'bg-red-500' : pct >= 0.8 ? 'bg-amber-400' : 'bg-green-500'
              }`}
              style={{ width: `${Math.min(pct * 100, 100)}%` }}
            />
          </div>
        </div>
      )}

      <div
        className="grid transition-[grid-template-rows] duration-300 ease-in-out"
        style={{ gridTemplateRows: expanded ? '1fr' : '0fr' }}
      >
        <ul className="overflow-hidden cursor-default" inert={!expanded} onClick={e => e.stopPropagation()}>
          <div className="mt-4 pt-3 border-t border-gray-100">
            {error && <p role="alert" className="text-xs text-red-600 font-light mb-2">{error}</p>}
            {[...summary.transactions]
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((t) =>
                editingId === t.id && editDraft ? (
                  <li
                    key={t.id}
                    className="py-2 px-3 my-1 border border-green-300 rounded-lg bg-green-50/20"
                    onClick={e => e.stopPropagation()}
                  >
                    <div className="grid grid-cols-2 sm:grid-cols-[8.5rem_1fr_6rem] gap-2 mb-2">
                      <input
                        type="date"
                        aria-label="Date"
                        value={editDraft.date}
                        onChange={e => setEditDraft({ ...editDraft, date: e.target.value })}
                        className={inputCls}
                      />
                      <input
                        type="text"
                        aria-label="Merchant"
                        value={editDraft.merchant}
                        onChange={e => setEditDraft({ ...editDraft, merchant: e.target.value })}
                        placeholder="Merchant"
                        className={`${inputCls} col-span-2 sm:col-span-1 row-start-2 sm:row-start-auto`}
                      />
                      <input
                        type="number"
                        aria-label="Amount"
                        step="0.01"
                        min="0.01"
                        value={editDraft.amount}
                        onChange={e => setEditDraft({ ...editDraft, amount: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                    <div className="grid grid-cols-2 sm:flex gap-2 items-center">
                      <select
                        aria-label="Category"
                        value={editDraft.category}
                        onChange={e => setEditDraft({ ...editDraft, category: e.target.value })}
                        className={`${inputCls} sm:flex-1`}
                      >
                        {categories.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                      <select
                        aria-label="Card"
                        value={editDraft.account_id ?? ''}
                        disabled={editDraft.account_id === null && accounts.length === 0}
                        onChange={e => setEditDraft({ ...editDraft, account_id: e.target.value ? Number(e.target.value) : null })}
                        className={`${inputCls} sm:flex-1`}
                      >
                        {editDraft.account_id === null && <option value="">No card</option>}
                        {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                      <div className="col-span-2 flex justify-end gap-2">
                        <button
                          onClick={cancelEdit}
                          className="text-gray-500 hover:text-gray-700 text-sm sm:text-xs px-3 py-2 sm:py-1.5 rounded-md hover:bg-gray-100 cursor-pointer transition-colors"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => handleEditSave(t.id)}
                          disabled={savingId === t.id}
                          className="bg-green-600 text-white hover:bg-green-700 text-sm sm:text-xs px-4 py-2 sm:py-1.5 rounded-md disabled:opacity-40 cursor-pointer font-normal transition-colors"
                        >
                          {savingId === t.id ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                    </div>
                  </li>
                ) : (
                  <li key={t.id} className="py-1">
                    <div className="grid grid-cols-[80px_1fr_auto_auto_auto_auto] sm:grid-cols-[110px_1fr_auto_auto_auto_auto] gap-1 sm:gap-2 items-center">
                      <span className="text-gray-400 text-[0.65rem] sm:text-[0.72rem]">{t.date}</span>
                      <span className="min-w-0 truncate">
                        <span className="text-gray-700 text-sm font-light">{t.merchant}</span>
                        {cardName(t.account_id) && (
                          <span className="ml-2 text-[0.65rem] text-gray-400">{cardName(t.account_id)}</span>
                        )}
                      </span>
                      <span className="text-right leading-tight">
                        {t.paybacks.length > 0 && (
                          <span className="block text-[0.65rem] text-gray-400 line-through">{formatMoney(t.amount)}</span>
                        )}
                        <span className="text-gray-900 text-sm font-light">{formatMoney(t.net_amount)}</span>
                      </span>

                      <button
                        onClick={() => setPaybackFor(paybackFor === t.id ? null : t.id)}
                        disabled={t.net_amount <= 0}
                        title="Add payback"
                        aria-expanded={paybackFor === t.id}
                        className="text-gray-400 hover:text-green-600 transition-colors text-sm px-2.5 py-2 rounded hover:bg-green-50 disabled:opacity-30 disabled:cursor-default cursor-pointer"
                      >
                        ↩
                      </button>

                      <button
                        onClick={() => openEdit(t)}
                        title="Edit transaction"
                        className="text-gray-400 hover:text-green-600 transition-colors text-sm px-2.5 py-2 rounded hover:bg-green-50 cursor-pointer"
                      >
                        ✎
                      </button>

                      <button
                        onClick={() => handleDelete(t)}
                        disabled={deletingId === t.id}
                        title="Delete transaction"
                        className="text-gray-400 hover:text-red-500 transition-colors text-sm px-2.5 py-2 rounded hover:bg-red-50 disabled:opacity-40 cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>

                    {t.paybacks.length > 0 && (
                      <ul aria-label={`Paybacks for ${t.merchant}`} className="ml-[88px] sm:ml-[118px] mt-0.5 space-y-0.5">
                        {t.net_amount <= 0 && (
                          <li className="text-[0.7rem] text-green-600">Fully paid back</li>
                        )}
                        {t.paybacks.map(p => (
                          <li key={p.id} className="flex items-center gap-2 text-[0.7rem] text-gray-500">
                            <span>↩ {formatMoney(p.amount)}{p.from_name ? ` from ${p.from_name}` : ''} · {p.date}</span>
                            <button
                              onClick={() => removePayback(t, p)}
                              title="Remove payback"
                              className="text-gray-400 hover:text-red-500 px-2 py-1 rounded cursor-pointer"
                            >
                              ×
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    {paybackFor === t.id && (
                      <PaybackForm
                        transaction={t}
                        onCancel={() => setPaybackFor(null)}
                        onSaved={() => { setPaybackFor(null); onUpdate() }}
                      />
                    )}
                  </li>
                )
              )}
          </div>
        </ul>
      </div>
    </div>
  )
}
