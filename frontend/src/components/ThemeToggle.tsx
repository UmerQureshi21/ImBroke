import { useState, useEffect } from 'react'

export default function ThemeToggle() {
  const [isLight, setIsLight] = useState(
    () => { try { return localStorage.getItem('mm_theme') === 'light' } catch { return false } }
  )

  useEffect(() => {
    if (isLight) {
      document.documentElement.classList.add('light')
    } else {
      document.documentElement.classList.remove('light')
    }
    try { localStorage.setItem('mm_theme', isLight ? 'light' : 'dark') } catch { /* storage unavailable */ }
  }, [isLight])

  return (
    <button
      onClick={() => setIsLight(v => !v)}
      aria-label="Toggle theme"
      className="fixed top-5 right-5 z-50 flex items-center justify-center w-9 h-9 rounded-full border border-[var(--fg)]/20 hover:bg-[var(--fg)]/10 transition-colors duration-200 cursor-pointer"
    >
      {isLight ? (
        <svg className="w-4 h-4" fill="none" stroke="var(--fg)" strokeWidth="2" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="5" />
          <line x1="12" y1="1"     x2="12" y2="3"     strokeLinecap="round" />
          <line x1="12" y1="21"    x2="12" y2="23"    strokeLinecap="round" />
          <line x1="4.22" y1="4.22"  x2="5.64" y2="5.64"  strokeLinecap="round" />
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" strokeLinecap="round" />
          <line x1="1"  y1="12"    x2="3"  y2="12"    strokeLinecap="round" />
          <line x1="21" y1="12"    x2="23" y2="12"    strokeLinecap="round" />
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" strokeLinecap="round" />
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" strokeLinecap="round" />
        </svg>
      ) : (
        <svg className="w-4 h-4" fill="var(--fg)" viewBox="0 0 24 24">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      )}
    </button>
  )
}
