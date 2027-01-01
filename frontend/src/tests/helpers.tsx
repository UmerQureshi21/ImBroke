import { vi } from 'vitest'

export type Route = (init: RequestInit & { url: string }) => { status?: number; body?: unknown } | undefined

export interface Call {
  path: string
  method: string
  body: unknown
  headers: Record<string, string>
}

/** Stub global fetch with a tiny router keyed by "METHOD /path". Returns the recorded calls. */
export function mockApi(routes: Record<string, Route | { status?: number; body?: unknown }>) {
  const calls: Call[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input.toString()
    const path = new URL(url, 'http://x').pathname.replace(/^\/api/, '')
    const method = (init.method ?? 'GET').toUpperCase()
    const headers = (init.headers ?? {}) as Record<string, string>
    let body: unknown = init.body
    if (typeof init.body === 'string') {
      try { body = JSON.parse(init.body) } catch { /* keep raw */ }
    }
    calls.push({ path, method, body, headers })
    const route = routes[`${method} ${path}`] ?? routes[`${method} *`]
    const out = typeof route === 'function' ? route({ ...init, url }) : route
    const status = out?.status ?? (route ? 200 : 404)
    const payload = out?.body ?? (route ? {} : { detail: 'Not Found' })
    return new Response(status === 204 ? null : JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

export const XSS = '<img src=x onerror="window.__pwned=1">'
export const SCRIPT = '<script>window.__pwned=1</script>'
