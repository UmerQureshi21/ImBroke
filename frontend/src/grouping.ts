import type { Account, CategorySummary, Transaction } from './types'

export type GroupBy = 'category' | 'card' | 'kind' | 'merchant'

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  category: 'Category',
  card: 'Card',
  kind: 'Credit / debit',
  merchant: 'Merchant',
}

export const NO_CARD = 'No card'

/**
 * Collapses store-level merchant names into one group per business, e.g.
 * "COFFEE CO #101" and "Coffee Co #202" -> "COFFEE CO",
 * "TRANSIT PASS/AB12CD" -> "TRANSIT PASS", "SQ *NOODLE BAR" -> "NOODLE BAR".
 */
export function merchantGroup(merchant: string): string {
  let m = merchant.toUpperCase().trim()
  m = m.replace(/^(SQ \*|TST-|GDP\*|\*)/, '')
  m = m.split(/[#/*]/)[0]
  const words = m.split(/\s+/).filter(Boolean)
  while (words.length > 1 && /\d/.test(words[words.length - 1])) words.pop()
  const name = words.join(' ').replace(/[\s\-_]+$/, '')
  return name || merchant.trim()
}

export function groupKey(t: Transaction, by: GroupBy, accounts: Account[]): string {
  if (by === 'category') return t.category
  if (by === 'merchant') return merchantGroup(t.merchant)
  const account = accounts.find(a => a.id === t.account_id)
  if (!account) return NO_CARD
  if (by === 'card') return account.name
  return account.kind === 'credit' ? 'Credit' : 'Debit'
}

export function groupTransactions(
  transactions: Transaction[],
  by: GroupBy,
  accounts: Account[],
): Record<string, CategorySummary> {
  const groups: Record<string, CategorySummary> = {}
  for (const t of transactions) {
    const key = groupKey(t, by, accounts)
    if (!groups[key]) groups[key] = { total: 0, count: 0, transactions: [] }
    groups[key].total += t.net_amount
    groups[key].count += 1
    groups[key].transactions.push(t)
  }
  return groups
}
