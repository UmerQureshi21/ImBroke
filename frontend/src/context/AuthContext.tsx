/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect, type ReactNode } from 'react'
import { setTokens, clearTokens, getAccessToken, setOnAuthFailure, apiFetch, tryRefresh } from '../api'

interface AuthContextType {
  token: string | null
  userName: string | null
  loading: boolean
  login: (accessToken: string, name: string) => void
  logout: () => void
}

const AuthContext = createContext<AuthContextType | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(getAccessToken())
  const [userName, setUserName] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const login = (accessToken: string, name: string) => {
    setTokens(accessToken)
    setToken(accessToken)
    setUserName(name)
  }

  const logout = () => {
    // Server revokes the refresh token identified by the HttpOnly cookie.
    apiFetch('/logout', { method: 'POST' }).catch(() => {})
    clearTokens()
    setToken(null)
    setUserName(null)
  }

  useEffect(() => {
    let cancelled = false
    setOnAuthFailure(() => {
      setToken(null)
      setUserName(null)
    })

    ;(async () => {
      const refreshed = await tryRefresh()
      if (cancelled) return
      if (refreshed) {
        setToken(refreshed.accessToken)
        setUserName(refreshed.name)
      } else if (import.meta.env.DEV && import.meta.env.VITE_AUTO_EMAIL && import.meta.env.VITE_AUTO_PASSWORD) {
        // Dev-only auto-login. The DEV guard is a compile-time constant, so this
        // branch (and the credentials) are stripped from production bundles.
        try {
          const res = await apiFetch('/login', {
            method: 'POST',
            body: JSON.stringify({ email: import.meta.env.VITE_AUTO_EMAIL, password: import.meta.env.VITE_AUTO_PASSWORD }),
          })
          if (res.ok && !cancelled) {
            const data = await res.json()
            setTokens(data.access_token)
            setToken(data.access_token)
            setUserName(data.name)
          }
        } catch {
          // fall through to the login page
        }
      }
      if (!cancelled) setLoading(false)
    })()

    return () => {
      cancelled = true
      setOnAuthFailure(null)
    }
  }, [])

  return (
    <AuthContext.Provider value={{ token, userName, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
