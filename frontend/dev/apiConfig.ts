export type ApiMode = 'real' | 'mock'

export interface ProxyRule {
  target: string
  changeOrigin: boolean
  rewrite: (path: string) => string
}

export const DEFAULT_STUDIODECK_API_URL = 'http://127.0.0.1:8000'

/** @deprecated Use DEFAULT_STUDIODECK_API_URL. */
export const DEFAULT_DEVELOPERHUB_URL = DEFAULT_STUDIODECK_API_URL

/**
 * Resolves API_MODE strictly. Defaults to 'real' so local development never
 * silently falls back to mock data when backends are stopped or misconfigured.
 */
export function parseApiMode(raw?: string): ApiMode {
  const normalized = (raw ?? '').trim().toLowerCase()
  if (!normalized || normalized === 'real') return 'real'
  if (normalized === 'mock') return 'mock'
  throw new Error(`Invalid API_MODE "${raw}". Expected "real" or "mock".`)
}

export function parsePort(raw: string | undefined, defaultPort: number): number {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return defaultPort
  const port = Number(trimmed)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid DEV_PORT "${raw}". Expected an integer between 1 and 65535.`)
  }
  return port
}

/**
 * Parses ALLOWED_HOSTS from server-only environment configuration.
 * - Unset/empty: returns undefined (Vite's secure default: localhost/127.0.0.1/IPs only).
 * - "true": explicitly disables host checking (use only in isolated cloud sandboxes if needed).
 * - Comma-separated list: returns a host allowlist (e.g. [".run.app"]).
 */
export function parseAllowedHosts(raw?: string): string[] | true | undefined {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return undefined
  if (trimmed.toLowerCase() === 'true') return true
  const hosts = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  return hosts.length ? hosts : undefined
}

/**
 * Builds the single Vite proxy to the unified StudioDeck FastAPI backend.
 * STUDIODECK_API_URL is canonical; DEVELOPERHUB_API_URL remains a legacy
 * fallback so existing local environment files continue to work.
 * If both are non-empty, STUDIODECK_API_URL takes precedence.
 */
export function buildRealProxyConfig(env: Record<string, string | undefined>): Record<string, ProxyRule> {
  const canonicalTarget = (env.STUDIODECK_API_URL ?? '').trim()
  const legacyTarget = (env.DEVELOPERHUB_API_URL ?? '').trim()
  const rawTarget = canonicalTarget || legacyTarget
  const target = (rawTarget || DEFAULT_STUDIODECK_API_URL).replace(/\/+$/, '')

  return {
    '/api': {
      target,
      changeOrigin: true,
      rewrite: (path) => path,
    },
  }
}
