import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { apiFetch, errorMessage } from '../api'
import Turnstile from '../components/Turnstile'

export default function LoginPage() {
  const { login, token, loading: authLoading } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    if (!authLoading && token) navigate('/', { replace: true })
  }, [authLoading, token, navigate])

  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [rememberMe, setRememberMe] = useState(false)

  // Turnstile: always on sign-up; on login only once the server asks (428) after repeated failures.
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? ''
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
  const [captchaRequested, setCaptchaRequested] = useState(false)
  const [widgetKey, setWidgetKey] = useState(0)
  const isDesktop = useIsDesktop()
  const showWidget = siteKey !== '' && (mode === 'register' || captchaRequested)
  const onWidgetError = useCallback((message: string) => setError(message), [])

  const switchMode = (m: 'login' | 'register') => {
    setMode(m)
    setError('')
    setName('')
    setPassword('')
    setConfirmPassword('')
  }

  const validate = (): string | null => {
    if (mode === 'register' && !name.trim()) return 'Name is required.'
    if (password.length < 8) return 'Password must be at least 8 characters.'
    if (mode === 'register' && password !== confirmPassword) return 'Passwords do not match.'
    return null
  }

  const handleSubmit = async (e: { preventDefault(): void }) => {
    e.preventDefault()
    const validationError = validate()
    if (validationError) { setError(validationError); return }
    if (showWidget && !turnstileToken) { setError('Please complete the bot check.'); return }
    setSubmitting(true)
    setError('')
    try {
      const payload = mode === 'register'
        ? { email, password, name: name.trim() }
        : { email, password }
      const res = await apiFetch(`/${mode}`, {
        method: 'POST',
        body: JSON.stringify(turnstileToken ? { ...payload, turnstile_token: turnstileToken } : payload),
      })
      if (turnstileToken) {
        // Tokens are single-use: show a fresh widget for the next attempt.
        setTurnstileToken(null)
        setWidgetKey(k => k + 1)
      }
      if (res.status === 428) setCaptchaRequested(true)
      if (!res.ok) throw new Error(await errorMessage(res))
      const data = await res.json()
      login(data.access_token, data.name)
      navigate('/')
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setSubmitting(false)
    }
  }

  const passwordTooShort = password.length > 0 && password.length < 8
  const passwordMismatch = mode === 'register' && confirmPassword.length > 0 && password !== confirmPassword

  const desktopInputClass = (hasError?: boolean) =>
    `w-full border rounded-lg px-3 py-2.5 text-sm text-gray-900 bg-surface placeholder-gray-400 focus:outline-none focus:ring-1 transition-colors ${
      hasError
        ? 'border-red-400 focus:border-red-400 focus:ring-red-400'
        : 'border-gray-200 focus:border-green-400 focus:ring-green-400'
    }`

  const mobileInputClass = (hasError?: boolean) =>
    `w-full border rounded-2xl px-4 py-3.5 text-sm text-gray-900 bg-surface placeholder-gray-400 focus:outline-none focus:ring-2 transition-colors ${
      hasError
        ? 'border-red-400 focus:ring-red-400'
        : 'border-green-400 focus:border-green-500 focus:ring-green-300'
    }`

  return (
    <div className="min-h-screen">

      {/* ── MOBILE (hidden on sm+) ─────────────────────── */}
      <div className="flex sm:hidden flex-col min-h-screen bg-gray-50 px-6 pb-10 pt-12">

        {/* Logo + dots */}
        <div className="flex flex-col items-center mb-8">
          <img src="/money-max.png" alt="Money Max" className="w-20 h-20 object-contain" />
          <div className="flex gap-2 mt-3">
            <div className={`w-2 h-2 rounded-full transition-colors ${mode === 'login' ? 'bg-gray-300' : 'bg-green-600'}`} />
            <div className={`w-2 h-2 rounded-full transition-colors ${mode === 'login' ? 'bg-green-600' : 'bg-gray-300'}`} />
          </div>
        </div>

        {/* Heading */}
        <h2 className="text-3xl font-light text-gray-900 mb-1">
          {mode === 'login' ? 'Welcome Back' : 'Create Account'}
        </h2>
        <p className="text-sm text-gray-500 mb-7">
          {mode === 'login' ? 'Log in to your account to continue.' : 'Start tracking your spending.'}
        </p>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {mode === 'register' && (
            <div>
              <label className="block text-sm font-light text-gray-700 mb-1.5">Name</label>
              <input
                type="text"
                required
                placeholder="Your name"
                value={name}
                onChange={e => setName(e.target.value)}
                className={mobileInputClass()}
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-light text-gray-700 mb-1.5">Email</label>
            <input
              type="email"
              required
              placeholder="Enter your email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              className={mobileInputClass()}
            />
          </div>

          <div>
            <label className="block text-sm font-light text-gray-700 mb-1.5">Password</label>
            <input
              type="password"
              required
              placeholder="Enter your password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className={mobileInputClass(passwordTooShort)}
            />
            {passwordTooShort && (
              <p className="mt-1 text-xs text-red-500">At least 8 characters required.</p>
            )}
          </div>

          {mode === 'register' && (
            <div>
              <label className="block text-sm font-light text-gray-700 mb-1.5">Confirm Password</label>
              <input
                type="password"
                required
                placeholder="••••••••"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                className={mobileInputClass(passwordMismatch)}
              />
              {passwordMismatch && (
                <p className="mt-1 text-xs text-red-500">Passwords do not match.</p>
              )}
            </div>
          )}

          {mode === 'login' && (
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={e => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 accent-green-600"
                />
                Remember me
              </label>
              <button type="button" className="text-sm text-gray-600 font-light">
                Forgot Password?
              </button>
            </div>
          )}

          {showWidget && !isDesktop && (
            <Turnstile key={widgetKey} siteKey={siteKey} onToken={setTurnstileToken} onLoadError={onWidgetError} />
          )}
          {error && <p className="text-xs text-red-600 font-light">{error}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 bg-green-600 text-white text-base font-normal py-4 rounded-full hover:bg-green-700 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {submitting ? '...' : mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        {/* Mode switch */}
        <p className="text-center text-sm text-gray-500 mt-auto pt-8">
          {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
          <button
            type="button"
            onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
            className="text-green-600 font-normal"
          >
            {mode === 'login' ? 'Sign Up' : 'Sign In'}
          </button>
        </p>
      </div>

      {/* ── DESKTOP (hidden below sm) ─────────────────── */}
      <div className="hidden sm:flex min-h-screen">
        {/* Left — green background, white auth card */}
        <div className="w-1/2 bg-green-600 flex items-center justify-center p-12">
          <div className="bg-surface rounded-2xl p-8 w-full max-w-sm shadow-sm">
            <h2 className="text-2xl font-light text-gray-900 mb-1">
              {mode === 'login' ? 'Welcome back' : 'Create an account'}
            </h2>
            <p className="text-sm text-gray-500 mb-6">
              {mode === 'login' ? 'Sign in to your Money Max account.' : 'Start tracking your spending.'}
            </p>

            <div className="flex rounded-lg border border-gray-200 p-0.5 mb-6">
              {(['login', 'register'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => switchMode(m)}
                  className={`flex-1 py-1.5 text-sm font-light rounded-md transition-colors cursor-pointer ${
                    mode === m ? 'bg-green-600 text-white' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  {m === 'login' ? 'Sign in' : 'Register'}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Name</label>
                  <input
                    type="text"
                    required
                    placeholder="Your name"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    className={desktopInputClass()}
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-gray-500 mb-1">Email</label>
                <input
                  type="email"
                  required
                  placeholder="you@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className={desktopInputClass()}
                />
              </div>

              <div>
                <label className="block text-xs text-gray-500 mb-1">Password</label>
                <input
                  type="password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className={desktopInputClass(passwordTooShort)}
                />
                {passwordTooShort && (
                  <p className="mt-1 text-xs text-red-500">At least 8 characters required.</p>
                )}
              </div>

              {mode === 'register' && (
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Confirm password</label>
                  <input
                    type="password"
                    required
                    placeholder="••••••••"
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    className={desktopInputClass(passwordMismatch)}
                  />
                  {passwordMismatch && (
                    <p className="mt-1 text-xs text-red-500">Passwords do not match.</p>
                  )}
                </div>
              )}

              {showWidget && isDesktop && (
                <Turnstile key={widgetKey} siteKey={siteKey} onToken={setTurnstileToken} onLoadError={onWidgetError} />
              )}
              {error && <p className="text-xs text-red-600 font-light">{error}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="mt-1 bg-green-600 text-white text-sm font-light py-2.5 rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? '...' : mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>
          </div>
        </div>

        {/* Right — white background, logo */}
        <div className="w-1/2 bg-surface flex flex-col items-center justify-center gap-6">
          <img
            src="/money-max.png"
            alt="Money Max"
            className="w-44 h-44 object-contain"
          />
          <div className="text-center">
            <h1 className="text-4xl font-light text-gray-900 tracking-tight">Money Max</h1>
            <p className="mt-2 text-gray-500 text-sm">Spend smarter. Save more.</p>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The page renders separate phone and desktop forms; the widget goes only in the visible one. */
function useIsDesktop(): boolean {
  const query = '(min-width: 640px)'
  const [isDesktop, setIsDesktop] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia(query).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(query)
    const onChange = () => setIsDesktop(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])
  return isDesktop
}
