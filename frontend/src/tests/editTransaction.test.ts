import { describe, it, expect } from 'vitest'

// ── Inline the pure edit-draft helpers from CategoryCard ────────────────────

interface EditDraft {
  date: string
  merchant: string
  amount: number
  category: string
}

function openEdit(t: { id: number; date: string; merchant: string; amount: number; category: string }): EditDraft {
  return { date: t.date, merchant: t.merchant, amount: t.amount, category: t.category }
}

function buildPatchBody(draft: EditDraft, original: EditDraft): Partial<EditDraft> {
  const patch: Partial<EditDraft> = {}
  if (draft.date !== original.date) patch.date = draft.date
  if (draft.merchant !== original.merchant) patch.merchant = draft.merchant
  if (draft.amount !== original.amount) patch.amount = draft.amount
  if (draft.category !== original.category) patch.category = draft.category
  return patch
}

// ── allowlist guard (mirrors _ALLOWED_TX_FIELDS on the backend) ─────────────

const ALLOWED_FIELDS = new Set(['category', 'merchant', 'amount', 'date'])

function isSafePatch(patch: object): boolean {
  return Object.keys(patch).every(k => ALLOWED_FIELDS.has(k))
}


// ── openEdit: pre-fills draft from transaction ───────────────────────────────

describe('openEdit — draft initialisation', () => {
  const txn = { id: 1, date: '2026-05-10', merchant: 'Tim Hortons', amount: 3.75, category: 'Tim Hortons' }

  it('copies date correctly', () => {
    expect(openEdit(txn).date).toBe('2026-05-10')
  })

  it('copies merchant correctly', () => {
    expect(openEdit(txn).merchant).toBe('Tim Hortons')
  })

  it('copies amount correctly', () => {
    expect(openEdit(txn).amount).toBe(3.75)
  })

  it('copies category correctly', () => {
    expect(openEdit(txn).category).toBe('Tim Hortons')
  })

  it('draft is a fresh object (not same reference as transaction)', () => {
    const draft = openEdit(txn)
    expect(draft).not.toBe(txn)
  })
})


// ── buildPatchBody: only sends changed fields ────────────────────────────────

describe('buildPatchBody — partial update construction', () => {
  const original = openEdit({ id: 1, date: '2026-05-10', merchant: 'Tim Hortons', amount: 3.75, category: 'Tim Hortons' })

  it('returns empty object when nothing changed', () => {
    const patch = buildPatchBody({ ...original }, original)
    expect(patch).toEqual({})
  })

  it('only includes changed merchant', () => {
    const patch = buildPatchBody({ ...original, merchant: 'Starbucks' }, original)
    expect(patch).toEqual({ merchant: 'Starbucks' })
  })

  it('only includes changed amount', () => {
    const patch = buildPatchBody({ ...original, amount: 10.00 }, original)
    expect(patch).toEqual({ amount: 10.00 })
  })

  it('only includes changed date', () => {
    const patch = buildPatchBody({ ...original, date: '2026-06-01' }, original)
    expect(patch).toEqual({ date: '2026-06-01' })
  })

  it('only includes changed category', () => {
    const patch = buildPatchBody({ ...original, category: 'Dining Out' }, original)
    expect(patch).toEqual({ category: 'Dining Out' })
  })

  it('includes all four when all changed', () => {
    const newDraft: EditDraft = { date: '2026-06-20', merchant: 'McDonalds', amount: 8.50, category: 'Dining Out' }
    const patch = buildPatchBody(newDraft, original)
    expect(Object.keys(patch)).toHaveLength(4)
  })

  it('includes two changed fields, omits two unchanged', () => {
    const patch = buildPatchBody({ ...original, merchant: 'Osmow\'s', amount: 14.99 }, original)
    expect(patch).toEqual({ merchant: 'Osmow\'s', amount: 14.99 })
  })
})


// ── isSafePatch: allowlist guard ────────────────────────────────────────────

describe('isSafePatch — allowlist guard', () => {
  it('accepts a valid single-field patch', () => {
    expect(isSafePatch({ category: 'Shopping' })).toBe(true)
  })

  it('accepts all four allowed fields', () => {
    expect(isSafePatch({ category: 'x', merchant: 'y', amount: 1, date: '2026-01-01' })).toBe(true)
  })

  it('rejects a patch containing user_id', () => {
    expect(isSafePatch({ user_id: 99, category: 'Shopping' })).toBe(false)
  })

  it('rejects a patch containing id', () => {
    expect(isSafePatch({ id: 5 })).toBe(false)
  })

  it('rejects a patch containing created_at', () => {
    expect(isSafePatch({ created_at: '2026-01-01' })).toBe(false)
  })

  it('accepts an empty patch object', () => {
    expect(isSafePatch({})).toBe(true)
  })
})


// ── Amount parsing (mirrors the onChange handler) ────────────────────────────

describe('amount input parsing', () => {
  const parse = (raw: string) => parseFloat(raw) || 0

  it('parses a valid decimal string', () => {
    expect(parse('12.50')).toBe(12.50)
  })

  it('parses integer string', () => {
    expect(parse('5')).toBe(5)
  })

  it('falls back to 0 for empty string', () => {
    expect(parse('')).toBe(0)
  })

  it('falls back to 0 for non-numeric string', () => {
    expect(parse('abc')).toBe(0)
  })

  it('handles leading/trailing spaces via parseFloat', () => {
    expect(parse('  8.99  ')).toBe(8.99)
  })
})
