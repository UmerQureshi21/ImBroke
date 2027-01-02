import { useState, useEffect } from 'react'
import type { Transaction, Account } from './types'
import { groupTransactions, GROUP_BY_LABELS, type GroupBy } from './grouping'
import { fetchJson, LOAD_ERROR_MESSAGE } from './api'
import { useAuth } from './context/AuthContext'
import SummaryCards from './components/SummaryCards'
import CategoryCard from './components/CategoryCard'
import CategorySettings from './components/CategorySettings'
import CardSettings from './components/CardSettings'
import Calendar from './components/Calendar'
import ManualEntry from './components/ManualEntry'
import MonthNav from './components/MonthNav'
import SpendingPieChart from './components/SpendingPieChart'
import FixedCostsSection from './components/FixedCostsSection'
import { useCategoryColors, DEFAULT_PALETTE } from './hooks/useCategoryColors'

export default function App() {
  const { logout, userName } = useAuth()
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [budgets, setBudgets] = useState<Record<string, number>>({})
  const [categories, setCategories] = useState<string[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null)
  const [groupBy, setGroupBy] = useState<GroupBy>('category')
  const [selectedMonth, setSelectedMonth] = useState('')
  const [activeTab, setActiveTab] = useState<'overview' | 'daily' | 'fixed'>('overview')
  const { overrides, setColor } = useCategoryColors()

  const categoryColorMap: Record<string, string> = {}
  ;[...categories].sort().forEach((cat, i) => {
    categoryColorMap[cat] = overrides[cat] ?? DEFAULT_PALETTE[i % DEFAULT_PALETTE.length]
  })

  // A failed request (5xx, network, bad shape) shows an error banner with a
  // retry, instead of rendering as an account with no data.
  const load = async <T,>(path: string, isValid: (v: unknown) => boolean, set: (v: T) => void) => {
    try {
      set(await fetchJson<T>(path, isValid))
    } catch (err) {
      console.error(err)
      setLoadError(LOAD_ERROR_MESSAGE)
    }
  }

  const fetchTransactions = () => load<Transaction[]>('/transactions', Array.isArray, setTransactions)

  const fetchBudgets = () =>
    load<Record<string, number>>('/budgets', v => typeof v === 'object' && v !== null && !Array.isArray(v), setBudgets)

  const fetchCategories = () => load<string[]>('/categories', Array.isArray, setCategories)

  const fetchAccounts = () => load<Account[]>('/accounts', Array.isArray, setAccounts)

  const refreshSettings = () => { fetchCategories(); fetchBudgets() }

  const loadAll = () => {
    setLoadError(null)
    fetchTransactions()
    fetchBudgets()
    fetchCategories()
    fetchAccounts()
  }

  useEffect(() => {
    loadAll()
  }, [])

  const availableMonths = [...new Set(transactions.map(t => t.date.slice(0, 7)))].sort()

  useEffect(() => {
    if (availableMonths.length > 0 && !selectedMonth) {
      setSelectedMonth(availableMonths[availableMonths.length - 1])
    }
  }, [availableMonths.length])

  const filtered = selectedMonth
    ? transactions.filter(t => t.date.startsWith(selectedMonth))
    : transactions

  const byDate = filtered.reduce<Record<string, Transaction[]>>((acc, t) => {
    if (!acc[t.date]) acc[t.date] = []
    acc[t.date].push(t)
    return acc
  }, {})

  const groups = groupTransactions(filtered, groupBy, accounts)
  const byCategoryView = groupBy === 'category'

  const totalSpend = filtered.reduce((sum, t) => sum + t.amount, 0)

  const spillovers: Record<string, number> = {}
  if (selectedMonth) {
    const priorMonths = availableMonths.filter(m => m < selectedMonth)
    for (const category of Object.keys(budgets)) {
      let carry = 0
      for (const month of priorMonths) {
        const spent = transactions
          .filter(t => t.date.startsWith(month) && t.category === category)
          .reduce((sum, t) => sum + t.amount, 0)
        carry = Math.max(0, spent + carry - budgets[category])
      }
      spillovers[category] = carry
    }
  }

  const [calYear, calMonth] = selectedMonth
    ? selectedMonth.split('-').map(Number)
    : [new Date().getFullYear(), new Date().getMonth() + 1]

  return (
    <div className="relative overflow-hidden">
      {/* Decorative green gradient orb — top right */}
      <div
        className="pointer-events-none absolute -top-32 -right-32 w-[420px] h-[420px] rounded-full"
        style={{
          background: 'radial-gradient(circle, rgba(34,197,94,0.18) 0%, rgba(22,163,74,0.08) 50%, transparent 70%)',
        }}
      />
    <div className="relative max-w-[1024px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
      <header className="mb-8 sm:mb-10">
        <div className="flex items-center gap-3">
          <img src="/money-max.png" alt="Money Max" className="w-12 h-12 object-contain" />
          <div>
            <h1 className="text-2xl font-medium text-gray-900 leading-tight">Money Max</h1>
            <p className="text-xs text-gray-400">Spend smarter. Save more.</p>
          </div>
        </div>
        {userName && (
          <p className="mt-3 text-sm text-gray-500">Welcome back, <span className="font-normal text-gray-700">{userName}</span></p>
        )}
      </header>

      {loadError && (
        <div role="alert" className="mb-6 flex items-center gap-3 text-xs text-red-600 font-light">
          <span>{loadError}</span>
          <button type="button" onClick={loadAll} className="shrink-0 underline cursor-pointer -my-3 px-2 py-3">
            Try again
          </button>
        </div>
      )}

      <CategorySettings categories={categories} budgets={budgets} categoryColors={categoryColorMap} onColorChange={setColor} onRefresh={refreshSettings} />
      <CardSettings accounts={accounts} onRefresh={() => { fetchAccounts(); fetchTransactions() }} />
      <ManualEntry categories={categories} accounts={accounts} onSave={fetchTransactions} />

      {transactions.length > 0 && (
        <>
          <MonthNav
            availableMonths={availableMonths}
            selectedMonth={selectedMonth}
            onChange={(m) => { setSelectedMonth(m); setExpandedCategory(null) }}
          />

          <SummaryCards totalSpend={totalSpend} transactionCount={filtered.length} />

          {/* Tab nav */}
          <div className="flex border-b border-gray-200 mt-8">
            {([
              ['overview', 'Overview'],
              ['daily', 'Daily View'],
              ['fixed', 'Fixed Costs'],
            ] as const).map(([tab, label]) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-4 py-2.5 text-sm transition-colors border-b-2 -mb-px cursor-pointer ${
                  activeTab === tab
                    ? 'border-green-600 text-green-600 font-normal'
                    : 'border-transparent text-gray-400 hover:text-gray-600 font-light'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'overview' && (
            <>
              <section className="mt-8">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="text-[1.1rem] font-normal text-gray-700">By {GROUP_BY_LABELS[groupBy]}</h2>
                  <label className="flex items-center gap-2 text-xs text-gray-500">
                    Group by
                    <select
                      value={groupBy}
                      onChange={e => { setGroupBy(e.target.value as GroupBy); setExpandedCategory(null) }}
                      className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 bg-surface focus:outline-none focus:border-green-400 cursor-pointer"
                    >
                      {(Object.keys(GROUP_BY_LABELS) as GroupBy[]).map(g => (
                        <option key={g} value={g}>{GROUP_BY_LABELS[g]}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3 sm:gap-4 h-[500px] overflow-y-scroll">
                  {Object.entries(groups)
                    .sort((a, b) => b[1].total - a[1].total)
                    .map(([category, summary]) => (
                      <CategoryCard
                        key={category}
                        category={category}
                        summary={summary}
                        budget={byCategoryView ? budgets[category] : undefined}
                        spillover={byCategoryView ? spillovers[category] ?? 0 : 0}
                        expanded={expandedCategory === category}
                        categories={categories}
                        accounts={accounts}
                        onToggle={() => setExpandedCategory(expandedCategory === category ? null : category)}
                        onUpdate={fetchTransactions}
                      />
                    ))}
                </div>
              </section>

              <SpendingPieChart byCategory={groups} totalSpend={totalSpend} categoryColors={byCategoryView ? categoryColorMap : {}} />
            </>
          )}

          {activeTab === 'daily' && (
            <Calendar
              key={selectedMonth}
              byDate={byDate}
              defaultMonth={calMonth - 1}
              defaultYear={calYear}
            />
          )}

          {activeTab === 'fixed' && (
            <FixedCostsSection transactions={filtered} />
          )}
        </>
      )}

      <footer className="mt-12 pt-6 border-t border-gray-200 flex justify-center">
        <button
          onClick={logout}
          className="text-sm text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
        >
          Sign out
        </button>
      </footer>
    </div>
    </div>
  )
}
