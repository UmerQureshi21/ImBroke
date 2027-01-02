import { useState, useEffect } from 'react'
import { apiFetch, errorMessage } from '../api'

interface Props {
  categories: string[]
  budgets: Record<string, number>
  categoryColors: Record<string, string>
  onColorChange: (cat: string, color: string) => void
  onRefresh: () => void
}

export default function CategorySettings({ categories, budgets, categoryColors, onColorChange, onRefresh }: Props) {
  const [open, setOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [localBudgets, setLocalBudgets] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState('')

  const send = async (path: string, init: RequestInit) => {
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

  useEffect(() => {
    const lb: Record<string, string> = {}
    for (const cat of categories) {
      lb[cat] = budgets[cat] !== undefined ? String(budgets[cat]) : ''
    }
    setLocalBudgets(lb)
  }, [categories, budgets])

  const saveBudget = async (category: string) => {
    const raw = localBudgets[category] ?? ''
    let ok: boolean
    if (raw === '') {
      ok = await send(`/budgets/${encodeURIComponent(category)}`, { method: 'DELETE' })
    } else {
      const amount = parseFloat(raw)
      if (!Number.isFinite(amount) || amount <= 0) {
        setError('Budget must be a positive number.')
        return
      }
      ok = await send('/budgets', {
        method: 'POST',
        body: JSON.stringify({ category, monthly_limit: amount }),
      })
    }
    if (!ok) return
    setSaved(category)
    setTimeout(() => setSaved(null), 1500)
    onRefresh()
  }

  const budgetChanged = (category: string) =>
    (localBudgets[category] ?? '') !== (budgets[category] !== undefined ? String(budgets[category]) : '')

  const deleteCategory = async (name: string) => {
    if (!window.confirm(`Delete "${name}"? Its budget is removed; its transactions keep the category name.`)) return
    await send(`/categories/${encodeURIComponent(name)}`, { method: 'DELETE' })
    onRefresh()
  }

  const addCategory = async () => {
    if (!newName.trim()) return
    const ok = await send('/categories', {
      method: 'POST',
      body: JSON.stringify({ name: newName.trim() }),
    })
    if (!ok) return
    setNewName('')
    onRefresh()
  }

  const inputClass = 'border border-[var(--brand-300)] rounded-lg px-3 py-1.5 text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:border-[var(--brand-500)] focus:ring-1 focus:ring-[var(--brand-400)] transition-colors bg-[var(--page-bg)]'

  return (
    <section className="bg-[var(--page-bg)] border border-[var(--brand-300)] rounded-xl mb-4 shadow-sm">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-5 py-4 cursor-pointer"
      >
        <span className="text-sm font-normal text-gray-800">Categories &amp; Budgets</span>
        <span className={`text-gray-400 text-lg transition-transform duration-200 ${open ? 'rotate-90 text-[var(--brand-600)]' : ''}`}>›</span>
      </button>

      <div
        className="grid transition-[grid-template-rows] duration-300 ease-in-out"
        style={{ gridTemplateRows: open ? '1fr' : '0fr' }}
      >
        <div className="overflow-hidden">
          <div className="px-5 pb-5 border-t border-[var(--brand-50)]">
            {error && <p role="alert" className="mt-3 text-xs text-red-600 font-light">{error}</p>}
            <div className="mt-4 space-y-1">
              {categories.map(cat => (
                <div key={cat} className="grid grid-cols-[auto_1fr_96px_auto_auto] sm:grid-cols-[auto_1fr_140px_auto_auto] gap-2 sm:gap-3 items-center py-1">

                  {/* Colour picker */}
                  <label className="relative w-5 h-5 flex-shrink-0 cursor-pointer" title="Pick colour">
                    <div
                      className="w-5 h-5 rounded-full ring-1 ring-black/10 hover:scale-110 transition-transform"
                      style={{ backgroundColor: categoryColors[cat] ?? '#16a34a' }}
                    />
                    <input
                      type="color"
                      value={categoryColors[cat] ?? '#16a34a'}
                      onChange={e => onColorChange(cat, e.target.value)}
                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                    />
                  </label>

                  <span className="text-sm text-gray-700 font-light truncate">{cat}</span>

                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="None"
                      value={localBudgets[cat] ?? ''}
                      aria-label={`${cat} monthly budget`}
                      onChange={e => setLocalBudgets(p => ({ ...p, [cat]: e.target.value }))}
                      onKeyDown={e => e.key === 'Enter' && budgetChanged(cat) && saveBudget(cat)}
                      className={`${inputClass} w-full pl-6 ${saved === cat ? 'border-[var(--brand-400)] bg-[var(--brand-50)]' : ''}`}
                    />
                  </div>

                  {saved === cat ? (
                    <span className="text-xs text-[var(--brand-600)] px-2 whitespace-nowrap">Saved ✓</span>
                  ) : budgetChanged(cat) ? (
                    <button
                      onClick={() => saveBudget(cat)}
                      className="text-sm font-light px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap bg-[var(--brand-600)] text-white hover:bg-[var(--brand-700)] cursor-pointer"
                    >
                      Save
                    </button>
                  ) : (
                    <span aria-hidden="true" className="invisible text-sm font-light px-3 py-1.5">Save</span>
                  )}

                  <button
                    onClick={() => deleteCategory(cat)}
                    className="text-gray-300 hover:text-red-400 transition-colors text-lg leading-none cursor-pointer px-2 py-2"
                    title="Remove category"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-4 pt-4 border-t border-[var(--brand-50)] flex gap-2">
              <input
                type="text"
                placeholder="New category name"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addCategory()}
                className={`${inputClass} flex-1`}
              />
              <button
                onClick={addCategory}
                className="bg-[var(--brand-600)] text-white text-sm font-light px-4 py-1.5 rounded-lg hover:bg-[var(--brand-700)] transition-colors cursor-pointer whitespace-nowrap"
              >
                Add
              </button>
            </div>
            <p className="mt-2 text-xs text-gray-400">
              Click a colour circle to change it. Change a budget, then press Save (or Enter). Saving an empty budget removes it.
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
