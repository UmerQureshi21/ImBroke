import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { sanitizeColors, useCategoryColors } from '../hooks/useCategoryColors'

describe('category colour storage', () => {
  it('drops anything that is not a #rrggbb colour', () => {
    expect(sanitizeColors({
      ok: '#16a34a',
      css: 'red; background:url(https://evil.example/x)',
      js: 'javascript:alert(1)',
      short: '#fff',
      num: 5,
    })).toEqual({ ok: '#16a34a' })
    expect(sanitizeColors('nope')).toEqual({})
    expect(sanitizeColors(['#000000'])).toEqual({})
  })

  it('ignores tampered localStorage and corrupt JSON', () => {
    localStorage.setItem('mm_category_colors', '{"A":"#123456","B":"url(evil)"}')
    expect(renderHook(() => useCategoryColors()).result.current.overrides).toEqual({ A: '#123456' })
    localStorage.setItem('mm_category_colors', '{not json')
    expect(renderHook(() => useCategoryColors()).result.current.overrides).toEqual({})
  })

  it('rejects invalid colours on set', () => {
    const { result } = renderHook(() => useCategoryColors())
    act(() => result.current.setColor('A', 'expression(alert(1))'))
    act(() => result.current.setColor('B', '#abcdef'))
    expect(result.current.overrides).toEqual({ B: '#abcdef' })
  })
})
