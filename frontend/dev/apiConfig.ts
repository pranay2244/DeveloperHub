export type ApiMode = 'real' | 'mock'

export interface ProxyRule {
  target: string
  changeOrigin: boolean
  rewrite: (path: string) => string
}

export const DEFAULT_GAMECUT_URL = 'http://127.0.0.1:8001'
export const DEFAULT_CODEACADEMY_URL = 'http://127.0.0.1:8000'
export const DEFAULT_VISION_REVIEW_URL = 'http://127.0.0.1:8765'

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
 * Builds Vite proxy rules for local/real backend integrations.
 * Preserves the original DeveloperHub paths, rewrites, methods, and payloads.
 */
export function buildRealProxyConfig(env: Record<string, string | undefined>): Record<string, ProxyRule> {
  const gamecutTarget = (env.GAMECUT_API_URL ?? '').trim() || DEFAULT_GAMECUT_URL
  const visionTarget = (env.VISION_REVIEW_API_URL ?? '').trim() || DEFAULT_VISION_REVIEW_URL
  const codeacademyTarget = (env.CODEACADEMY_API_URL ?? '').trim() || DEFAULT_CODEACADEMY_URL

  return {
    '/api/gamecut': {
      target: gamecutTarget,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api\/gamecut/, ''),
    },
    '/api/vision-review': {
      target: visionTarget,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api\/vision-review/, ''),
    },
    '/api/codeacademy': {
      target: codeacademyTarget,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api\/codeacademy/, '/api'),
    },
  }
}
