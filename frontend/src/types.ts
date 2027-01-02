export interface Transaction {
  id: number
  date: string
  merchant: string
  amount: number
  category: string
  account_id: number | null
}

export type AccountKind = 'credit' | 'debit'

export interface Account {
  id: number
  name: string
  kind: AccountKind
}

export interface CategorySummary {
  total: number
  count: number
  transactions: Transaction[]
}
