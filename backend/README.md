<!-- SPDX-License-Identifier: GPL-3.0 -->

# StudioDeck Backend

The unified FastAPI backend for StudioDeck. It hosts the GameCut, CodeAcademy, Calendar, Pipeline, Analytics, and Settings modules behind one API and one SQLAlchemy/Alembic-managed SQLite database.

For the complete project overview, frontend setup, environment reference, data-storage guidance, and security notes, see the [root README](../README.md).

## Architecture

- FastAPI application factory in `app/main.py`.
- Environment-driven configuration in `app/core/config.py`.
- Shared SQLAlchemy 2.x declarative `Base` and session/engine in `app/db/`.
- Domain modules in `app/modules/`.
- API routes mounted under `/api` by default.
- Alembic migrations in `migrations/versions/`; the current migration head is the repository's latest revision (currently `0018_studiodeck_calendar_service`).
- SQLite database defaults to `backend/data/studiodeck.db`.

The schema is managed through Alembic. Do not use `Base.metadata.create_all()` as a replacement for migrations.

## Requirements

- Python 3.11 or newer (Python 3.12 recommended).
- SQLite, provided by Python.
- Optional: `ffmpeg` and `ffprobe` for GameCut media jobs.
- Optional: Ollama and an explicitly pulled model for AI-assisted editing-plan jobs.

## Setup

Run from the repository root:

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

## Database migrations

From `backend/` with the virtual environment active:

```bash
alembic upgrade head
alembic current
```

The default database path is `backend/data/studiodeck.db`. Set `DATABASE_URL` in `backend/.env` to override it.

To check migrations against a disposable SQLite database:

```bash
DATABASE_URL="sqlite:////tmp/studiodeck_check.db" alembic upgrade head
DATABASE_URL="sqlite:////tmp/studiodeck_check.db" alembic downgrade -1
DATABASE_URL="sqlite:////tmp/studiodeck_check.db" alembic upgrade head
rm -f /tmp/studiodeck_check.db /tmp/studiodeck_check.db-wal /tmp/studiodeck_check.db-shm
```

## Run the API

```bash
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- Health: [http://127.0.0.1:8000/api/health](http://127.0.0.1:8000/api/health)
- OpenAPI docs: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

The backend binds to loopback by default. Its Settings security guard validates unsafe external binds; do not bypass that guard or treat CORS as authentication.

## GameCut background worker

The worker can run in either of two modes:

**Embedded in the API process**

Set `GAMECUT_WORKER_ENABLED=true` in `backend/.env`. FastAPI's lifespan starts one managed worker thread, sharing the API process's database engine. This is disabled by default. Do not enable an embedded worker on every API replica in a multi-replica deployment.

**Separate process**

Leave the embedded worker disabled and run from `backend/`:

```bash
python -m app.modules.gamecut.worker --once
python -m app.modules.gamecut.worker
```

The first command performs one polling cycle; the second runs continuously until stopped. Worker polling, batch size, stale-job recovery, and command timeouts are configured with the `WORKER_*` settings.

The `probe` and `thumbnail` handlers require `ffprobe` and `ffmpeg` on `PATH`. AI plan jobs additionally require an enabled, reachable Ollama service and an explicitly configured model. See the root README for the AI and YouTube configuration overview.

## Configuration

Copy `.env.example` to `.env`. The complete environment template is in this directory, and defaults/validation are defined in `app/core/config.py`.

Important settings include:

| Area | Variables |
| --- | --- |
| API | `APP_NAME`, `APP_ENV`, `API_PREFIX`, `HOST`, `PORT`, `CORS_ORIGINS` |
| Database | `DATABASE_URL`, `SQLITE_BUSY_TIMEOUT_MS`, `SQLITE_WAL_ENABLED` |
| Media and images | `VISION_REVIEW_DATA_DIR`, `VISION_REVIEW_MEDIA_ROOTS`, `MEDIA_STREAM_CHUNK_SIZE`, `MAX_RECORDING_UPLOAD_BYTES`, `GAME_IMAGES_STORAGE_DIR`, `GAME_IMAGE_*` |
| Worker | `GAMECUT_WORKER_ENABLED`, `WORKER_ID`, `WORKER_POLL_INTERVAL_SECONDS`, `WORKER_BATCH_SIZE`, `WORKER_STALE_JOB_TIMEOUT_SECONDS`, `WORKER_COMMAND_TIMEOUT_SECONDS` |
| AI | `AI_ENABLED`, `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`, `AI_*` |
| YouTube | `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_CHANNELS_JSON`, `YOUTUBE_PUBLISHING_ENABLED`, `YOUTUBE_*_TIMEOUT_SECONDS`, `YOUTUBE_ALLOWED_CHANNEL_KEYS` |
| Vault | `VAULT_MASTER_KEY`, `VAULT_ACTIVE_KEY_ID`, `VAULT_MASTER_KEYS_JSON` |
| Settings security | `SETTINGS_ADMIN_PASSPHRASE`, `SETTINGS_ALLOWED_HOSTS`, `SETTINGS_ALLOWED_ORIGINS`, `SETTINGS_SESSION_COOKIE_NAME`, `SETTINGS_TLS_PROXY_ENABLED`, `SETTINGS_MIN_PASSPHRASE_LENGTH`, `SETTINGS_LOCKOUT_MAX_ATTEMPTS`, `SETTINGS_LOCKOUT_SECONDS` |

Never commit real secrets, refresh tokens, vault keys, database files, or private media. Keep the vault master key outside SQLite and back it up separately.

## Tests

From `backend/`:

```bash
python -m compileall -q app migrations tests
pytest
```

Tests use isolated databases and exercise the API, models, migrations, workers, and security controls.

## Licence

StudioDeck is licensed under GPL-3.0 only. See the repository-root [LICENSE](../LICENSE) and [NOTICE](../NOTICE).
