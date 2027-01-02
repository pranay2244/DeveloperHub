<!-- SPDX-License-Identifier: GPL-3.0 -->

# StudioDeck Frontend

The unified React + TypeScript + Vite browser application for StudioDeck. It includes the GameCut, Vision Review, CodeAcademy, Pipeline, Calendar, Analytics, and Settings experiences.

- In real mode, Vite proxies all `/api/*` requests to the single unified FastAPI backend.
- In mock mode, an isolated in-memory mock API is used without connecting to the backend.
- This is a standalone npm project managed by `frontend/package.json` and `frontend/package-lock.json`.

## Local setup

From the repository root, create the root environment file if it does not exist:

```bash
cp .env.example .env
```

Then run from `frontend/`:

```bash
cd frontend
npm ci
npm run dev:local
```

The local script selects real API mode on port 5173 and expects the unified backend at `http://127.0.0.1:8000`.

## Scripts

```bash
npm run dev:local   # Real API mode, port 5173
npm run dev:mock    # Isolated mock mode, port 3000
npm run lint        # TypeScript project checks
npm test            # Node built-in test runner (Node 22 LTS recommended)
npm run build       # Type-check and create the Vite production build
```

## API proxy configuration

The proxy is implemented in `dev/apiConfig.ts` and used by `vite.config.ts`.

- `API_MODE=real` (default) registers one `/api` proxy to the unified FastAPI backend. Request paths are preserved. Backend errors are not silently replaced with mock responses.
- `API_MODE=mock` registers the mock API plugin and does not configure the real backend proxy.
- `STUDIODECK_API_URL` is the canonical environment-variable name for the Vite proxy target.
- `DEVELOPERHUB_API_URL` remains supported as a legacy fallback for existing environment files.
- If both are set to non-empty values, `STUDIODECK_API_URL` takes precedence. If the canonical value is unset or blank, the legacy value is used.
- If neither is set, the default target is `http://127.0.0.1:8000`.
- These are Vite server-side settings, not backend settings, and are not exposed to browser JavaScript.

For example, in the root `.env` or `frontend/.env`:

```env
API_MODE=real
STUDIODECK_API_URL=http://127.0.0.1:8000
```

Existing `.env` files using only `DEVELOPERHUB_API_URL` continue to work. Migrate to `STUDIODECK_API_URL` when convenient; there is no need to change both at once.

## Local hostnames

Vite keeps strict host validation by default. To access the dev/preview server through a LAN or mDNS hostname, add the exact hostname to `ALLOWED_HOSTS` in the root `.env` or `frontend/.env`:

```env
ALLOWED_HOSTS=my-workstation.local,192.168.1.50
```

Do not hardcode personal hostnames in the committed Vite configuration or set `ALLOWED_HOSTS=true` as a general workaround.

See the root [README](../README.md) for the complete project architecture, backend setup, database migrations, environment configuration, testing, and security guidance.
