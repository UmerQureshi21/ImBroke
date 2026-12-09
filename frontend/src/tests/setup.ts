import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Node >= 25 exposes an experimental global `localStorage` that shadows
// jsdom's and is non-functional without --localstorage-file. Install a
// spec-shaped in-memory Storage so tests behave the same on every Node.
class MemoryStorage implements Storage {
  private map = new Map<string, string>()
  get length() { return this.map.size }
  clear() { this.map.clear() }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null }
  key(i: number) { return [...this.map.keys()][i] ?? null }
  removeItem(k: string) { this.map.delete(k) }
  setItem(k: string, v: string) { this.map.set(k, String(v)) }
}

for (const name of ['localStorage', 'sessionStorage'] as const) {
  const current = (globalThis as Record<string, unknown>)[name] as Storage | undefined
  if (!current || typeof current.setItem !== 'function') {
    const store = new MemoryStorage()
    Object.defineProperty(globalThis, name, { value: store, configurable: true, writable: true })
    if (typeof window !== 'undefined') Object.defineProperty(window, name, { value: store, configurable: true, writable: true })
  }
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})
