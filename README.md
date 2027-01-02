<!-- SPDX-License-Identifier: GPL-3.0 -->

# StudioDeck

StudioDeck is a local-first workspace for managing gameplay media and video production with **GameCut**, alongside content planning and production workflows with **CodeAcademy**. It brings both modules, Vision Review, publishing, analytics, pipeline orchestration, and a shared calendar into one browser application backed by one FastAPI service and one SQLite database.

> **Project status:** Under active development. The repository's default branch is `main`. Features and APIs continue to evolve; see the implementation and API references linked below for current contracts.

## What StudioDeck includes

### GameCut

- Recording library and ingestion, including source-file references, relinking, replacement, metadata, and fingerprinting workflows.
- Storage-volume registration and discovery for media held on local or mounted storage.
- Projects, a managed Games catalogue, deliverables, productions, and production-job history.
- Persistent game-cover image handling for uploaded images and imported external image URLs, including optimised managed renditions.
- Vision Review for candidate clips, annotations, immutable revision history, media streaming, and review decisions.
- AI-assisted editing-plan generation through a separately configured local Ollama service.
- Background processing for media probing, thumbnails, rendering, AI plans, and publishing-related jobs.
- YouTube publishing and cached channel/video analytics.

### CodeAcademy

- Topic and content-piece management.
- Production runs and reusable workflow templates.
- Workflow instances, stage dependencies, status transitions, and activity history.

### Shared workspace

- Unified navigation and workspace overview.
- Calendar events shared across modules.
- Pipeline links between CodeAcademy production runs and GameCut deliverables.
- Shared FastAPI API, SQLAlchemy model registry, SQLite database, and Alembic migration history.
- Settings and security foundation, including admin authentication, a credential-vault cryptography layer, and request security controls.

## Architecture

| Component | Implementation | Local default |
| --- | --- | --- |
| Browser frontend | React 19, TypeScript, Vite 8, Lucide React | `http://127.0.0.1:5173` |
| Unified API | FastAPI, Pydantic, SQLAlchemy 2.x | `http://127.0.0.1:8000` |
| Database | SQLite, WAL, foreign keys, Alembic migrations | `backend/data/studiodeck.db` |
| GameCut worker | Python worker; can run embedded in the API process or as a separate process | Disabled by default when embedded |
| Local AI provider | Ollama native HTTP API | `http://127.0.0.1:11434` |

The backend domain packages live under `backend/app/modules/`. GameCut, CodeAcademy, Calendar, Pipeline, and shared Analytics/Settings use the same SQLAlchemy `Base` and database. The frontend is a single Vite application under `frontend/`.

### How the frontend connects to the backend

The frontend's Vite configuration loads server-side environment variables from the repository root and the `frontend/` directory. In real mode, Vite proxies every browser request under `/api/*` to the **single unified FastAPI backend**. It preserves the request path; it does not route GameCut and CodeAcademy to separate backend servers.

The proxy target is configured by:

- **`STUDIODECK_API_URL`** — canonical optional Vite-side backend base URL. It is read in `frontend/dev/apiConfig.ts` by `buildRealProxyConfig()` and used as the target for the Vite `/api` proxy.
- **Legacy fallback:** `DEVELOPERHUB_API_URL` remains supported for existing environment files. If both variables contain non-empty values, `STUDIODECK_API_URL` wins; if it is unset or blank, the legacy value is used.
- **Default:** `http://127.0.0.1:8000`, defined by `DEFAULT_STUDIODECK_API_URL` in that same file.
- **Example:** `STUDIODECK_API_URL=http://127.0.0.1:8000`.
- It is **not** a FastAPI setting, does not configure the backend bind address, and is not a `VITE_` variable exposed to browser JavaScript. It is consumed by the Vite development/preview server.
- The older `GAMECUT_API_URL` and `CODEACADEMY_API_URL` variables do not configure separate services in the current unified proxy implementation. The proxy creates one `/api` rule and ignores those legacy values.

The frontend mode is selected with `API_MODE`:

- `real` (default): proxies `/api/*` to the unified FastAPI backend. It does not silently fall back to mock data if the backend is unavailable.
- `mock`: registers the in-memory mock API plugin and does not proxy to the backend. Use this for isolated UI development.

## Requirements

