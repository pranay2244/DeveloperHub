<!-- SPDX-License-Identifier: GPL-3.0-or-later -->

# DeveloperHub

DeveloperHub is a unified, local-first workspace for managing **GameCut** (gameplay recording, media processing, Vision Review, and YouTube publishing) and **CodeAcademy** (topics, content pieces, and production workflows) in a single browser application backed by one FastAPI service and SQLite database.

> **Repository status:** Under active development. Development branch: `feature/unified-backend-phase-1`; stable branch: `main`.

## Capabilities

- **Unified Workspace Overview:** Shared navigation shell, routing, health checks, and cross-module workspace status.
- **GameCut:** Gameplay recordings, storage volumes, media metadata, projects, deliverables, productions, background job ledger (`probe`, `thumbnail`, and optional Ollama-backed `plan` jobs), channel assets, **Human Vision Review**, and resumable **YouTube publishing**.
- **CodeAcademy:** Topics, content pieces, production runs, workflow templates/stages/dependencies, live workflow instances, and activity events.
- **Pipeline Orchestration:** Cross-module `pipeline_links` connecting CodeAcademy production runs and GameCut deliverables, plus publishing readiness checks and human-triggered YouTube uploads.
- **Calendar:** Shared scheduling events across GameCut and CodeAcademy.
- **YouTube Analytics:** Cached, refreshable channel-level and per-video YouTube analytics with daily historical snapshots.
- **Settings & Security Foundation (Phases 9.1–9.3 complete):** Cryptographic credential vault core (HKDF-SHA256 + AES-256-GCM split envelopes), vault/settings database schema (migration `0011`), `scrypt` admin authentication with `SETTINGS_ADMIN_PASSPHRASE` recovery override, SHA-256-hashed HttpOnly session cookies, CSRF/Origin/Host security guard, human-admin actor policy, and startup refusal for unsafe external binds.

## Architecture

| Layer | Stack | Default Address |
| --- | --- | --- |
| Frontend | React 19, TypeScript 6, Vite 8, Lucide React | `http://127.0.0.1:5173` (real mode) / `:3000` (mock mode) |
| Unified Backend | FastAPI, SQLAlchemy 2.x, Alembic, Pydantic v2, `cryptography` | `http://127.0.0.1:8000` (`/api/*`) |
| Database | Single SQLite database (`backend/data/developerhub.db`) with WAL + foreign keys | Local file (`DATABASE_URL` overridable) |
| Background Worker | Standalone Python CLI (`python -m app.modules.gamecut.worker`) | Polls `gamecut_production_jobs` directly |

- **How GameCut and CodeAcademy fit together:** Both domains live as modular packages under `backend/app/modules/` (`gamecut`, `codeacademy`, `calendar`, `pipeline`, `shared/analytics`, `shared/settings`) sharing one SQLAlchemy `Base` and one Alembic migration history (`0001_initial_schema` through `0011_settings_and_credential_vault`). The React frontend under `frontend/src/` serves all workspaces (`Overview`, `GameCut`, `Vision Review`, `CodeAcademy`, `Pipeline`, `Calendar`, `Analytics`) through a single Vite dev/preview server.
- **Dual Frontend API Modes:**
  - `API_MODE=real` (default for local development): Vite proxies `/api/*` directly to `DEVELOPERHUB_API_URL` (`http://127.0.0.1:8000`) and never falls back to mock data.
  - `API_MODE=mock`: Serves isolated in-memory mock responses for preview/UI development.

## Requirements

- **Python:** 3.12 recommended (`requires-python = ">=3.11"` in `backend/pyproject.toml`).
- **Node.js:** 22 LTS recommended (required for `node --experimental-strip-types --test` in `frontend/package.json`).
- **Optional external tools:**
  - `ffmpeg` and `ffprobe` on `PATH` for GameCut worker `probe` and `thumbnail` jobs.
  - Local **Ollama** server (with an explicitly pulled model) for GameCut worker `plan` AI jobs.
  - Google Cloud OAuth 2.0 credentials for real YouTube Analytics / Publishing integrations.

## Local Development Setup

