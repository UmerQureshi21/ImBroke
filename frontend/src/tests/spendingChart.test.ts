import { describe, it, expect } from 'vitest'

// ── Inline the pure functions from SpendingPieChart (not exported) ──────────

function polarToCartesian(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }
}

function donutSlice(
  cx: number, cy: number,
  rOuter: number, rInner: number,
  startDeg: number, endDeg: number,
  cr: number,
): string {
  const sweep = endDeg - startDeg

  if (sweep >= 359.99) {
    return [
      `M ${cx} ${cy - rOuter}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${cx} ${cy + rOuter}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${cx} ${cy - rOuter} Z`,
      `M ${cx} ${cy - rInner}`,
      `A ${rInner} ${rInner} 0 1 0 ${cx} ${cy + rInner}`,
      `A ${rInner} ${rInner} 0 1 0 ${cx} ${cy - rInner} Z`,
    ].join(' ')
  }

  const crOuterDeg = (cr / rOuter) * (180 / Math.PI)
  const crInnerDeg = (cr / rInner) * (180 / Math.PI)
  const maxCrDeg = sweep / 2
  const acrOuter = Math.min(crOuterDeg, maxCrDeg)
  const acrInner = Math.min(crInnerDeg, maxCrDeg)
  const acr = Math.min(cr, (rOuter - rInner) / 2)

  const oStart = polarToCartesian(cx, cy, rOuter, startDeg + acrOuter)
  const oEnd   = polarToCartesian(cx, cy, rOuter, endDeg - acrOuter)
  const iStart = polarToCartesian(cx, cy, rInner, startDeg + acrInner)
  const iEnd   = polarToCartesian(cx, cy, rInner, endDeg - acrInner)
  const orStart = polarToCartesian(cx, cy, rOuter - acr, startDeg)
  const orEnd   = polarToCartesian(cx, cy, rOuter - acr, endDeg)
  const irStart = polarToCartesian(cx, cy, rInner + acr, startDeg)
  const irEnd   = polarToCartesian(cx, cy, rInner + acr, endDeg)

  const largeOuter = (sweep - 2 * acrOuter) > 180 ? 1 : 0
  const largeInner = (sweep - 2 * acrInner) > 180 ? 1 : 0

  return [
    `M ${orStart.x} ${orStart.y}`,
    `A ${acr} ${acr} 0 0 1 ${oStart.x} ${oStart.y}`,
    `A ${rOuter} ${rOuter} 0 ${largeOuter} 1 ${oEnd.x} ${oEnd.y}`,
    `A ${acr} ${acr} 0 0 1 ${orEnd.x} ${orEnd.y}`,
    `L ${irEnd.x} ${irEnd.y}`,
    `A ${acr} ${acr} 0 0 1 ${iEnd.x} ${iEnd.y}`,
    `A ${rInner} ${rInner} 0 ${largeInner} 0 ${iStart.x} ${iStart.y}`,
    `A ${acr} ${acr} 0 0 1 ${irStart.x} ${irStart.y}`,
    'Z',
  ].join(' ')
}


// ── polarToCartesian ────────────────────────────────────────────────────────

describe('polarToCartesian', () => {
  it('0° points straight up (north)', () => {
    const p = polarToCartesian(0, 0, 10, 0)
    expect(p.x).toBeCloseTo(0)
    expect(p.y).toBeCloseTo(-10)
  })

  it('90° points right (east)', () => {
    const p = polarToCartesian(0, 0, 10, 90)
    expect(p.x).toBeCloseTo(10)
    expect(p.y).toBeCloseTo(0)
  })

  it('180° points straight down (south)', () => {
    const p = polarToCartesian(0, 0, 10, 180)
    expect(p.x).toBeCloseTo(0)
    expect(p.y).toBeCloseTo(10)
  })

  it('270° points left (west)', () => {
    const p = polarToCartesian(0, 0, 10, 270)
    expect(p.x).toBeCloseTo(-10)
    expect(p.y).toBeCloseTo(0)
  })

  it('respects non-zero centre', () => {
    const p = polarToCartesian(110, 110, 90, 0)
    expect(p.x).toBeCloseTo(110)
    expect(p.y).toBeCloseTo(20)
  })
})


// ── donutSlice ──────────────────────────────────────────────────────────────

describe('donutSlice — full circle (single category)', () => {
  it('returns a path string for exactly 360°', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 360, 5)
    expect(typeof path).toBe('string')
    expect(path.length).toBeGreaterThan(0)
  })

  it('uses two-semicircle approach (contains 4 arc commands)', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 360, 5)
    const arcCount = (path.match(/\bA\b/g) ?? []).length
    expect(arcCount).toBe(4)
  })

  it('closes both rings with Z', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 360, 5)
    const zCount = (path.match(/\bZ\b/g) ?? []).length
    expect(zCount).toBe(2)
  })

  it('also triggers for sweep >= 359.99', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 359.99, 5)
    expect(path).toContain('Z')
    const arcCount = (path.match(/\bA\b/g) ?? []).length
    expect(arcCount).toBe(4)
  })
})

