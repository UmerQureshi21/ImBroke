import { useState, useCallback } from 'react'

export const DEFAULT_PALETTE = [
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

const STORAGE_KEY = 'mm_category_colors'

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

/** Only accept #rrggbb values: localStorage is user-writable, and these end up in style/fill attributes. */
export function sanitizeColors(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && HEX_COLOR.test(v)) out[k] = v
  }
  return out
}

function loadColors(): Record<string, string> {
  try {
    return sanitizeColors(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'))
  } catch {
    return {}
  }
}

export function useCategoryColors() {
  const [overrides, setOverrides] = useState<Record<string, string>>(loadColors)

  const setColor = useCallback((cat: string, color: string) => {
    if (!HEX_COLOR.test(color)) return
    setOverrides(prev => {
      const next = { ...prev, [cat]: color }
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* storage unavailable */ }
      return next
    })
  }, [])

  return { overrides, setColor }
}
