import { useState, useEffect } from 'react'
import type { Transaction } from '../types'
import { apiFetch, errorMessage, fetchJson, LOAD_ERROR_MESSAGE } from '../api'
import { formatMoney } from '../money'

interface FixedCost {
  id: number
  display_name: string
  merchant_pattern: string
  monthly_amount: number
}

interface Props {
  transactions: Transaction[]
}

const INCOME_KEY = 'mm_monthly_income'

export default function FixedCostsSection({ transactions }: Props) {
  const [items, setItems] = useState<FixedCost[]>([])
  const [total, setTotal] = useState(0)
  const [income, setIncome] = useState<number>(() => {
    try {
      const v = parseFloat(localStorage.getItem(INCOME_KEY) ?? '')
      return Number.isFinite(v) && v > 0 ? v : 4096
    } catch {
      return 4096
    }
  })
  const [error, setError] = useState('')
  const [editingIncome, setEditingIncome] = useState(false)
  const [incomeDraft, setIncomeDraft] = useState('')

  const [showAdd, setShowAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPattern, setNewPattern] = useState('')
  const [newAmount, setNewAmount] = useState('')
  const [adding, setAdding] = useState(false)

  const [editingId, setEditingId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState<Partial<FixedCost>>({})

  const fetchItems = async () => {
    try {
      const data = await fetchJson<{ items: FixedCost[]; total: number }>(
        '/fixed-costs',
        v => Array.isArray((v as { items?: unknown })?.items),
      )
      setItems(data.items)
      setTotal(data.total)
    } catch (err) {
      console.error(err)
      setError(LOAD_ERROR_MESSAGE)
    }
  }

  const mutate = async (path: string, init: RequestInit) => {
    setError('')
    try {
      const res = await apiFetch(path, init)
      if (!res.ok) setError(await errorMessage(res))
      return res.ok
    } catch {
      setError('Network error. Please try again.')
      return false
    }
  }

  useEffect(() => { fetchItems() }, [])

  const handleDelete = async (id: number) => {
    await mutate(`/fixed-costs/${id}`, { method: 'DELETE' })
    fetchItems()
  }

  const handleAdd = async () => {
    if (!newName.trim() || !newPattern.trim() || !newAmount) return
    setAdding(true)
    const ok = await mutate('/fixed-costs', {
      method: 'POST',
      body: JSON.stringify({
        display_name: newName.trim(),
        merchant_pattern: newPattern.trim(),
        monthly_amount: parseFloat(newAmount),
      }),
    })
    setAdding(false)
    if (!ok) return
    setNewName(''); setNewPattern(''); setNewAmount('')
    setShowAdd(false)
    fetchItems()
  }

  const openRowEdit = (fc: FixedCost) => {
    setEditingId(fc.id)
    setEditDraft({ display_name: fc.display_name, merchant_pattern: fc.merchant_pattern, monthly_amount: fc.monthly_amount })
  }

  const saveRowEdit = async (id: number) => {
    const ok = await mutate(`/fixed-costs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(editDraft),
    })
    if (!ok) return
    setEditingId(null)
    fetchItems()
  }

  const saveIncome = (val: string) => {
    const parsed = parseFloat(val)
    if (!isNaN(parsed) && parsed > 0) {
      setIncome(parsed)
      try { localStorage.setItem(INCOME_KEY, String(parsed)) } catch { /* storage unavailable */ }
    }
    setEditingIncome(false)
  }

  const matchFor = (pattern: string) =>
    transactions.filter(t => t.merchant.toLowerCase().includes(pattern.toLowerCase()))

  const remaining = income - total

  const inputCls = 'border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-green-400 bg-white w-full'

  return (
    <div className="mt-8 space-y-4">
      {error && <p role="alert" className="text-xs text-red-600 font-light">{error}</p>}
      {/* Income strip */}
      <div className="flex items-center justify-between bg-green-50 border border-green-100 rounded-xl px-4 py-3">
        <span className="text-sm text-gray-600">Monthly income</span>
        {editingIncome ? (
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-gray-400">$</span>
            <input
              type="number"
              autoFocus
              value={incomeDraft}
              onChange={e => setIncomeDraft(e.target.value)}
              onBlur={() => saveIncome(incomeDraft)}
              onKeyDown={e => {
                if (e.key === 'Enter') saveIncome(incomeDraft)
                if (e.key === 'Escape') setEditingIncome(false)
              }}
              className="w-28 text-right text-sm border border-green-300 rounded px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-green-400"
            />
          </div>
        ) : (
          <button
            onClick={() => { setIncomeDraft(String(income)); setEditingIncome(true) }}
            className="text-sm font-medium text-green-700 hover:text-green-900 cursor-pointer flex items-center gap-1.5"
          >
            ${income.toLocaleString('en-CA', { minimumFractionDigits: 2 })}
            <span className="text-xs text-green-400">✎</span>
          </button>
        )}
      </div>

      {/* Table */}
      <div className="border border-gray-200 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 uppercase tracking-wide">Expense</th>
              <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 uppercase tracking-wide hidden sm:table-cell">Keyword</th>
              <th className="text-left px-4 py-2.5 text-xs font-medium text-gray-500 uppercase tracking-wide">This month</th>
              <th className="text-right px-4 py-2.5 text-xs font-medium text-gray-500 uppercase tracking-wide">Monthly</th>
              <th className="w-16"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.map(fc => {
              const matches = matchFor(fc.merchant_pattern)
              const hit = matches.length > 0
              const hitTotal = matches.reduce((s, t) => s + t.amount, 0)

              if (editingId === fc.id) {
                return (
                  <tr key={fc.id} className="bg-green-50/40">
                    <td className="px-3 py-2">
                      <input
                        value={editDraft.display_name ?? ''}
                        onChange={e => setEditDraft(d => ({ ...d, display_name: e.target.value }))}
                        className={inputCls}
                      />
                    </td>
                    <td className="px-3 py-2 hidden sm:table-cell">
                      <input
                        value={editDraft.merchant_pattern ?? ''}
                        onChange={e => setEditDraft(d => ({ ...d, merchant_pattern: e.target.value }))}
                        className={inputCls}
                        placeholder="Keyword"
                      />
                    </td>
                    <td className="px-3 py-2 text-gray-400 text-xs">—</td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        value={editDraft.monthly_amount ?? ''}
                        onChange={e => setEditDraft(d => ({ ...d, monthly_amount: parseFloat(e.target.value) }))}
                        className={inputCls + ' text-right'}
                      />
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex gap-1 justify-end">
                        <button
                          onClick={() => saveRowEdit(fc.id)}
                          className="text-xs text-green-600 hover:text-green-800 cursor-pointer px-2 py-0.5 rounded border border-green-200 hover:bg-green-50"
                        >Save</button>
                        <button
                          onClick={() => setEditingId(null)}
                          className="text-xs text-gray-400 hover:text-gray-600 cursor-pointer"
                        >✕</button>
                      </div>
                    </td>
                  </tr>
                )
              }

              return (
                <tr key={fc.id} className="hover:bg-gray-50/60 transition-colors">
                  <td className="px-4 py-3 font-light text-gray-800">{fc.display_name}</td>
                  <td className="px-4 py-3 hidden sm:table-cell">
                    <span className="text-xs text-gray-400 font-mono">{fc.merchant_pattern}</span>
                  </td>
                  <td className="px-4 py-3">
                    {hit ? (
                      <span className="inline-flex items-center gap-1.5 text-green-600 text-xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-green-500 inline-block shrink-0"></span>
                        {matches.length === 1
                          ? formatMoney(matches[0].amount)
                          : `${matches.length} charges · ${formatMoney(hitTotal)}`}
                      </span>
                    ) : (
                      <span className="text-gray-300 text-xs">not yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-light text-gray-700">
                    {formatMoney(fc.monthly_amount)}
                  </td>
                  <td className="px-2 py-3">
                    <div className="flex gap-2 justify-end">
                      <button
                        onClick={() => openRowEdit(fc)}
                        className="text-gray-300 hover:text-green-500 transition-colors cursor-pointer text-xs"
                        title="Edit"
                      >✎</button>
                      <button
                        onClick={() => handleDelete(fc.id)}
                        className="text-gray-300 hover:text-red-400 transition-colors cursor-pointer text-xs"
                        title="Remove"
                      >✕</button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="bg-gray-50 border-t border-gray-200">
              <td className="px-4 py-3 text-sm font-medium text-gray-700" colSpan={2}>Total fixed costs</td>
              <td></td>
              <td className="px-4 py-3 text-right text-sm font-medium text-gray-900">
                {formatMoney(total)}
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Remaining */}
      <div className={`rounded-xl border px-4 py-4 flex items-center justify-between ${remaining >= 0 ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
        <div>
          <p className="text-sm font-medium text-gray-700">Remaining after fixed costs</p>
          <p className="text-xs text-gray-500 mt-0.5">Income − fixed = discretionary budget</p>
        </div>
        <p className={`text-2xl font-light tabular-nums ${remaining >= 0 ? 'text-green-700' : 'text-red-600'}`}>
          {remaining < 0 ? '−' : ''}${Math.abs(remaining).toLocaleString('en-CA', { minimumFractionDigits: 2 })}
        </p>
      </div>

      {/* Add new */}
      {showAdd ? (
        <div className="border border-gray-200 rounded-xl p-4 space-y-3">
          <p className="text-sm font-medium text-gray-700">Add fixed cost</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              placeholder="Display name"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              className={inputCls}
            />
            <input
              placeholder="Merchant keyword (e.g. PRESTO)"
              value={newPattern}
              onChange={e => setNewPattern(e.target.value)}
              className={inputCls}
            />
            <input
              type="number"
              placeholder="Monthly $"
              value={newAmount}
              onChange={e => setNewAmount(e.target.value)}
              className={inputCls}
            />
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleAdd}
              disabled={adding || !newName.trim() || !newPattern.trim() || !newAmount}
              className="px-4 py-1.5 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700 transition-colors cursor-pointer disabled:opacity-40"
            >
              Add
            </button>
            <button
              onClick={() => { setShowAdd(false); setNewName(''); setNewPattern(''); setNewAmount('') }}
              className="px-4 py-1.5 text-gray-500 hover:text-gray-700 text-sm cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setShowAdd(true)}
          className="text-sm text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
        >
          + Add fixed cost
        </button>
      )}
    </div>
  )
}