- **Python:** 3.11 or newer; Python 3.12 is recommended.
- **Node.js:** Node 22 LTS is recommended for the frontend test runner.
- **SQLite:** provided by Python; no separate database server is required.
- **Optional media tools:** `ffmpeg` and `ffprobe` on `PATH` for the corresponding GameCut worker handlers.
- **Optional AI service:** Ollama, plus an explicitly pulled model, for AI-assisted editing-plan jobs.
- **Optional YouTube integration:** Google Cloud OAuth 2.0 credentials and enabled YouTube Data API v3 / YouTube Analytics API for the operations you intend to use.

## Local development

### 1. Configure the frontend environment

From the repository root:

```bash
cp .env.example .env
```

The root `.env.example` is a variable-name template. Add or uncomment values in your untracked `.env` as needed. For a local unified backend, the proxy target can be left at its built-in default, or set explicitly:

```env
API_MODE=real
DEV_PORT=5173
STUDIODECK_API_URL=http://127.0.0.1:8000
```

The frontend also loads a `frontend/.env` file if you prefer to keep frontend-only settings there. Do not put secrets in variables that are bundled into client code; the Vite configuration reads these settings server-side.

### 2. Set up the backend

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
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

### 3. Initialise or upgrade the database

Run from `backend/` with the virtual environment active:

```bash
alembic upgrade head
alembic current
```

Schema changes are managed through Alembic. The current migration chain in this repository runs through `0018_studiodeck_calendar_service`. Do not use `Base.metadata.create_all()` as a substitute for migrations.

By default, the database is created at `backend/data/studiodeck.db`. Override it with `DATABASE_URL` in `backend/.env` if required.

To test migrations against a disposable database:

```bash
DATABASE_URL="sqlite:////tmp/studiodeck_check.db" alembic upgrade head
DATABASE_URL="sqlite:////tmp/studiodeck_check.db" alembic downgrade -1
DATABASE_URL="sqlite:////tmp/studiodeck_check.db" alembic upgrade head
rm -f /tmp/studiodeck_check.db /tmp/studiodeck_check.db-wal /tmp/studiodeck_check.db-shm
```

### 4. Start the backend

From `backend/`:

```bash
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Useful endpoints:

- Health: `http://127.0.0.1:8000/api/health`
- Interactive OpenAPI documentation: `http://127.0.0.1:8000/docs`

### 5. Start the frontend

In a second terminal, from the repository root:

```bash
cd frontend
npm ci
npm run dev:local
```

Open `http://127.0.0.1:5173`. The `dev:local` script selects real API mode and port 5173.

For a frontend-only mock preview (no backend required):

```bash
cd frontend
npm run dev:mock
```

This selects mock mode on port 3000. Mock data is isolated from the real backend and database.

### 6. GameCut worker

The worker can be run in either of two deployment styles:

**Embedded worker:** Set `GAMECUT_WORKER_ENABLED=true` in `backend/.env` to start one managed worker thread as part of the FastAPI application's lifespan. It is disabled by default. Do not enable an embedded worker on every API replica in a multi-replica deployment.

**Separate worker process:** Leave the embedded worker disabled and run the worker CLI from `backend/`:

```bash
python -m app.modules.gamecut.worker --once
python -m app.modules.gamecut.worker
```

The first command performs one polling cycle; the second runs continuously until stopped. Configure the worker's polling, batch, stale-job, and command timeout values with the `WORKER_*` settings. Install `ffmpeg` and `ffprobe` for the media handlers. AI plan jobs additionally require an enabled and reachable Ollama service and a configured model.

## Environment configuration

There are two separate environment files:

- **Root `.env`:** frontend/Vite server settings such as `API_MODE`, `DEV_PORT`, `DEV_HOST`, `ALLOWED_HOSTS`, and `STUDIODECK_API_URL` (with `DEVELOPERHUB_API_URL` supported as a legacy fallback).
- **`backend/.env`:** FastAPI, database, media, worker, AI, YouTube, vault, and Settings security configuration.

The root and backend `.env.example` files are templates, not a guarantee that every variable has a non-empty value in the template. Defaults are defined in the Vite configuration and backend settings class.

### Frontend/Vite variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `API_MODE` | `real` | `real` proxies to FastAPI; `mock` uses the in-memory mock API. |
| `DEV_PORT` | `5173` in real mode; `3000` in mock mode | Vite dev and preview port. |
| `DEV_HOST` | `0.0.0.0` | Network interface on which Vite listens. |
| `STUDIODECK_API_URL` | `http://127.0.0.1:8000` | Canonical unified FastAPI proxy target in real mode; `DEVELOPERHUB_API_URL` is a legacy fallback. |
| `ALLOWED_HOSTS` | Vite strict defaults | Optional comma-separated Vite host allowlist for LAN/mDNS hostnames. |

