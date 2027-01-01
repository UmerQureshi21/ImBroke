import { describe, it, expect, beforeEach, vi } from 'vitest'
import { apiFetch, clearTokens, setTokens, getAccessToken, setOnAuthFailure, tryRefresh, errorMessage, fetchJson, LoadError, REFRESH_TIMEOUT_MS } from '../api'
import { mockApi } from './helpers'

beforeEach(() => {
  clearTokens()
  setOnAuthFailure(null)
})

describe('apiFetch', () => {
  it('sends bearer token, JSON content-type and credentials', async () => {
    const { fetchMock, calls } = mockApi({ 'POST /transactions': { body: {} } })
    setTokens('abc')
    await apiFetch('/transactions', { method: 'POST', body: '{}' })
    expect(calls[0].headers.Authorization).toBe('Bearer abc')
    expect(calls[0].headers['Content-Type']).toBe('application/json')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'include' })
  })

  it('does not send Authorization when logged out', async () => {
    const { calls } = mockApi({ 'GET /categories': { body: [] } })
    await apiFetch('/categories')
    expect(calls[0].headers.Authorization).toBeUndefined()
  })

  it('refreshes on 401 and retries once with the new token', async () => {
    let n = 0
    const { calls } = mockApi({
      'GET /transactions': () => (n++ === 0 ? { status: 401 } : { body: [] }),
      'POST /refresh': { body: { access_token: 'fresh', name: 'A' } },
    })
    setTokens('stale')
    const res = await apiFetch('/transactions')
    expect(res.status).toBe(200)
    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual(['GET /transactions', 'POST /refresh', 'GET /transactions'])
    expect(calls[2].headers.Authorization).toBe('Bearer fresh')
    expect(getAccessToken()).toBe('fresh')
  })

  it('clears token and signals auth failure when refresh fails', async () => {
    mockApi({ 'GET /transactions': { status: 401 }, 'POST /refresh': { status: 401 } })
    const onFail = vi.fn()
    setOnAuthFailure(onFail)
    setTokens('stale')
    const res = await apiFetch('/transactions')
    expect(res.status).toBe(401)
    expect(onFail).toHaveBeenCalledOnce()
    expect(getAccessToken()).toBeNull()
  })

  it.each(['/login', '/register', '/logout'])('does not refresh or replay credentials on 401 from %s', async path => {
    const { calls } = mockApi({ [`POST ${path}`]: { status: 401, body: { detail: 'Invalid email or password.' } } })
    const onFail = vi.fn()
    setOnAuthFailure(onFail)
    await apiFetch(path, { method: 'POST', body: '{}' })
    expect(calls).toHaveLength(1)
    expect(onFail).not.toHaveBeenCalled()
  })

  it('shares one in-flight refresh between concurrent callers', async () => {
    const { calls } = mockApi({ 'POST /refresh': { body: { access_token: 't', name: null } } })
    await Promise.all([tryRefresh(), tryRefresh(), tryRefresh()])
    expect(calls.filter(c => c.path === '/refresh')).toHaveLength(1)
  })

  it('gives up on a hung refresh after the timeout', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })))
      const result = tryRefresh()
      await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS)
      expect(await result).toBeNull()
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('treats a malformed refresh body as failure', async () => {
    mockApi({ 'POST /refresh': { body: { access_token: 123 } } })
    expect(await tryRefresh()).toBeNull()
    expect(getAccessToken()).toBeNull()
  })
})

describe('errorMessage', () => {
  it('uses detail from the API', async () => {
    expect(await errorMessage(new Response(JSON.stringify({ detail: 'Nope' }), { status: 409 }))).toBe('Nope')
  })
  it('formats 422 field errors', async () => {
    const body = { detail: 'Invalid request.', errors: [{ loc: ['body', 'amount'], msg: 'Input should be greater than or equal to 0.01' }] }
    expect(await errorMessage(new Response(JSON.stringify(body), { status: 422 }))).toBe('amount: Input should be greater than or equal to 0.01')
  })
  it('falls back on non-JSON bodies', async () => {
    expect(await errorMessage(new Response('<html>502</html>', { status: 502 }))).toMatch(/something went wrong/i)
    expect(await errorMessage(new Response('', { status: 429 }))).toMatch(/too many/i)
  })
})

describe('fetchJson', () => {
  it('returns the body when the response is ok and well-shaped', async () => {
    mockApi({ 'GET /transactions': { body: [{ id: 1 }] } })
    expect(await fetchJson('/transactions', Array.isArray)).toEqual([{ id: 1 }])
  })

  it('throws LoadError on an HTTP error', async () => {
    mockApi({ 'GET /transactions': { status: 500, body: { detail: 'boom' } } })
    await expect(fetchJson('/transactions', Array.isArray)).rejects.toThrow(LoadError)
  })

  it('throws LoadError on an unexpected body shape', async () => {
    mockApi({ 'GET /transactions': { body: { detail: 'not a list' } } })
    await expect(fetchJson('/transactions', Array.isArray)).rejects.toThrow('unexpected response shape')
  })

  it('throws LoadError on a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(fetchJson('/transactions', Array.isArray)).rejects.toThrow(LoadError)
  })
})
