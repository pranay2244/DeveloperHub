# DeveloperHub Unified Backend

Unified FastAPI backend hosting GameCut, CodeAcademy, Calendar, Pipeline Orchestration, and shared modules on a single SQLite database, a single SQLAlchemy declarative `Base`, and a single Alembic migration history.

## Current Architecture

- FastAPI application factory (`app/main.py`) with configurable CORS allowlist (`http://localhost:5173`, `http://localhost:3000` by default).
- Environment-driven configuration (`app/core/config.py`, `.env.example`).
- Single SQLAlchemy 2.x `Base` (`app/db/base.py`) with deterministic naming conventions.
- Single SQLite engine and session factory (`app/db/session.py`) targeting `backend/data/developerhub.db` with `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, and `PRAGMA busy_timeout = 5000`.
- Alembic configured against `app.models.Base.metadata` (`alembic.ini`, `migrations/env.py`, `migrations/versions/` through `0011_settings_and_credential_vault.py`). Schema changes are managed exclusively through Alembic—`Base.metadata.create_all()` is never used.
- `GET /api/health` verifying live database connectivity and SQLite PRAGMAs (`503` on database errors).
- Domain modules under `app/modules/` (`gamecut`, `codeacademy`, `calendar`, `pipeline`, `shared/analytics`, `shared/settings`).
- Automated pytest suite under `tests/` (uses `httpx2` for Starlette/FastAPI `TestClient`).

## Prerequisites

- Python 3.11+ (3.12 recommended)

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

See `backend/.env.example` for all supported environment variables, including the Vault (`VAULT_*`) and Settings Auth/Security Guard (`SETTINGS_*`) variables added in Phase 9:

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
| `VISION_REVIEW_MEDIA_ROOTS` | *(empty -> `backend/data/media`)* | Comma-separated or JSON array of approved media roots |
| `WORKER_ID` | *(empty -> `<hostname>-<pid>`)* | Optional explicit identifier for a worker process |
| `WORKER_POLL_INTERVAL_SECONDS` | `2.0` | Seconds between database polling cycles (`0.1`–`300`) |
| `WORKER_BATCH_SIZE` | `5` | Maximum jobs claimed per polling cycle (`1`–`100`) |
| `WORKER_STALE_JOB_TIMEOUT_SECONDS` | `600.0` | Seconds before a `running` job is recovered as stale |
| `WORKER_COMMAND_TIMEOUT_SECONDS` | `120.0` | Per-command timeout for `ffprobe`/`ffmpeg` (`1`–`3600`) |
| `AI_ENABLED` | `false` | Enable server-side AI-assisted worker jobs (`false` fails closed with HTTP `503`) |
| `AI_PROVIDER` | `ollama` | AI provider name (currently `ollama`) |
| `AI_BASE_URL` | `http://127.0.0.1:11434` | Native Ollama HTTP base URL (server-side only; never returned to clients) |
| `AI_MODEL` | *(empty — required)* | Explicit Ollama model tag (e.g. `qwen2.5:7b-instruct`); never auto-selected |
| `AI_API_KEY` | *(empty)* | Optional bearer token for proxied Ollama endpoints (never logged or returned) |
| `AI_REQUEST_TIMEOUT_SECONDS` | `60.0` | HTTP timeout for AI provider requests (`1`–`600`) |
| `AI_MAX_INPUT_CHARS` | `24000` | Maximum prompt size sent to the AI model before trimming/failing |
| `AI_MAX_OUTPUT_TOKENS` | `2048` | Maximum tokens requested from the model (`num_predict`) |
| `AI_MAX_COST_PER_JOB_USD` | `0.0` | Per-job cost cap (local Ollama defaults to `0.0`) |
| `AI_MAX_PROPOSED_EDITS` | `25` | Maximum AI-proposed edits accepted per plan (`1`–`50`) |
| `YOUTUBE_PUBLISHING_ENABLED` | `false` | Publishing kill switch (separate from read-only Analytics; disabled by default) |
| `YOUTUBE_UPLOAD_CHUNK_BYTES` | `8388608` | Resumable upload chunk size in bytes (default `8 MiB`; must be an exact multiple of `262144` / `256 KiB`, range `256 KiB`–`128 MiB`) |
| `YOUTUBE_UPLOAD_TIMEOUT_SECONDS` | `120.0` | Per-request timeout for YouTube upload initiation, chunk, and thumbnail calls (`5`–`3600`) |
| `YOUTUBE_ALLOWED_CHANNEL_KEYS` | *(empty)* | Optional comma-separated or JSON array allowlist of `channel_key` values permitted to publish |

## GameCut Background Worker

