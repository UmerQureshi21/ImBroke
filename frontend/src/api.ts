// In production the API is reached same-origin through the Vercel rewrite
// (/api/* -> Railway). That keeps the refresh cookie first-party, which is
// required for Safari/ITP and Chrome's third-party-cookie restrictions.
const API = (import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:8000')).replace(/\/+$/, '')

// ── In-memory access token (not localStorage — prevents XSS token theft) ──
// The refresh token lives in an HttpOnly cookie set by the server.
let accessToken: string | null = null

export function setTokens(access: string) {
  accessToken = access
}

export function clearTokens() {
  accessToken = null
}

export function getAccessToken() {
  return accessToken
}

// Callback invoked when token refresh fails (session expired)
let onAuthFailure: (() => void) | null = null

export function setOnAuthFailure(cb: (() => void) | null) {
  onAuthFailure = cb
}

let refreshPromise: Promise<RefreshResult | null> | null = null

export interface RefreshResult {
  accessToken: string
  name: string | null
}

/** Give up on a hung refresh so app start-up falls through to the login page instead of "Loading..." forever. */
export const REFRESH_TIMEOUT_MS = 10_000

/** Exchange the HttpOnly refresh cookie for a new access token. Concurrent callers share one request. */
export function tryRefresh(): Promise<RefreshResult | null> {
  if (refreshPromise) return refreshPromise
  refreshPromise = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS)
    try {
      const res = await fetch(`${API}/refresh`, { method: 'POST', credentials: 'include', signal: controller.signal })
      if (!res.ok) return null
      const data = await res.json()
      if (typeof data?.access_token !== 'string') return null
      accessToken = data.access_token
      return { accessToken: data.access_token, name: typeof data.name === 'string' ? data.name : null }
    } catch {
      return null
    } finally {
      clearTimeout(timer)
      refreshPromise = null
    }
  })()
  return refreshPromise
}

// Endpoints where a 401 means "bad credentials", not "access token expired".
const NO_REFRESH_PATHS = new Set(['/login', '/register', '/refresh', '/logout'])

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const send = () => {
    const headers: Record<string, string> = {}
    if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`
    if (options.body !== undefined && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json'
    return fetch(`${API}${path}`, {
      ...options,
      credentials: 'include',
      headers: { ...headers, ...((options.headers as Record<string, string>) ?? {}) },
    })
  }

  let res = await send()

  // If 401, try to refresh via the HttpOnly cookie and retry once
  if (res.status === 401 && !NO_REFRESH_PATHS.has(path)) {
    const refreshed = await tryRefresh()
    if (refreshed) {
      res = await send()
    } else {
      clearTokens()
      onAuthFailure?.()
    }
  }

  return res
}

/** Pull a human-readable message out of an error response body. */
export async function errorMessage(res: Response, fallback = 'Something went wrong. Please try again.'): Promise<string> {
  try {
    const data = await res.json()
    if (typeof data?.detail === 'string') {
      if (res.status === 422 && Array.isArray(data.errors) && data.errors.length > 0) {
        const e = data.errors[0]
        const field = Array.isArray(e?.loc) ? e.loc[e.loc.length - 1] : ''
        return field ? `${field}: ${e.msg}` : String(e.msg ?? data.detail)
      }
      return data.detail
    }
  } catch {
    // non-JSON body
  }
  if (res.status === 429) return 'Too many attempts. Please wait and try again.'
  return fallback
}

/** A GET that failed: HTTP error, unexpected body shape, or network failure. */
export class LoadError extends Error {
  readonly path: string

  constructor(path: string, reason: string) {
    super(`Loading ${path} failed: ${reason}`)
    this.name = 'LoadError'
    this.path = path
  }
}

/** Message shown when data can't be loaded, so a failure never looks like an empty account. */
export const LOAD_ERROR_MESSAGE = "Couldn't load your data. Check your connection and try again."

/** GET JSON and check its shape. Throws LoadError on any failure instead of returning a fallback. */
export async function fetchJson<T>(path: string, isValid: (v: unknown) => boolean): Promise<T> {
  let res: Response
  try {
    res = await apiFetch(path)
  } catch (err) {
    throw new LoadError(path, err instanceof Error ? err.message : 'network error')
  }
  if (!res.ok) throw new LoadError(path, `HTTP ${res.status}`)
  let data: unknown
  try {
    data = await res.json()
  } catch {
    throw new LoadError(path, 'response is not JSON')
  }
  if (!isValid(data)) throw new LoadError(path, 'unexpected response shape')
  return data as T
}
