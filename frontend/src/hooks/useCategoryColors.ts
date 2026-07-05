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

function loadColors(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

export function useCategoryColors() {
  const [overrides, setOverrides] = useState<Record<string, string>>(loadColors)

  const setColor = useCallback((cat: string, color: string) => {
    setOverrides(prev => {
      const next = { ...prev, [cat]: color }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  return { overrides, setColor }
}
