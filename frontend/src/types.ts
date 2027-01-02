export interface Transaction {
  id: number
  date: string
  merchant: string
  amount: number
  /** amount minus paybacks: what the purchase really cost you */
  net_amount: number
  category: string
  account_id: number | null
  paybacks: Payback[]
}

export interface Payback {
  id: number
  amount: number
  date: string
  from_name: string | null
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