For LAN or mDNS access, add the exact hostname to `ALLOWED_HOSTS` in the root or frontend `.env`, for example:

```env
ALLOWED_HOSTS=pranays-mac-mini.local
```

Keep host validation enabled. Do not set `ALLOWED_HOSTS=true` as a general workaround.

### Backend variables

The main backend settings are grouped below. The complete list of supported variables and their defaults is defined in `backend/app/core/config.py`; see `backend/.env.example` for the configuration template.

| Area | Variables | Notes |
| --- | --- | --- |
| Application/server | `APP_NAME`, `APP_ENV`, `API_PREFIX`, `HOST`, `PORT` | Defaults to StudioDeck API, development, `/api`, `127.0.0.1:8000`. |
| Database | `DATABASE_URL`, `SQLITE_BUSY_TIMEOUT_MS`, `SQLITE_WAL_ENABLED` | Defaults to `backend/data/studiodeck.db`, 5000 ms busy timeout, WAL enabled. |
| Browser CORS | `CORS_ORIGINS` | Comma-separated values or a JSON array; defaults to localhost ports 5173 and 3000. |
| Recording/media | `VISION_REVIEW_DATA_DIR`, `VISION_REVIEW_MEDIA_ROOTS`, `MEDIA_STREAM_CHUNK_SIZE`, `MAX_RECORDING_UPLOAD_BYTES` | Controls review data, approved media roots, streaming chunks, and upload limit. |
| Game images/workspace | `GAME_IMAGES_STORAGE_DIR`, `GAME_IMAGE_*`, `MAX_GAME_IMAGE_UPLOAD_BYTES`, `EDITING_WORKSPACE_DIR`, `THUMBNAILS_CACHE_DIR` | Managed image storage/optimisation, editing staging, and thumbnail cache. |
| Worker | `GAMECUT_WORKER_ENABLED`, `WORKER_ID`, `WORKER_POLL_INTERVAL_SECONDS`, `WORKER_BATCH_SIZE`, `WORKER_STALE_JOB_TIMEOUT_SECONDS`, `WORKER_COMMAND_TIMEOUT_SECONDS` | Controls embedded worker and worker execution. |
| AI/Ollama | `AI_ENABLED`, `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`, `AI_REQUEST_TIMEOUT_SECONDS`, `AI_MAX_INPUT_CHARS`, `AI_MAX_OUTPUT_TOKENS`, `AI_MAX_COST_PER_JOB_USD`, `AI_MAX_PROPOSED_EDITS` | Disabled by default; provider currently supports Ollama. Set an explicit model before enabling. |
| YouTube | `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_CHANNELS_JSON`, `YOUTUBE_PUBLISHING_ENABLED`, `YOUTUBE_UPLOAD_CHUNK_BYTES`, `YOUTUBE_UPLOAD_TIMEOUT_SECONDS`, `YOUTUBE_ALLOWED_CHANNEL_KEYS`, `YOUTUBE_ANALYTICS_CACHE_TTL_SECONDS`, `YOUTUBE_API_TIMEOUT_SECONDS` | Optional server-side credentials and channel configuration. Publishing is disabled by default. |
| Credential vault | `VAULT_MASTER_KEY`, `VAULT_ACTIVE_KEY_ID`, `VAULT_MASTER_KEYS_JSON` | Infrastructure-only encryption key material; back up securely and never commit. |
| Settings security | `SETTINGS_ADMIN_PASSPHRASE`, `SETTINGS_ALLOWED_HOSTS`, `SETTINGS_ALLOWED_ORIGINS`, `SETTINGS_SESSION_COOKIE_NAME`, `SETTINGS_TLS_PROXY_ENABLED`, `SETTINGS_MIN_PASSPHRASE_LENGTH`, `SETTINGS_LOCKOUT_MAX_ATTEMPTS`, `SETTINGS_LOCKOUT_SECONDS` | Admin authentication, cookie, allowlists, TLS proxy, and lockout controls. |

### Optional Ollama configuration

AI assistance is disabled by default. To enable the local Ollama provider, start Ollama, pull a model, and configure the backend:

```bash
ollama serve
ollama pull qwen2.5:7b-instruct
```

In `backend/.env`:

```env
AI_ENABLED=true
AI_PROVIDER=ollama
AI_BASE_URL=http://127.0.0.1:11434
AI_MODEL=qwen2.5:7b-instruct
```

