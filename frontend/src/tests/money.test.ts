import { describe, it, expect } from 'vitest'
import { formatMoney } from '../money'

describe('formatMoney', () => {
  it('adds thousands separators and two decimals', () => {
    expect(formatMoney(5259.4)).toBe('$5,259.40')
  })

  it('formats small amounts', () => {
    expect(formatMoney(1.92)).toBe('$1.92')
  })

  it('puts the sign before the dollar sign', () => {
    expect(formatMoney(-0.1)).toBe('-$0.10')
  })
})
