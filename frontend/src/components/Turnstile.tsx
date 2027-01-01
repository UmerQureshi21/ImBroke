import { useEffect, useRef } from 'react'

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface TurnstileApi {
  render(container: HTMLElement, options: {
    sitekey: string
    theme?: 'auto' | 'light' | 'dark'
    callback: (token: string) => void
    'expired-callback': () => void
    'error-callback': () => void
  }): string
  remove(widgetId: string): void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = SCRIPT_URL
      script.async = true
      script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile did not load')))
      script.onerror = () => {
        scriptPromise = null
        reject(new Error('Turnstile script failed to load'))
      }
      document.head.appendChild(script)
    })
  }
  return scriptPromise
}

interface Props {
  siteKey: string
  /** Called with a fresh token, or null when it expires or the check errors. */
  onToken: (token: string | null) => void
  onLoadError: (message: string) => void
}

/** Renders the Turnstile widget. Remount it (change its key) to get a new token after each submit. */
export default function Turnstile({ siteKey, onToken, onLoadError }: Props) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let widgetId: string | null = null
    let cancelled = false
    loadTurnstile()
      .then(api => {
        if (cancelled || !container.current) return
        widgetId = api.render(container.current, {
          sitekey: siteKey,
          // Follow the app's own theme toggle, not the OS setting.
          theme: document.documentElement.classList.contains('light') ? 'light' : 'dark',
          callback: token => onToken(token),
          'expired-callback': () => onToken(null),
          'error-callback': () => onToken(null),
        })
      })
      .catch((err: unknown) => {
        console.error(err)
        onLoadError("The bot check couldn't load. Check your connection and try again.")
      })
    return () => {
      cancelled = true
      if (widgetId !== null) window.turnstile?.remove(widgetId)
    }
  }, [siteKey, onToken, onLoadError])

  return <div ref={container} data-testid="turnstile" className="min-h-[65px]" />
}
