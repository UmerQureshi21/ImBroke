import { describe, it, expect } from 'vitest'
import { groupKey, groupTransactions, merchantGroup, NO_CARD } from '../grouping'
import type { Account, Transaction } from '../types'

const accounts: Account[] = [
  { id: 1, name: 'AMEX Cobalt', kind: 'credit' },
  { id: 2, name: 'TD Debit', kind: 'debit' },
]

function txn(over: Partial<Transaction>): Transaction {
  return { id: 1, date: '2026-12-01', merchant: 'Shop', amount: 10, net_amount: 10, category: 'Other', account_id: null, paybacks: [], ...over }
}

describe('merchantGroup', () => {
  it.each([
    ['COFFEE CO #101', 'COFFEE CO'],
    ['Coffee Co #202', 'COFFEE CO'],
    ['CHICKEN PLACE 12345', 'CHICKEN PLACE'],
    ['SANDWICH SHOP 111 111', 'SANDWICH SHOP'],
    ['TRANSIT PASS/AB12CD', 'TRANSIT PASS'],
    ['SQ *NOODLE BAR', 'NOODLE BAR'],
    ['RIDE APP/TRIP', 'RIDE APP'],
    ['DINER01', 'DINER01'],
  ])('groups %s as %s', (merchant, expected) => {
    expect(merchantGroup(merchant)).toBe(expected)
  })

  it('falls back to the raw name when nothing is left', () => {
    expect(merchantGroup('#123')).toBe('#123')
  })
})

describe('groupKey', () => {
  it('groups by card name', () => {
    expect(groupKey(txn({ account_id: 1 }), 'card', accounts)).toBe('AMEX Cobalt')
  })

  it('groups by credit or debit', () => {
    expect(groupKey(txn({ account_id: 1 }), 'kind', accounts)).toBe('Credit')
    expect(groupKey(txn({ account_id: 2 }), 'kind', accounts)).toBe('Debit')
  })

  it('puts transactions without a card under "No card"', () => {
    expect(groupKey(txn({}), 'card', accounts)).toBe(NO_CARD)
    expect(groupKey(txn({ account_id: 99 }), 'kind', accounts)).toBe(NO_CARD)
  })
})

describe('groupTransactions', () => {
  it('totals each group by what was really spent, after paybacks', () => {
    const groups = groupTransactions([txn({ amount: 100, net_amount: 25 }), txn({ id: 2, amount: 10, net_amount: 10 })], 'category', accounts)
    expect(groups.Other.total).toBe(35)
  })

  it('totals and counts each group', () => {
    const groups = groupTransactions(
      [txn({ id: 1, account_id: 1, net_amount: 5 }), txn({ id: 2, account_id: 1, net_amount: 2.5 }), txn({ id: 3, account_id: 2 })],
      'card',
      accounts,
    )
    expect(groups['AMEX Cobalt'].total).toBe(7.5)
    expect(groups['AMEX Cobalt'].count).toBe(2)
    expect(groups['TD Debit'].transactions.map(t => t.id)).toEqual([3])
  })
})
