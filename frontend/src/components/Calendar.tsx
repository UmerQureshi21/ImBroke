import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import type { Transaction } from '../types'
import { formatMoney } from '../money'

const DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
const POPOVER_W = 280
const MARGIN = 8

interface PopoverPos {
  top: number
  left: number      // clamped center X (used with -translate-x-1/2)
  arrowLeft: number // px offset from popover left edge to arrow center
  anchorTop: number // cell rect.top, stored so we can flip above if needed
  flipped: boolean
}

interface Props {
  byDate: Record<string, Transaction[]>
  defaultMonth?: number
  defaultYear?: number
}

export default function Calendar({ byDate, defaultMonth, defaultYear }: Props) {
  const calMonth = defaultMonth ?? new Date().getMonth()
  const calYear = defaultYear ?? new Date().getFullYear()
  const [threshold, setThreshold] = useState(100)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [popoverPos, setPopoverPos] = useState<PopoverPos | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSelectedDate(null)
        setPopoverPos(null)
      }
    }
    if (selectedDate) document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [selectedDate])

  // After the popover renders, flip it above the cell if it clips the bottom edge.
  // useLayoutEffect fires before paint, so there's no visible flash.
  useLayoutEffect(() => {
    if (!popoverRef.current || !popoverPos || popoverPos.flipped) return
    const { bottom, height } = popoverRef.current.getBoundingClientRect()
    if (bottom > window.innerHeight - MARGIN) {
      setPopoverPos(prev => prev ? {
        ...prev,
        top: prev.anchorTop - height - 8,
        flipped: true,
      } : null)
    }
  }, [selectedDate])

  const firstDayOfMonth = new Date(calYear, calMonth, 1).getDay()
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()

  const handleDayClick = (dateStr: string, e: React.MouseEvent<HTMLDivElement>) => {
    if (selectedDate === dateStr) {
      setSelectedDate(null)
      setPopoverPos(null)
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const anchorX = rect.left + rect.width / 2

    // Clamp so the 280px popover stays within the viewport horizontally.
    const clampedX = Math.max(
      POPOVER_W / 2 + MARGIN,
      Math.min(anchorX, window.innerWidth - POPOVER_W / 2 - MARGIN),
    )

    setPopoverPos({
      top: rect.bottom + 8,
      left: clampedX,
      arrowLeft: anchorX - clampedX + POPOVER_W / 2,
      anchorTop: rect.top,
      flipped: false,
    })
    setSelectedDate(dateStr)
  }

  return (
    <section className="mt-10">
      <h2 className="text-[1.1rem] font-light text-gray-700 mb-3">Daily View</h2>

      <div className="flex items-center gap-3.5 mb-3.5 text-sm text-gray-500">
        <span>Highlight days over <strong className="text-gray-900">${threshold}</strong></span>
        <input
          type="range"
          min={0}
          max={500}
          step={5}
          value={threshold}
          onChange={e => setThreshold(Number(e.target.value))}
          className="flex-1 max-w-[260px] accent-green-600 cursor-pointer"
        />
      </div>

      <div className="bg-surface border border-gray-200 rounded-xl p-3.5">
        <div className="grid grid-cols-7 gap-[2px] sm:gap-[3px]">
          {DAYS.map(d => (
            <div key={d} className="text-center text-[0.5rem] sm:text-[0.62rem] font-light text-gray-400 uppercase pb-1">{d}</div>
          ))}
          {Array.from({ length: firstDayOfMonth }).map((_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1
            const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
            const txns = byDate[dateStr]
            const hasTxns = !!txns
            const dayTotal = txns?.reduce((s, t) => s + t.net_amount, 0) ?? 0
            const isOver = hasTxns && dayTotal >= threshold
            const isSelected = selectedDate === dateStr

            return (
              <div
                key={day}
                onClick={(e) => hasTxns && handleDayClick(dateStr, e)}
                className={[
                  'aspect-square flex flex-col items-center justify-center rounded-md text-sm sm:text-xl md:text-2xl gap-0.5 transition-colors',
                  !hasTxns ? 'text-gray-400 cursor-default' : 'font-light cursor-pointer',
                  isSelected ? 'bg-green-600 text-white'
                    : isOver ? 'bg-red-100 text-red-800 hover:bg-red-200'
                    : hasTxns ? 'text-gray-900 hover:bg-green-50' : '',
                ].join(' ')}
              >
                {day}
                {hasTxns && (
                  <span className={`w-1.5 h-1.5 sm:w-[10px] sm:h-[10px] rounded-full ${isSelected ? 'bg-white' : isOver ? 'bg-red-400' : 'bg-green-500'}`} />
                )}
              </div>
            )
          })}
        </div>
      </div>

      {selectedDate && popoverPos && byDate[selectedDate] && (
        <div
          ref={popoverRef}
          className="fixed z-50 bg-surface border border-gray-200 rounded-xl shadow-xl p-4 w-[280px] -translate-x-1/2"
          style={{ top: popoverPos.top, left: popoverPos.left }}
        >
          {/* Arrow tip — shifts horizontally to always point at the clicked cell */}
          <div
            className={`absolute rotate-45 w-[10px] h-[10px] bg-surface border-gray-200 -translate-x-1/2 ${
              popoverPos.flipped
                ? '-bottom-[5px] border-b border-r'
                : '-top-[5px] border-l border-t'
            }`}
            style={{ left: popoverPos.arrowLeft }}
          />

          <h3 className="text-sm font-light text-gray-900 mb-2.5">
            {new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })}
          </h3>

          <ul className="space-y-1.5 max-h-52 overflow-y-auto">
            {byDate[selectedDate].map(t => (
              <li key={t.id} className="grid grid-cols-[auto_1fr_auto] gap-2 items-center">
                <span className="text-gray-400 text-[0.7rem] whitespace-nowrap">{t.category}</span>
                <span className="text-gray-700 text-[0.8rem] font-light truncate">{t.merchant}</span>
                <span className="text-gray-900 text-[0.8rem] font-light">{formatMoney(t.net_amount)}</span>
              </li>
            ))}
          </ul>

          <div className="mt-2.5 pt-2 border-t border-gray-100 text-[0.82rem] font-normal text-green-600 text-right">
            Total: {formatMoney(byDate[selectedDate].reduce((s, t) => s + t.net_amount, 0))}
          </div>
        </div>
      )}
    </section>
  )
}
