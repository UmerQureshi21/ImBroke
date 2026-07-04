const PALETTE = [
  '#16a34a', // green (brand)
  '#3b82f6', // blue
  '#f59e0b', // amber
  '#ec4899', // pink
  '#8b5cf6', // violet
  '#06b6d4', // cyan
  '#f97316', // orange
  '#14b8a6', // teal
  '#ef4444', // red
  '#a855f7', // purple
  '#64748b', // slate
  '#78716c', // stone
]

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

  // Full-circle donut (single category) — two semicircles per ring, properly closed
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
  const oEnd = polarToCartesian(cx, cy, rOuter, endDeg - acrOuter)
  const iStart = polarToCartesian(cx, cy, rInner, startDeg + acrInner)
  const iEnd = polarToCartesian(cx, cy, rInner, endDeg - acrInner)

  const orStart = polarToCartesian(cx, cy, rOuter - acr, startDeg)
  const orEnd = polarToCartesian(cx, cy, rOuter - acr, endDeg)
  const irStart = polarToCartesian(cx, cy, rInner + acr, startDeg)
  const irEnd = polarToCartesian(cx, cy, rInner + acr, endDeg)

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

interface Props {
  byCategory: Record<string, { total: number }>
  totalSpend: number
  categoryColors: Record<string, string>
}

export default function SpendingPieChart({ byCategory, totalSpend, categoryColors }: Props) {
  if (totalSpend === 0) return null

  const SIZE = 220
  const CX = SIZE / 2
  const CY = SIZE / 2
  const R_OUTER = 90
  const R_INNER = 52
  const CORNER_R = 5
  const GAP_DEG = 3

  const sorted = Object.entries(byCategory)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([cat, { total }], i) => ({
      cat,
      total,
      color: categoryColors[cat] ?? PALETTE[i % PALETTE.length],
      pct: (total / totalSpend) * 100,
    }))

  const sliceCount = sorted.length
  const totalGap = sliceCount > 1 ? GAP_DEG * sliceCount : 0
  const available = 360 - totalGap

  let angle = 0
  const slices = sorted.map(s => {
    const sweep = (s.total / totalSpend) * (sliceCount > 1 ? available : 360)
    const start = angle + (sliceCount > 1 ? GAP_DEG / 2 : 0)
    const end = start + sweep
    const path = sweep > 0.5
      ? donutSlice(CX, CY, R_OUTER, R_INNER, start, end, CORNER_R)
      : ''
    angle = end + (sliceCount > 1 ? GAP_DEG / 2 : 0)
    return { ...s, path }
  })

  const fmt = (n: number) =>
    n >= 1000 ? `$${(n / 1000).toFixed(1)}k` : `$${n.toFixed(0)}`

  return (
    <section className="mt-10">
      <h2 className="text-[1.1rem] font-normal text-gray-700 mb-4">Spending Breakdown</h2>
      <div className="bg-surface border border-gray-200 rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row items-center gap-6">

        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="flex-shrink-0">
          {slices.map(s =>
            s.path ? (
              <path
                key={s.cat}
                d={s.path}
                fill={s.color}
                fillRule="evenodd"
                className="transition-opacity hover:opacity-75 cursor-default"
              />
            ) : null
          )}
          <text x={CX} y={CY - 7} textAnchor="middle" fill="var(--gray-500)" fontSize={10} fontFamily="'Stack Sans Headline', sans-serif">Total</text>
          <text x={CX} y={CY + 11} textAnchor="middle" fill="var(--gray-900)" fontSize={15} fontFamily="'Stack Sans Headline', sans-serif" fontWeight={500}>{fmt(totalSpend)}</text>
        </svg>

        <div className="flex-1 w-full flex flex-col gap-2.5">
          {slices.map(s => (
            <div key={s.cat} className="flex items-center gap-2.5">
              <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: s.color }} />
              <span className="text-sm text-gray-600 flex-1 truncate capitalize">{s.cat}</span>
              <span className="text-sm text-gray-900">{fmt(s.total)}</span>
              <span className="text-xs text-gray-400 w-9 text-right">{s.pct.toFixed(0)}%</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