### 1. Backend Setup

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -e ".[dev]"
cp .env.example .env
```

On Windows PowerShell:

```powershell
cd backend
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -e ".[dev]"
Copy-Item .env.example .env
```

### 2. Database Setup & Alembic Migrations

Schema changes are managed strictly via Alembic (`Base.metadata.create_all()` is never used):

```bash
cd backend
alembic upgrade head
alembic current
```

To test migrations against an isolated disposable database without touching `backend/data/developerhub.db`:

```bash
DATABASE_URL="sqlite:////tmp/developerhub_check.db" alembic upgrade head
DATABASE_URL="sqlite:////tmp/developerhub_check.db" alembic downgrade -1
DATABASE_URL="sqlite:////tmp/developerhub_check.db" alembic upgrade head
rm -f /tmp/developerhub_check.db /tmp/developerhub_check.db-wal /tmp/developerhub_check.db-shm
```

### 3. Run the Backend API

```bash
cd backend
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Health check: `curl http://127.0.0.1:8000/api/health`
Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### 4. Run the Standalone GameCut Worker (Optional)

The worker is never started automatically by FastAPI:

```bash
cd backend
python -m app.modules.gamecut.worker --once   # single cycle
python -m app.modules.gamecut.worker          # continuous polling loop
```

### 5. Frontend Setup

From the repository root (note: this repository uses npm workspaces with `frontend/`):

```bash
cp .env.example .env
npm ci          # requires a committed package-lock.json (use `npm install` if absent)
npm run dev:local
```

Run in isolated mock preview mode (no backend required):

```bash
npm run dev:mock
```

Or run directly inside `frontend/`:

```bash
cd frontend
npm run dev:local
```

## Environment Configuration

### Backend (`backend/.env.example`)

Copy `backend/.env.example` to `backend/.env`. Never commit `backend/.env`.

| Group | Key Variables | Notes |
| --- | --- | --- |
| Server & Database | `APP_ENV`, `API_PREFIX`, `HOST`, `PORT`, `DATABASE_URL`, `SQLITE_BUSY_TIMEOUT_MS`, `SQLITE_WAL_ENABLED` | Defaults to `127.0.0.1:8000` and `backend/data/developerhub.db`. |
| CORS | `CORS_ORIGINS` | Comma-separated or JSON array of browser origins. |
| Media & Worker | `VISION_REVIEW_DATA_DIR`, `VISION_REVIEW_MEDIA_ROOTS`, `MEDIA_STREAM_CHUNK_SIZE`, `MAX_RECORDING_UPLOAD_BYTES`, `WORKER_*` | Defaults to `backend/data/vision_review` and `backend/data/media`. |
| YouTube | `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_CHANNELS_JSON`, `YOUTUBE_PUBLISHING_ENABLED`, `YOUTUBE_UPLOAD_CHUNK_BYTES`, `YOUTUBE_ALLOWED_CHANNEL_KEYS` | Publishing is disabled by default (`false`). Keep OAuth tokens strictly server-side. |
| AI (Ollama) | `AI_ENABLED`, `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`, `AI_REQUEST_TIMEOUT_SECONDS`, `AI_MAX_OUTPUT_TOKENS` | Disabled by default (`false`). Requires an explicit `AI_MODEL`. |
| Vault | `VAULT_MASTER_KEY`, `VAULT_ACTIVE_KEY_ID`, `VAULT_MASTER_KEYS_JSON` | Infrastructure-only 32-byte base64url master key(s). Never store in SQLite. |
| Settings Auth & Guard | `SETTINGS_ADMIN_PASSPHRASE`, `SETTINGS_ALLOWED_HOSTS`, `SETTINGS_ALLOWED_ORIGINS`, `SETTINGS_SESSION_COOKIE_NAME`, `SETTINGS_TLS_PROXY_ENABLED`, `SETTINGS_MIN_PASSPHRASE_LENGTH`, `SETTINGS_LOCKOUT_MAX_ATTEMPTS`, `SETTINGS_LOCKOUT_SECONDS` | `SETTINGS_ADMIN_PASSPHRASE` overrides the database passphrase hash when set. |

See [`backend/README.md`](backend/README.md) for detailed worker, Ollama, and YouTube OAuth scope documentation.

### Frontend (`.env.example`)

Copy root `.env.example` to `.env`. These variables are **server-only** (loaded by Vite config — do not prefix secrets with `VITE_`).

