import { defineConfig, loadEnv, type PluginOption } from 'vite'
import react from '@vitejs/plugin-react'
import { buildRealProxyConfig, parseAllowedHosts, parseApiMode, parsePort } from './dev/apiConfig.ts'
import { createMockApiPlugin } from './dev/mockApiPlugin.ts'

export default defineConfig(({ mode }) => {
  // Server-only env variables (no VITE_ prefix, never exposed to client bundles).
  const env = {
    ...loadEnv(mode, '..', ''),
    ...loadEnv(mode, '.', ''),
  }

  const apiMode = parseApiMode(env.API_MODE)
  const port = parsePort(env.DEV_PORT, apiMode === 'mock' ? 3000 : 5173)
  const host = (env.DEV_HOST ?? '').trim() || '0.0.0.0'
  const envAllowedHosts = parseAllowedHosts(env.ALLOWED_HOSTS)
  const requiredAllowedHosts = ['']
  const allowedHosts =
    envAllowedHosts === true
      ? true
      : Array.from(new Set([...(envAllowedHosts ?? []), ...requiredAllowedHosts]))

  const plugins: PluginOption[] = [react()]
  const proxy = apiMode === 'real' ? buildRealProxyConfig(env) : {}

  // Mock plugin is strictly isolated to explicit API_MODE=mock and never registered in real mode.
  if (apiMode === 'mock') {
    plugins.push(createMockApiPlugin())
  }

  return {
    plugins,
    server: {
      host,
      port,
      strictPort: true,
      allowedHosts,
      proxy,
    },
    preview: {
      host,
      port,
      strictPort: true,
      allowedHosts,
      proxy,
    },
  }
})