The GameCut worker (`app.modules.gamecut.worker`) runs as a standalone process separate from FastAPI. It polls the existing `gamecut_production_jobs` table directly (no Redis, Celery, or extra database migrations required) and is never started automatically when FastAPI boots.

### Prerequisites

- `ffmpeg` and `ffprobe` available on `PATH` for the `thumbnail` and `probe` handlers.
- Local Ollama server running (with an explicitly pulled model) if using the `plan` AI handler.
- Database migrated to `head` (`alembic upgrade head`).
- Target media files located under an approved directory configured via `VISION_REVIEW_MEDIA_ROOTS` (defaults to `backend/data/media`).

### Starting and Stopping

From the `backend/` directory:

```bash
# Continuous polling loop (stops cleanly on Ctrl+C / SIGTERM after finishing the current job)
python -m app.modules.gamecut.worker

# Run a single recovery, claim, and execute cycle then exit
python -m app.modules.gamecut.worker --once

# Override defaults via CLI flags
python -m app.modules.gamecut.worker \
  --worker-id worker-local-1 \
  --poll-interval 1.0 \
  --batch-size 4 \
  --stale-timeout 300 \
  --command-timeout 90 \
  --log-level INFO
```

Send `SIGINT` (`Ctrl+C`) or `SIGTERM` to shut down gracefully. The worker finishes its active job and disposes the SQLAlchemy engine before exiting.

### Supported Handlers

| `job_type` | Binary / Service | Purpose | Key `payload_json` fields |
| --- | --- | --- | --- |
| `probe` | `ffprobe` | Inspects media container/streams and stores structured metadata in `result_json`. | `recording_id` or `relative_path`, optional `storage_volume_id`, `timeout_seconds` |
| `thumbnail` | `ffmpeg` | Extracts one frame inside approved media roots (no traversal or accidental overwrite) and registers a `ChannelAsset` with SHA-256 and byte size. | `recording_id` or `relative_path`, optional `output_path`, `storage_volume_id`, `output_storage_volume_id`, `timestamp_seconds`, `width`, `height`, `quality` (`2`–`31`), `overwrite`, `is_primary`, `platform`, `label`, `timeout_seconds` |
| `plan` | Ollama (`/api/chat`) | Generates a draft `AnalysisPlan(mode="ai_generate")` and pending `VisionReviewProposedEdit` proposals with one hash-chained revision. Never approves edits, renders, or publishes. | `recording_id`, optional `content_piece_id`, `production_run_id`, `workflow_instance_id`, `stage_instance_id`, `vision_review_id`, `instructions`, `target_duration_seconds`, `max_output_tokens`, `input_snapshot_sha256` |

Any other `job_type` fails immediately as non-retryable with error code `unsupported_job_type` and is recorded in `gamecut_production_job_attempts`.

All subprocess calls use explicit argument arrays (`shell=False`), enforce `WORKER_COMMAND_TIMEOUT_SECONDS`, validate input/output paths against approved media roots, and capture exit codes, durations, and truncated stderr.

### Claiming, Retries, and Stale Recovery

- **Safe claiming:** Workers claim queued jobs with an atomic conditional `UPDATE ... WHERE status = 'queued'` (plus `FOR UPDATE SKIP LOCKED` on PostgreSQL) and create a corresponding `gamecut_production_job_attempts` row with `attempt_number`, `worker_id`, timestamps, status, error details, and metrics.
- **Retries:** Retryable failures (e.g., command timeouts, transient execution errors, AI timeouts/connection errors/429/5xx) re-queue the job until `attempts_used >= max_attempts`, after which the job is marked `failed`. Non-retryable errors (e.g., `unsupported_job_type`, invalid payload, path traversal, `output_exists`, `ai_not_configured`, `ai_model_not_found`, `ai_invalid_output`, `ai_budget_exceeded`) fail immediately.
- **Stale recovery:** At the start of each poll cycle, `running` jobs whose latest attempt (or `job.started_at`) exceeds `WORKER_STALE_JOB_TIMEOUT_SECONDS` are marked `timed_out` (`worker_stale_timeout`) and either re-queued (if below `max_attempts`) or marked `failed` (if exhausted).
- **Idempotency (`thumbnail` & `plan`):** If `output_path` already exists with a matching `ChannelAsset` and `overwrite` is `false`, `thumbnail` skips re-running FFmpeg and returns the existing asset metadata. For `plan`, if an `AnalysisPlan` already exists for `source_job_id`, retries reuse it without calling Ollama again or duplicating proposed edits/revisions.

### Ollama AI-Assisted Editing Plan Setup

1. Install Ollama locally and pull an instruction-following model that supports structured JSON output:

