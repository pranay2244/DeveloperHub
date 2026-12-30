# DeveloperHub Frontend

Unified React + TypeScript + Vite frontend for GameCut, Vision Review, CodeAcademy, Pipeline, Calendar, and Analytics.

- Proxies all `/api/*` requests in real mode to the unified FastAPI backend (`DEVELOPERHUB_API_URL`, default `http://127.0.0.1:8000`).
- Supports isolated mock preview mode (`API_MODE=mock`) for UI development without a running backend.
- Standalone npm project using `frontend/package.json` and `frontend/package-lock.json`.

## Local Setup & Scripts

Copy the root environment template if needed, then run commands from `frontend/`:

```bash
cp .env.example .env   # from repository root
cd frontend
npm ci
npm run dev:local      # API_MODE=real on port 5173 (requires unified backend on :8000)
```

Other common commands:

```bash
npm run dev:mock    # API_MODE=mock on port 3000 (no backend required)
npm run lint        # tsc -b --noEmit
npm test            # Node built-in test runner (requires Node 22 LTS)
npm run build       # tsc -b && vite build
```

## Local Hostnames (`ALLOWED_HOSTS`)

By default, Vite enforces strict loopback host validation (`localhost`, `127.0.0.1`, and IP addresses only). Do **not** hardcode personal hostnames in `vite.config.ts` or set `ALLOWED_HOSTS=true` outside isolated cloud sandboxes.

To access the dev/preview server via a LAN or mDNS hostname (for example, from another device pointing at a local Mac mini or workstation), set `ALLOWED_HOSTS` in your untracked root `.env` (or `frontend/.env`):

```env
ALLOWED_HOSTS=my-workstation.local,192.168.1.50
```

See the root [`README.md`](../README.md) for full backend, database, testing, and security documentation.