| Variable | Default | Description |
| --- | --- | --- |
| `API_MODE` | `real` | `real` (strict proxy to FastAPI) or `mock` (in-memory preview data). |
| `DEV_PORT` | `5173` (real) / `3000` (mock) | Vite dev/preview port. |
| `ALLOWED_HOSTS` | *(empty -> strict loopback defaults)* | Optional comma-separated host allowlist for Vite DNS rebinding protection. |
| `DEVELOPERHUB_API_URL` | `http://127.0.0.1:8000` | Target backend URL when `API_MODE=real`. |

## Testing & Verification

### Backend

From `backend/` (with `.venv` activated):

```bash
python -m compileall -q app migrations tests
pytest
```

All backend tests use isolated temporary SQLite databases migrated strictly with Alembic and do not require live YouTube, OAuth, or Ollama credentials.

### Frontend

From the repository root (or inside `frontend/`):

```bash
npm run lint     # tsc -b --noEmit
npm test         # node --experimental-strip-types --test dev/dualEnv.test.ts dev/youtubePublishingAndVideoAnalytics.test.ts
npm run build    # tsc -b && vite build
```

## Current Development Status & Limitations

- **Completed through:** Phase 8 (GameCut/CodeAcademy/Calendar/Pipeline/Analytics/YouTube publishing frontend wiring) and Phase 9.1–9.3 (vault crypto core, database schema `0011`, and Settings authentication/security guard).
- **Not yet implemented:** Settings configuration & credential CRUD APIs, browser-based YouTube OAuth callback routes, `RuntimeConfigResolver` and worker vault integration, Ollama SSRF-hardened management & task routing, Settings Centre UI, and the GameCut Games catalogue.
- **Database scope:** Designed as a single-instance local-first SQLite application.
- **Lockfile note:** The repository currently tracks `bun.lock` at the root without a committed `package-lock.json`. Running `npm ci` in CI or locally requires generating and committing `package-lock.json`.

## Security Configuration & Secret Handling

- **Never commit:** `.env` files, `VAULT_MASTER_KEY`, OAuth client secrets or refresh tokens, SQLite database files (`*.db`, `*.db-wal`, `*.db-shm`), media files, or private keys.
- **Back up vault keys separately:** Losing `VAULT_MASTER_KEY` requires re-entering encrypted vault credentials. Do not store the master key in SQLite or Git.
- **Do not expose unauthenticated:** DeveloperHub binds to loopback (`127.0.0.1`) by default. The backend refuses to start on a non-loopback `HOST` unless **both** `SETTINGS_ADMIN_PASSPHRASE` (meeting `SETTINGS_MIN_PASSPHRASE_LENGTH`) and `SETTINGS_TLS_PROXY_ENABLED=true` are configured. CORS and `localhost` binding are not substitutes for authentication.
- **Passphrase recovery:** Setting `SETTINGS_ADMIN_PASSPHRASE` in `backend/.env` overrides any passphrase hash saved in SQLite and temporarily disables first-run setup.
- **Reporting security issues:** Do not open public issues with live credentials, tokens, or private logs. Rotate any accidentally exposed secret immediately and purge it from Git history.

## API Documentation

Additional design and API reference docs live under [`docs/`](docs/):

- `docs/unified-database-architecture.md`
- `docs/gamecut-api.md`
- `docs/gamecut-production-workflow.md`
- `docs/codeacademy-api.md`
- `docs/calendar-api.md`
- `docs/vision-review-api.md`
- `docs/vision-review-contract.md`

## Contributing

1. Branch from `feature/unified-backend-phase-1` (or the current integration branch) and open pull requests targeting `main` only when ready for release.
2. Keep changes focused and avoid unrelated refactors.
3. Never commit secrets, database files, personal hostnames, or local machine paths.
4. Before opening a PR, run the relevant checks locally:
   - Backend: `python -m compileall -q app migrations tests && pytest`
   - Frontend: `npm run lint && npm test && npm run build`
5. Contributions to DeveloperHub are accepted under the repository's `GPL-3.0-or-later` licence.

## Licence

Copyright (C) 2026 DeveloperHub contributors.

DeveloperHub is licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). See the complete, unmodified licence text in [`LICENSE`](LICENSE).

Third-party software dependencies, libraries, fonts, icons, and external assets included or referenced by this project remain governed by their own respective licences and are **not** automatically relicensed under the GPL.
