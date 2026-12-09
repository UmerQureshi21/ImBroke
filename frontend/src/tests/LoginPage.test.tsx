import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext'
import LoginPage from '../pages/LoginPage'
import { clearTokens, getAccessToken } from '../api'
import { mockApi, SCRIPT } from './helpers'

function renderLogin() {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<div>DASHBOARD</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
  // The page renders a mobile and a desktop form (CSS picks one); test the first.
  return within(document.querySelectorAll('form')[0] as HTMLElement)
}

beforeEach(() => {
  clearTokens()
  vi.stubEnv('VITE_AUTO_EMAIL', '')
  vi.stubEnv('VITE_AUTO_PASSWORD', '')
})

describe('LoginPage', () => {
  it('logs in and keeps the access token in memory only', async () => {
    const { calls } = mockApi({
      'POST /refresh': { status: 401 },
      'POST /login': { body: { access_token: 'tok', name: 'Alice' } },
    })
    const form = renderLogin()
    await userEvent.type(form.getByPlaceholderText('Enter your email'), 'alice@example.com')
    await userEvent.type(form.getByPlaceholderText('Enter your password'), 'password123')
    await userEvent.click(form.getByRole('button', { name: 'Sign In' }))
    expect(await screen.findByText('DASHBOARD')).toBeInTheDocument()
    expect(calls.find(c => c.path === '/login')?.body).toEqual({ email: 'alice@example.com', password: 'password123' })
    expect(getAccessToken()).toBe('tok')
    expect(JSON.stringify({ ...localStorage })).not.toContain('tok')
    expect(document.cookie).not.toContain('tok')
  })

  it('shows the server error and does not navigate on bad credentials', async () => {
    const { calls } = mockApi({
      'POST /refresh': { status: 401 },
      'POST /login': { status: 401, body: { detail: 'Invalid email or password.' } },
    })
    const form = renderLogin()
    await userEvent.type(form.getByPlaceholderText('Enter your email'), 'a@b.co')
    await userEvent.type(form.getByPlaceholderText('Enter your password'), 'wrongpass')
    await userEvent.click(form.getByRole('button', { name: 'Sign In' }))
    expect(await form.findByText('Invalid email or password.')).toBeInTheDocument()
    expect(screen.queryByText('DASHBOARD')).toBeNull()
    // the 401 must not trigger a token refresh + replay of the credentials
    expect(calls.filter(c => c.path === '/login')).toHaveLength(1)
  })

  it('shows rate-limit errors', async () => {
    mockApi({
      'POST /refresh': { status: 401 },
      'POST /login': { status: 429, body: { detail: 'Too many attempts. Please wait and try again.' } },
    })
    const form = renderLogin()
    await userEvent.type(form.getByPlaceholderText('Enter your email'), 'a@b.co')
    await userEvent.type(form.getByPlaceholderText('Enter your password'), 'whatever1')
    await userEvent.click(form.getByRole('button', { name: 'Sign In' }))
    expect(await form.findByText(/too many attempts/i)).toBeInTheDocument()
  })

  it('validates password length client-side before calling the API', async () => {
    const { calls } = mockApi({ 'POST /refresh': { status: 401 } })
    const form = renderLogin()
    await userEvent.type(form.getByPlaceholderText('Enter your email'), 'a@b.co')
    await userEvent.type(form.getByPlaceholderText('Enter your password'), 'short')
    await userEvent.click(form.getByRole('button', { name: 'Sign In' }))
    expect(await form.findByText(/at least 8 characters/)).toBeInTheDocument()
    expect(calls.some(c => c.path === '/login')).toBe(false)
  })

  it('renders an injected server error message as text, not HTML', async () => {
    mockApi({
      'POST /refresh': { status: 401 },
      'POST /login': { status: 400, body: { detail: SCRIPT } },
    })
    const form = renderLogin()
    await userEvent.type(form.getByPlaceholderText('Enter your email'), 'a@b.co')
    await userEvent.type(form.getByPlaceholderText('Enter your password'), 'password123')
    await userEvent.click(form.getByRole('button', { name: 'Sign In' }))
    expect(await form.findByText(SCRIPT)).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })

  it('registers with trimmed name and checks password confirmation', async () => {
    const { calls } = mockApi({
      'POST /refresh': { status: 401 },
      'POST /register': { status: 201, body: { access_token: 'tok', name: 'Bob' } },
    })
    renderLogin()
    await userEvent.click(screen.getAllByRole('button', { name: 'Sign Up' })[0])
    const form = within(document.querySelectorAll('form')[0] as HTMLElement)
    await userEvent.type(form.getByPlaceholderText('Your name'), '  Bob  ')
    await userEvent.type(form.getByPlaceholderText('Enter your email'), 'bob@example.com')
    await userEvent.type(form.getByPlaceholderText('Enter your password'), 'password123')
    await userEvent.type(form.getByPlaceholderText('••••••••'), 'different1')
    await userEvent.click(form.getByRole('button', { name: 'Create Account' }))
    expect((await form.findAllByText('Passwords do not match.')).length).toBeGreaterThan(0)
    expect(calls.some(c => c.path === '/register')).toBe(false)

    await userEvent.clear(form.getByPlaceholderText('••••••••'))
    await userEvent.type(form.getByPlaceholderText('••••••••'), 'password123')
    await userEvent.click(form.getByRole('button', { name: 'Create Account' }))
    await waitFor(() => expect(calls.some(c => c.path === '/register')).toBe(true))
    expect(calls.find(c => c.path === '/register')?.body).toEqual({ email: 'bob@example.com', password: 'password123', name: 'Bob' })
  })
})

describe('AuthProvider dev auto-login', () => {
  it('never auto-logs-in in production builds even if credentials are set', async () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('PROD', true)
    vi.stubEnv('VITE_AUTO_EMAIL', 'dev@example.com')
    vi.stubEnv('VITE_AUTO_PASSWORD', 'devpassword')
    const { calls } = mockApi({ 'POST /refresh': { status: 401 } })
    renderLogin()
    await screen.findAllByText(/welcome back/i)
    await new Promise(r => setTimeout(r, 20))
    expect(calls.some(c => c.path === '/login')).toBe(false)
  })
})
