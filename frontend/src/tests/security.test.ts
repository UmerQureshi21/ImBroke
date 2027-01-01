/**
 * Static guards over the source tree. These fail the build if a dangerous
 * pattern or the disabled AI-import feature is reintroduced.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(__dirname, '..', '..')
const SRC = join(ROOT, 'src')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

const appFiles = walk(SRC).filter(f => /\.(tsx?|jsx?)$/.test(f) && !f.includes(`${join('src', 'tests')}`))
const read = (f: string) => readFileSync(f, 'utf8')

describe('no XSS sinks in app code', () => {
  it.each(appFiles.map(f => [relative(ROOT, f), f]))('%s', (_rel, file) => {
    const src = read(file)
    expect(src).not.toMatch(/dangerouslySetInnerHTML/)
    expect(src).not.toMatch(/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write/)
    expect(src).not.toMatch(/\beval\s*\(|new Function\s*\(/)
    expect(src).not.toMatch(/javascript:/i)
  })
})

describe('access token is never persisted', () => {
  it.each(appFiles.map(f => [relative(ROOT, f), f]))('%s', (_rel, file) => {
    const src = read(file)
    expect(src).not.toMatch(/(localStorage|sessionStorage)\.setItem\([^)]*token/i)
    expect(src).not.toMatch(/document\.cookie\s*=/)
  })
})

describe('AI CSV import stays disabled', () => {
  const pkg = JSON.parse(read(join(ROOT, 'package.json')))
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })

  it('has no LLM SDK dependencies', () => {
    for (const d of deps) {
      expect(d).not.toMatch(/anthropic|openai|langchain|@google\/genai|generative-ai|cohere|mistral|ollama|groq|^ai$|@ai-sdk/)
    }
  })

  it.each(appFiles.map(f => [relative(ROOT, f), f]))('%s has no upload or LLM calls', (_rel, file) => {
    const src = read(file)
    expect(src).not.toMatch(/['"`]\/upload['"`]/)
    expect(src).not.toMatch(/type=["']file["']/)
    expect(src).not.toMatch(/api\.anthropic\.com|api\.openai\.com|Categorizing with AI/i)
  })

  it('UploadZone component is gone', () => {
    expect(appFiles.some(f => f.endsWith('UploadZone.tsx'))).toBe(false)
  })
})

describe('deployment config', () => {
  const html = read(join(ROOT, 'index.html'))
  const vercel = JSON.parse(read(join(ROOT, 'vercel.json')))
  const csp: string = vercel.headers
    .flatMap((h: { headers: { key: string; value: string }[] }) => h.headers)
    .find((h: { key: string }) => h.key === 'Content-Security-Policy').value

  it('index.html has no inline scripts (CSP forbids them)', () => {
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)]
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/src=/)
      expect(body.trim()).toBe('')
    }
  })

  it('CSP is strict', () => {
    // Only our own scripts plus Cloudflare Turnstile; nothing inline.
    expect(csp).toMatch(/script-src 'self' https:\/\/challenges\.cloudflare\.com(;|$)/)
    expect(csp).toMatch(/frame-src https:\/\/challenges\.cloudflare\.com(;|$)/)
    expect(csp).not.toMatch(/unsafe-inline'[^;]*;?\s*$|script-src[^;]*unsafe-inline/)
    expect(csp).not.toMatch(/unsafe-eval/)
    expect(csp).toMatch(/frame-ancestors 'none'/)
    expect(csp).toMatch(/object-src 'none'/)
    expect(csp).toMatch(/connect-src 'self'(;|$)/)
  })

  it('proxies /api to the backend and falls back to the SPA', () => {
    const sources = vercel.rewrites.map((r: { source: string }) => r.source)
    expect(sources[0]).toBe('/api/:path*')
    expect(vercel.rewrites[vercel.rewrites.length - 1].destination).toBe('/index.html')
  })

  it('dev auto-login is compile-time gated on DEV', () => {
    const auth = read(join(SRC, 'context', 'AuthContext.tsx'))
    expect(auth).toMatch(/import\.meta\.env\.DEV && import\.meta\.env\.VITE_AUTO_EMAIL/)
  })
})
