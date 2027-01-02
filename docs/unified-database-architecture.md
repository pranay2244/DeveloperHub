# Historical Proposal: Unified SQLite Database Migration Plan

> **Historical design document — not the current architecture or migration instructions.** This proposal predates the unified StudioDeck backend and is retained for context. Its separate-backend assumptions, inferred schema, and `developerhub.db` filename are obsolete. For current architecture and setup, use the [root README](../README.md), `backend/app/`, and the current Alembic migration chain.

> **Audit status (Step 1 gap)**: This workspace contains **only the `DeveloperHub` frontend**. The actual **GameCut (`:8001`, which now also hosts Vision Review)** and **CodeAcademy (`:8000`)** FastAPI backend repositories, SQLAlchemy/ORM models, Alembic migrations, and SQLite database files are **not present in this container**. Every backend table and column below is inferred strictly from the frontend API contracts currently in `/frontend/src/services/apiClient.ts` and `/frontend/src/services/visionReviewApi.ts`, and **must be reconciled against the real backend repos before running any migration or writing central FastAPI models.**

## Target Architecture: Unified SQLite Database

Consolidate GameCut, CodeAcademy, and shared DeveloperHub workspace features into a single SQLite file (e.g. `developerhub.db`) using **table prefixes** for ownership isolation (SQLite does not support PostgreSQL-style schemas inside one file without `ATTACH DATABASE`):

- `workspace_*` — Shared DeveloperHub features (services, calendar, reminders, targets, activity, analytics snapshots).
- `gamecut_*` — Owned by GameCut domain (projects, recordings, vision review candidates/annotations, editing plans).
- `codeacademy_*` — Owned by CodeAcademy domain (topics, content pieces, production runs, workflow stages).

### Required SQLite Pragmas (on every connection)

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

## Proposed Table Boundaries

### Shared Workspace Tables (`workspace_*`)

- `workspace_services(id TEXT PK, display_name TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1)`
- `workspace_calendar_events(id TEXT PK, service_id TEXT NOT NULL REFERENCES workspace_services(id), title TEXT NOT NULL, event_date TEXT NOT NULL, event_time TEXT, event_type TEXT NOT NULL CHECK (event_type IN ('reminder','deadline','target')), completed INTEGER NOT NULL DEFAULT 0, notes TEXT, linked_entity_type TEXT, linked_entity_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
  - Indexes: `(service_id, event_date)`, `(event_date, completed)`
- `workspace_analytics_snapshots(id TEXT PK, service_id TEXT NOT NULL REFERENCES workspace_services(id), period_start TEXT NOT NULL, period_end TEXT NOT NULL, source TEXT NOT NULL, metrics_json TEXT NOT NULL, synced_at TEXT NOT NULL, UNIQUE(service_id, period_start, period_end, source))`
- `workspace_activity_log(id INTEGER PRIMARY KEY AUTOINCREMENT, service_id TEXT NOT NULL REFERENCES workspace_services(id), actor TEXT NOT NULL, event_kind TEXT NOT NULL, summary TEXT NOT NULL, entity_type TEXT, entity_id TEXT, created_at TEXT NOT NULL)`

### GameCut Tables (`gamecut_*`) — *Confirm columns against real backend repo*

- `gamecut_projects(id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT, game_title TEXT, ...)`
- `gamecut_recordings(id INTEGER PRIMARY KEY, filename TEXT NOT NULL, duration_seconds REAL, file_size_bytes INTEGER, availability TEXT, video_json TEXT, hdr_json TEXT, ...)`
- `gamecut_vision_reviews(...)` — Optional future move from JSON file store; see `docs/vision-review-contract.md`.
- `gamecut_editing_plans(...)` — Proposed contract in `docs/vision-review-contract.md`.

### CodeAcademy Tables (`codeacademy_*`) — *Confirm columns against real backend repo*

- `codeacademy_topics(id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT, status TEXT NOT NULL, ...)`
- `codeacademy_content_pieces(id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL REFERENCES codeacademy_topics(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT, content_type TEXT NOT NULL, target_duration_seconds INTEGER, status TEXT NOT NULL, ...)`
- `codeacademy_production_runs(id INTEGER PRIMARY KEY, content_piece_id INTEGER NOT NULL REFERENCES codeacademy_content_pieces(id) ON DELETE CASCADE, run_number INTEGER NOT NULL, status TEXT NOT NULL, ...)`
- `codeacademy_workflow_stages(id INTEGER PRIMARY KEY, production_run_id INTEGER NOT NULL REFERENCES codeacademy_production_runs(id) ON DELETE CASCADE, name TEXT NOT NULL, status TEXT NOT NULL, ...)`

## Audit Checklist Required on Local Mac (Step 1)

Before starting Step 4 (central FastAPI backend) or Step 6 (data migration), collect from the actual backend repositories:

1. **Models & DDL**: Export SQLAlchemy/Pydantic models and Alembic migration history for GameCut and CodeAcademy.
2. **Existing SQLite files**: Inspect exact table names, columns, constraints, indexes, and row counts using `sqlite3 <db> ".schema"` and row-count queries.
3. **Foreign keys & IDs**: Confirm whether existing integer IDs are referenced externally (preserve original IDs per prefixed table to avoid broken links).
4. **Vision Review storage**: Verify exact on-disk annotation JSON format, backup directory path, and media path resolution under GameCut (`:8001`).
5. **Write patterns**: Identify concurrent writers/background workers (ffmpeg/media indexing) to verify SQLite WAL concurrency limits or single-writer routing through the central FastAPI app.

## Phased Non-Destructive Migration Order

1. **Backup**: Copy all existing `.db`, `-wal`, `-shm`, and Vision Review JSON files to a timestamped backup folder and verify checksums.
2. **Create unified DB**: Initialize `developerhub.db` with WAL mode and Alembic migrations covering `workspace_*`, `gamecut_*`, and `codeacademy_*`.
3. **Dry-run ETL import**: Write an idempotent Python import script copying GameCut and CodeAcademy tables (preserving primary keys) and verifying row counts + column checksums without touching source databases.
4. **Central FastAPI cutover**: Mount `/api/workspace`, `/api/gamecut`, `/api/codeacademy`, and `/api/vision-review` routes behind one backend service; preserve existing request/response payloads.
5. **Frontend repository swap**: Switch `calendarRepository.ts` from `localStorage` to `/api/workspace/calendar-events`, and later swap `analyticsRepository.ts` from `analyticsFixtures.json` to `/api/workspace/analytics`.
6. **Verify & retain rollback**: Validate in local Vite `real` mode (port `5173`) and AI Studio `mock` mode (port `3000`); keep original source DBs read-only until confident.
