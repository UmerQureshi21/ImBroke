import { useState, useEffect } from 'react'
import type { Account, AccountKind } from '../types'
import { apiFetch, errorMessage } from '../api'

interface Props {
  accounts: Account[]
  onRefresh: () => void
}

interface Draft {
  name: string
  kind: AccountKind
}

const KIND_LABEL: Record<AccountKind, string> = { credit: 'Credit', debit: 'Debit' }

export default function CardSettings({ accounts, onRefresh }: Props) {
  const [open, setOpen] = useState(false)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<AccountKind>('credit')
  const [savedId, setSavedId] = useState<number | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const d: Record<number, Draft> = {}
    for (const a of accounts) d[a.id] = { name: a.name, kind: a.kind }
    setDrafts(d)
  }, [accounts])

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

  const isChanged = (a: Account) => {
    const d = drafts[a.id]
    return d !== undefined && (d.name.trim() !== a.name || d.kind !== a.kind)
  }

  const save = async (a: Account) => {
    const d = drafts[a.id]
    const ok = await send(`/accounts/${a.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: d.name.trim(), kind: d.kind }),
    })
    if (!ok) return
    setSavedId(a.id)
    setTimeout(() => setSavedId(null), 1500)
    onRefresh()
  }

  const remove = async (a: Account) => {
    if (!window.confirm(`Delete "${a.name}"? Its transactions are kept, without a card.`)) return
    if (await send(`/accounts/${a.id}`, { method: 'DELETE' })) onRefresh()
  }

  const add = async () => {
    if (!newName.trim()) return
    const ok = await send('/accounts', {
      method: 'POST',
      body: JSON.stringify({ name: newName.trim(), kind: newKind }),
    })
    if (!ok) return
    setNewName('')
    onRefresh()
  }

  const inputClass = 'border border-[var(--brand-300)] rounded-lg px-3 py-1.5 text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:border-[var(--brand-500)] focus:ring-1 focus:ring-[var(--brand-400)] transition-colors bg-[var(--page-bg)]'
  const buttonClass = 'bg-[var(--brand-600)] text-white text-sm font-light px-4 py-1.5 rounded-lg hover:bg-[var(--brand-700)] disabled:opacity-40 disabled:cursor-default transition-colors cursor-pointer whitespace-nowrap'

  return (
    <section className="bg-[var(--page-bg)] border border-[var(--brand-300)] rounded-xl mb-4 shadow-sm">
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-5 py-4 cursor-pointer"
      >
        <span className="text-sm font-normal text-gray-800">Cards</span>
        <span className={`text-gray-400 text-lg transition-transform duration-200 ${open ? 'rotate-90 text-[var(--brand-600)]' : ''}`}>›</span>
      </button>

      <div
        className="grid transition-[grid-template-rows] duration-300 ease-in-out"
        style={{ gridTemplateRows: open ? '1fr' : '0fr' }}
      >
        <div className="overflow-hidden">
          <div className="px-5 pb-5 border-t border-[var(--brand-50)]">
            {error && <p role="alert" className="mt-3 text-xs text-red-600 font-light">{error}</p>}
            {accounts.length === 0 && (
              <p className="mt-4 text-xs text-gray-400">No cards yet. Add one below, e.g. "AMEX Cobalt".</p>
            )}
            <div className="mt-4 space-y-2">
              {accounts.map(a => {
                const d = drafts[a.id] ?? { name: a.name, kind: a.kind }
                return (
                  <div key={a.id} className="flex items-center gap-2">
                    <input
                      aria-label="Card name"
                      value={d.name}
                      onChange={e => setDrafts(p => ({ ...p, [a.id]: { ...d, name: e.target.value } }))}
                      onKeyDown={e => e.key === 'Enter' && isChanged(a) && save(a)}
                      className={`${inputClass} flex-1 min-w-0`}
                    />
                    <select
                      aria-label="Card type"
                      value={d.kind}
                      onChange={e => setDrafts(p => ({ ...p, [a.id]: { ...d, kind: e.target.value as AccountKind } }))}
                      className={`${inputClass} w-24 sm:w-28 shrink-0`}
                    >
                      <option value="credit">{KIND_LABEL.credit}</option>
                      <option value="debit">{KIND_LABEL.debit}</option>
                    </select>
                    {savedId === a.id && <span className="text-xs text-[var(--brand-600)] whitespace-nowrap">Saved ✓</span>}
                    {isChanged(a) && (
                      <button onClick={() => save(a)} className={buttonClass}>Save</button>
                    )}
                    <button
                      onClick={() => remove(a)}
                      className="text-gray-300 hover:text-red-400 transition-colors text-lg leading-none cursor-pointer px-2 py-2"
                      title="Delete card"
                    >
                      ×
                    </button>
                  </div>
                )
              })}
            </div>

            <div className="mt-4 pt-4 border-t border-[var(--brand-50)] grid grid-cols-[1fr_96px_auto] sm:grid-cols-[1fr_110px_auto] gap-2">
              <input
                type="text"
                placeholder="New card name"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && add()}
                className={`${inputClass} min-w-0`}
              />
              <select
                aria-label="New card type"
                value={newKind}
                onChange={e => setNewKind(e.target.value as AccountKind)}
                className={inputClass}
              >
                <option value="credit">{KIND_LABEL.credit}</option>
                <option value="debit">{KIND_LABEL.debit}</option>
              </select>
              <button onClick={add} disabled={!newName.trim()} className={buttonClass}>Add card</button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