```bash
ollama serve
ollama pull qwen2.5:7b-instruct
```

2. Configure `backend/.env` (AI stays disabled by default until explicitly enabled with a model):

```env
AI_ENABLED=true
AI_PROVIDER=ollama
AI_BASE_URL=http://127.0.0.1:11434
AI_MODEL=qwen2.5:7b-instruct
AI_REQUEST_TIMEOUT_SECONDS=60
AI_MAX_INPUT_CHARS=24000
AI_MAX_OUTPUT_TOKENS=2048
AI_MAX_COST_PER_JOB_USD=0.0
AI_MAX_PROPOSED_EDITS=25
```

3. Queue an AI editing-plan job for an initiated pipeline run (requires an attached project recording and, if `stage_instance_id` is supplied, an `ai_assisted` stage):

```bash
curl -X POST http://127.0.0.1:8000/api/pipeline/runs/1/ai-plan \
  -H "Content-Type: application/json" \
  -d '{
    "stage_instance_id": 1,
    "instructions": "Prioritize high-energy gameplay moments and trim dead air.",
    "target_duration_seconds": 300,
    "max_attempts": 3
  }'
```

4. Execute one worker pass (no inference runs inside FastAPI request handlers):

```bash
python -m app.modules.gamecut.worker --once
```

Generated proposals remain `pending` on the linked Vision Review (`lifecycle_status="in_review"`), and any `requires_approval` stage moves to `awaiting_approval` until a human reviews and approves them.

### Safe Local Example

1. Place a sample video at `backend/data/media/samples/demo.mp4`.
2. Queue a `probe` job against an existing `production_id` (replace `1` with your production ID):

```bash
curl -X POST http://127.0.0.1:8000/api/gamecut/productions/1/jobs \
  -H "Content-Type: application/json" \
  -d '{
    "job_key": "probe-demo-1",
    "job_type": "probe",
    "max_attempts": 2,
    "payload_json": { "relative_path": "samples/demo.mp4" }
  }'
```

3. Run one worker cycle and inspect the persisted result and attempt history:

```bash
python -m app.modules.gamecut.worker --once
```

## YouTube Publishing Prerequisites (Step 8.1)

YouTube publishing remains disabled by default (`YOUTUBE_PUBLISHING_ENABLED=false`) and is separate from read-only YouTube Analytics. Existing Analytics refresh tokens configured with only `yt-analytics.readonly` will fail closed with `missing_upload_scope` or `missing_video_read_scope` when used for publishing or video status checks.

### Required OAuth 2.0 Scopes

| Operation | Accepted Google Scopes | Minimal Recommended Scope |
| --- | --- | --- |
| Upload video (`videos.insert`) | `youtube.upload`, `youtube.force-ssl`, `youtube`, `youtubepartner` | `https://www.googleapis.com/auth/youtube.upload` |
| Set custom thumbnail (`thumbnails.set`) | `youtube.upload`, `youtube.force-ssl`, `youtube`, `youtubepartner` | `https://www.googleapis.com/auth/youtube.upload` |
| Read video status/processing/details (`videos.list`) | `youtube.readonly`, `youtube.force-ssl`, `youtube`, `youtubepartner` | `https://www.googleapis.com/auth/youtube.readonly` |
| Channel analytics reports (`reports.query`) | `yt-analytics.readonly` | `https://www.googleapis.com/auth/yt-analytics.readonly` |

> **Important:** `youtube.upload` alone is **not** sufficient for `videos.list`. Request the minimal combined scope set (`youtube.upload`, `youtube.readonly`, `yt-analytics.readonly`) instead of broader `youtube` or `youtube.force-ssl` scopes that grant delete/edit access.

### Re-consenting Existing Read-Only Refresh Tokens

1. In Google Cloud Console, ensure the YouTube Data API v3 (and YouTube Analytics API) are enabled for your OAuth client project, and add the target Google account as a test user if the consent screen is in Testing mode.
2. Run a one-time OAuth 2.0 authorization code flow with `access_type=offline`, `prompt=consent`, and the combined scope string:
   ```text
   https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly
   ```
3. Exchange the authorization code for a new `refresh_token` and update that channel's entry in `YOUTUBE_CHANNELS_JSON` (never commit tokens or expose them to browser clients).
4. Set `YOUTUBE_PUBLISHING_ENABLED=true` and optionally restrict target channels with `YOUTUBE_ALLOWED_CHANNEL_KEYS` (for example, `gamecut-main`).
5. Verify granted capabilities server-side with `GoogleYouTubeApiClient.inspect_token_capabilities(refresh_token)` (returns boolean capability flags without exposing token values).