describe('donutSlice — partial slice', () => {
  it('returns a non-empty path for a 90° slice', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 90, 5)
    expect(path.length).toBeGreaterThan(0)
    expect(path).toContain('Z')
  })

  it('contains correct arc flag for large slice (>180°)', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 270, 5)
    // large-arc-flag should be 1 for outer arc (sweep 270 - 2*cornerDeg > 180)
    expect(path).toContain(' 1 1 ')
  })

  it('contains small-arc flag for small slice (<180°)', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 60, 5)
    // large-arc-flag should be 0 for outer arc
    expect(path).toContain(' 0 1 ')
  })

  it('produces finite numbers only (no NaN or Infinity)', () => {
    const path = donutSlice(110, 110, 90, 52, 0, 120, 5)
    const nums = path.match(/-?\d+\.?\d*/g) ?? []
    nums.forEach(n => {
      const v = parseFloat(n)
      expect(isFinite(v)).toBe(true)
    })
  })
})


// ── Spillover calculation ───────────────────────────────────────────────────

describe('spillover calculation', () => {
  // Extracted from App.tsx for isolated testing
  function calcSpillovers(
    selectedMonth: string,
    availableMonths: string[],
    transactions: { date: string; category: string; amount: number }[],
    budgets: Record<string, number>,
  ): Record<string, number> {
    const spillovers: Record<string, number> = {}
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
    return spillovers
  }

  it('no spillover when under budget every month', () => {
    const result = calcSpillovers('2026-03', ['2026-01', '2026-02', '2026-03'], [
      { date: '2026-01-10', category: 'Dining Out', amount: 50 },
      { date: '2026-02-10', category: 'Dining Out', amount: 50 },
    ], { 'Dining Out': 100 })
    expect(result['Dining Out']).toBe(0)
  })

  it('carries over one month of overspend', () => {
    const result = calcSpillovers('2026-02', ['2026-01', '2026-02'], [
      { date: '2026-01-10', category: 'Dining Out', amount: 150 },
    ], { 'Dining Out': 100 })
    expect(result['Dining Out']).toBe(50)
  })

  it('compounds carry across two months', () => {
    const result = calcSpillovers('2026-03', ['2026-01', '2026-02', '2026-03'], [
      { date: '2026-01-10', category: 'Shopping', amount: 200 }, // over by 100
      { date: '2026-02-10', category: 'Shopping', amount: 150 }, // 150+100=250, over by 150
    ], { 'Shopping': 100 })
    expect(result['Shopping']).toBe(150)
  })

  it('does not go negative when under budget after prior overspend', () => {
    const result = calcSpillovers('2026-03', ['2026-01', '2026-02', '2026-03'], [
      { date: '2026-01-10', category: 'Transport', amount: 200 }, // over by 100
      { date: '2026-02-10', category: 'Transport', amount: 0 },   // 0+100=100, exactly at budget
    ], { 'Transport': 100 })
    expect(result['Transport']).toBe(0)
  })

  it('ignores transactions from selected month itself', () => {
    const result = calcSpillovers('2026-02', ['2026-01', '2026-02'], [
      { date: '2026-01-10', category: 'Dining Out', amount: 50 },
      { date: '2026-02-10', category: 'Dining Out', amount: 999 }, // this month — should not count
    ], { 'Dining Out': 100 })
    expect(result['Dining Out']).toBe(0) // only Jan matters, Jan was under budget
  })

  it('returns 0 carry for the first month', () => {
    const result = calcSpillovers('2026-01', ['2026-01'], [
      { date: '2026-01-10', category: 'Dining Out', amount: 999 },
    ], { 'Dining Out': 100 })
    expect(result['Dining Out']).toBe(0) // no prior months
  })
})


// ── Month filtering ─────────────────────────────────────────────────────────

describe('month filtering', () => {
  const txns = [
    { id: 1, date: '2026-05-10', merchant: 'A', amount: 10, category: 'Dining Out' },
    { id: 2, date: '2026-05-20', merchant: 'B', amount: 20, category: 'Shopping' },
    { id: 3, date: '2026-06-01', merchant: 'C', amount: 30, category: 'Dining Out' },
  ]

  it('filters correctly by selected month', () => {
    const filtered = txns.filter(t => t.date.startsWith('2026-05'))
    expect(filtered).toHaveLength(2)
    expect(filtered.every(t => t.date.startsWith('2026-05'))).toBe(true)
  })

  it('returns empty for a month with no transactions', () => {
    const filtered = txns.filter(t => t.date.startsWith('2026-04'))
    expect(filtered).toHaveLength(0)
  })

  it('derives available months correctly', () => {
    const months = [...new Set(txns.map(t => t.date.slice(0, 7)))].sort()
    expect(months).toEqual(['2026-05', '2026-06'])
  })

  it('selects last available month by default', () => {
    const months = [...new Set(txns.map(t => t.date.slice(0, 7)))].sort()
    const defaultMonth = months[months.length - 1]
    expect(defaultMonth).toBe('2026-06')
  })
})