Keep the model explicit. Do not expose `AI_API_KEY` or internal provider settings to browser clients.

### YouTube configuration

YouTube Analytics and publishing use server-side OAuth configuration. Keep client secrets and refresh tokens in `backend/.env` or a properly secured deployment secret store, never in the frontend. Publishing remains disabled until `YOUTUBE_PUBLISHING_ENABLED=true` is explicitly set. Existing OAuth grants must include the scopes required by the operation (upload, video read/status, and Analytics); consult Google's current API documentation when configuring consent.

## Data and media storage

StudioDeck stores application data separately from the original gameplay media:

- SQLite database: `backend/data/studiodeck.db` by default.
- Vision Review annotations, snapshots, and backups: `backend/data/vision_review` by default.
- Approved media roots: `backend/data/media` by default, configurable with `VISION_REVIEW_MEDIA_ROOTS`.
- Managed game images: by default under the primary media root's `game_images` directory; can be overridden with `GAME_IMAGES_STORAGE_DIR`.
- Editing staging and generated thumbnail cache: `backend/data/editing_workspace` and `backend/data/thumbnails` by default, independently configurable.

Recording registration and source referencing are designed to work with media stored on existing volumes. Do not copy large original video libraries into the Git repository. Keep source media in its own storage location and configure approved media roots/volumes accordingly. Back up the SQLite database and application-managed data directories; back up vault master keys separately.

## Testing and verification

### Backend

From `backend/` with the virtual environment active:

```bash
python -m compileall -q app migrations tests
pytest
```

Backend tests use isolated test databases and cover API, model, migration, worker, security, and integration-contract behaviour. External services and credentials are not needed for the ordinary test suite unless a test explicitly states otherwise.

### Frontend

From `frontend/`:

```bash
npm run lint
npm test
npm run build
```

- `lint` runs the TypeScript project checks.
- `test` uses Node's built-in test runner.
- `build` type-checks and creates the Vite production build.

## Security and operational notes

- Never commit `.env` files, OAuth client secrets, refresh tokens, vault keys, private keys, SQLite database files, WAL/SHM files, or private media.
- Keep `VAULT_MASTER_KEY` outside SQLite and Git. Losing the key can make vault-encrypted credentials unrecoverable; maintain a secure backup and rotation procedure.
- The backend binds to loopback by default. The security guard refuses unsafe non-loopback binds unless the required admin passphrase and trusted TLS-terminating proxy configuration are provided. Do not treat CORS or host allowlists as authentication.
- Settings uses an admin passphrase setup/login flow and session protections. Configure `SETTINGS_ADMIN_PASSPHRASE` only when you intend to use the environment override/recovery mechanism.
- Vision Review media access is constrained to configured media roots and supports bounded streaming/range requests. Keep those roots narrow and trusted.
- Keep the Vite host allowlist strict. Add explicit LAN/mDNS hostnames rather than disabling host validation.
- Do not publish security reports containing credentials, tokens, or private logs. Rotate any accidentally exposed secret and remove it from repository history.

## API and design references

The `docs/` directory contains API and architecture references:

- [Unified database architecture](docs/unified-database-architecture.md)
- [GameCut API](docs/gamecut-api.md)
- [GameCut production workflow](docs/gamecut-production-workflow.md)
- [CodeAcademy API](docs/codeacademy-api.md)
- [Calendar API](docs/calendar-api.md)
- [Vision Review API](docs/vision-review-api.md)
- [Vision Review contract](docs/vision-review-contract.md)

Some design documents may describe earlier architectural stages. For behaviour that differs, treat the current backend implementation and its tests as authoritative.

## Contributing

1. Fork the repository or create a focused branch from the current `main`.
2. Keep changes scoped and avoid unrelated refactors.
3. Add or update tests for changed behaviour.
4. Run the backend and frontend checks relevant to your changes before opening a pull request.
5. Never commit secrets, database files, personal hostnames, machine-specific paths, or original media assets.
6. Contributions to StudioDeck are accepted under the repository's `GPL-3.0` licence.

## Licence and attribution

Copyright (C) 2027 Pranay Kumar.

Pranay Kumar is the original author of StudioDeck. See [NOTICE](NOTICE) for author attribution and profile information.

StudioDeck is licensed under the **GNU General Public License version 3 only** (`GPL-3.0`). See [LICENSE](LICENSE) for the licence text. Third-party dependencies and assets remain subject to their respective licences.
