# DeveloperHub Unified Backend (Phase 1)

Unified FastAPI backend designed to host GameCut, CodeAcademy, and shared DeveloperHub modules on a single SQLite database, a single SQLAlchemy declarative `Base`, and a single Alembic migration history.

## Phase 1 Scope

- FastAPI application factory (`app/main.py`) with CORS allowlist (`http://localhost:5173`, `http://localhost:3000`).
- Environment-driven configuration (`app/core/config.py`, `.env.example`).
- Single SQLAlchemy 2.x `Base` (`app/db/base.py`) with deterministic naming conventions.
- Single SQLite engine and session factory (`app/db/session.py`) targeting `backend/data/developerhub.db` with `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, and `PRAGMA busy_timeout = 5000`.
- Alembic configured against `app.models.Base.metadata` (`alembic.ini`, `migrations/env.py`, `migrations/versions/0001_initial_schema.py`). Schema changes are managed exclusively through Alembic—`Base.metadata.create_all()` is never used.
- `GET /api/health` verifying live database connectivity and SQLite PRAGMAs (`503` on database errors).
- Placeholder module packages under `app/modules/gamecut/`, `app/modules/codeacademy/`, and `app/modules/shared/`.
- Automated pytest suite under `tests/`.

GameCut and CodeAcademy ORM models, services, and API routers are intentionally deferred to Phase 2+.

## Prerequisites

- Python 3.12+

## Setup

From the `backend/` directory:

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

## Database Migrations (Alembic)

Create or migrate `backend/data/developerhub.db`:

```bash
alembic upgrade head
```

Check current revision:

```bash
alembic current
```

Generate a new migration after adding ORM models (and importing them in `app/models/__init__.py`):

```bash
alembic revision --autogenerate -m "describe change"
```

## Running the Backend

```bash
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verify health:

```bash
curl http://127.0.0.1:8000/api/health
```

Interactive OpenAPI docs are available at `http://127.0.0.1:8000/docs`.

## Running Tests

```bash
pytest
```

Tests run against an isolated temporary SQLite database migrated strictly with Alembic (`alembic upgrade head`).

## Configuration Reference

See `.env.example` for all supported environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `APP_NAME` | `DeveloperHub API` | FastAPI application title |
| `APP_ENV` | `development` | `development`, `test`, or `production` |
| `API_PREFIX` | `/api` | Base prefix for all API routes |
| `HOST` | `127.0.0.1` | Bind host |
| `PORT` | `8000` | Bind port |
| `DATABASE_URL` | *(empty -> `backend/data/developerhub.db`)* | SQLAlchemy database URL |
| `SQLITE_BUSY_TIMEOUT_MS` | `5000` | SQLite `busy_timeout` in milliseconds |
| `SQLITE_WAL_ENABLED` | `true` | Enable WAL journal mode for file-based SQLite DBs |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:3000` | Comma-separated or JSON array allowlist |
