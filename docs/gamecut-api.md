# GameCut Unified API Reference (Phase 3)

Base prefix: **`/api/gamecut`** (hosted inside the unified DeveloperHub FastAPI backend).

All list endpoints return a consistent paginated envelope:

```json
{
  "items": [],
  "total": 0,
  "limit": 50,
  "offset": 0
}
```

Pagination query parameters: `limit` (`1..200`, default `50`) and `offset` (`>= 0`, default `0`).
Sorting query parameters: `sort_by` (endpoint-specific allowlist) and `sort_dir` (`asc` or `desc`).

## Error Format

GameCut service errors return consistent JSON payloads:

```json
{
  "code": "not_found | conflict | validation_error",
  "detail": "Human-readable description"
}
```

- `404 Not Found` — Requested record or referenced parent foreign key does not exist.
- `409 Conflict` — Unique constraint or duplicate association violation.
- `422 Unprocessable Entity` — Request schema validation failure, unsupported `sort_by`, explicit `null` on a required field during `PATCH`, cross-project deliverable reference, or job attempt exceeding `max_attempts`.

Request/response payloads are validated and serialized with Pydantic v2 schemas; SQLAlchemy ORM objects are never exposed directly.

## Important Safety & Domain Guarantees

- **Storage volumes (`mount_verified: false`)**: Registering a volume does not probe the filesystem or assume it is mounted. `StorageVolumeCreate` defaults `is_online` to `false`.
- **Recordings (`file_verified: false`)**: Registering a recording stores metadata only and does not claim physical media exists on disk. `RecordingCreate` defaults `availability` to `pending_ingest`.
- **Multiple deliverables per project**: `Deliverable.project_id` is **not** unique. A single project supports multiple independently managed deliverables (e.g., one `full_video` and multiple `short`s).
- **No execution side effects**: Production, job, and attempt endpoints track pipeline state only. No FFmpeg, AI analysis, transcription, Vision Review, or YouTube publishing executes inside API handlers.

---

## Endpoints

### Games (`/api/gamecut/games`)

| Method | Path | Status | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/gamecut/games` | `201` / `409` | Create a game (`slug`, `title`, optional `platform`, `genre`, `developer`, `release_year`, `description`, `default_tags`) |
| `GET` | `/api/gamecut/games` | `200` | List games (filters: `search`, `platform`, `genre`; sort: `id`, `slug`, `title`, `release_year`, `created_at`) |
| `GET` | `/api/gamecut/games/{game_id}` | `200` / `404` | Retrieve a game |
| `PATCH` | `/api/gamecut/games/{game_id}` | `200` / `404` / `409` / `422` | Partially update a game |
| `DELETE` | `/api/gamecut/games/{game_id}` | `204` / `404` | Delete a game (`SET NULL` on linked recordings/projects) |

### Storage Volumes (`/api/gamecut/storage-volumes`)

| Method | Path | Status | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/gamecut/storage-volumes` | `201` / `409` | Register a volume (`name`, `volume_key`, `mount_path`, `volume_type`, `is_online` default `false`, `is_default`, `total_bytes`, `free_bytes`, `last_scanned_at`, `notes`) |
| `GET` | `/api/gamecut/storage-volumes` | `200` | List volumes (filters: `search`, `volume_type`, `is_online`, `is_default`; sort: `id`, `name`, `volume_key`, `created_at`) |
| `GET` | `/api/gamecut/storage-volumes/{volume_id}` | `200` / `404` | Retrieve a volume (includes `mount_verified: false`) |
| `PATCH` | `/api/gamecut/storage-volumes/{volume_id}` | `200` / `404` / `409` / `422` | Partially update a volume record |
| `DELETE` | `/api/gamecut/storage-volumes/{volume_id}` | `204` / `404` | Remove a volume record (`SET NULL` on linked recordings/file versions) |

### Recordings (`/api/gamecut/recordings`)

| Method | Path | Status | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/gamecut/recordings` | `201` / `404` / `409` | Create a recording record with optional nested `media_metadata` and `file_versions` (`availability` defaults to `pending_ingest`) |
| `GET` | `/api/gamecut/recordings` | `200` | List recordings including `media_metadata` and `file_versions` (filters: `game_id`, `storage_volume_id`, `availability`, `review_status`, `include_deleted`, `search`; sort: `id`, `filename`, `duration_seconds`, `file_size_bytes`, `recorded_at`, `created_at`) |
| `GET` | `/api/gamecut/recordings/{recording_id}` | `200` / `404` | Retrieve a recording with `media_metadata`, `file_versions`, and `file_verified: false` |
| `PATCH` | `/api/gamecut/recordings/{recording_id}` | `200` / `404` / `409` / `422` | Partially update recording fields and upsert/clear nested `media_metadata` |
| `DELETE` | `/api/gamecut/recordings/{recording_id}` | `204` / `404` | Delete a recording record (cascades to metadata, file versions, project links, and analysis rows) |

### Projects (`/api/gamecut/projects`)

| Method | Path | Status | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/gamecut/projects` | `201` / `404` / `409` | Create a project (`name`, optional `game_id`, `slug`, `description`, `creative_direction`, `editing_preferences`, `status`, `target_publish_at`) |
| `GET` | `/api/gamecut/projects` | `200` | List projects with eager-loaded `recordings` and `deliverables` (filters: `game_id`, `status`, `search`; sort: `id`, `name`, `status`, `target_publish_at`, `created_at`) |
| `GET` | `/api/gamecut/projects/{project_id}` | `200` / `404` | Retrieve a project with ordered `recordings` and `deliverables` |
| `PATCH` | `/api/gamecut/projects/{project_id}` | `200` / `404` / `409` / `422` | Partially update a project |
| `DELETE` | `/api/gamecut/projects/{project_id}` | `204` / `404` | Delete a project (cascades to recording links, deliverables, productions, jobs, and attempts) |
| `POST` | `/api/gamecut/projects/{project_id}/recordings` | `201` / `404` / `409` | Associate a recording (`recording_id`, `sort_order`, `role`, `notes`); duplicate returns `409` |
| `GET` | `/api/gamecut/projects/{project_id}/recordings` | `200` / `404` | List recordings associated with the project ordered by `sort_order` |
| `DELETE` | `/api/gamecut/projects/{project_id}/recordings/{recording_id}` | `204` / `404` | Disassociate a recording from the project |
| `GET` | `/api/gamecut/projects/{project_id}/deliverables` | `200` / `404` | List deliverables belonging to the project |
| `POST` | `/api/gamecut/projects/{project_id}/deliverables` | `201` / `404` / `422` | Create a deliverable under the project |

### Deliverables (`/api/gamecut/deliverables`)

| Method | Path | Status | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/gamecut/deliverables` | `201` / `404` / `422` | Create a deliverable (`project_id`, `title`, `deliverable_type`, `aspect_ratio`, optional `target_duration_seconds > 0`, `lifecycle`, `review_done`, `platform`, `sort_order`, scheduling metadata) |
| `GET` | `/api/gamecut/deliverables` | `200` | List deliverables (filters: `project_id`, `deliverable_type`, `lifecycle`, `platform`, `review_done`, `search`; sort: `id`, `title`, `sort_order`, `lifecycle`, `scheduled_for`, `created_at`) |
| `GET` | `/api/gamecut/deliverables/{deliverable_id}` | `200` / `404` | Retrieve a deliverable |
| `PATCH` | `/api/gamecut/deliverables/{deliverable_id}` | `200` / `404` / `422` | Independently update a deliverable |
| `DELETE` | `/api/gamecut/deliverables/{deliverable_id}` | `204` / `404` | Delete a deliverable (sets `deliverable_id = NULL` on linked productions/assets) |

### Productions & Production Jobs (`/api/gamecut/productions`, `/api/gamecut/production-jobs`)

| Method | Path | Status | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/gamecut/productions` | `201` / `404` / `409` / `422` | Create a production run (auto-increments `run_number` per project if omitted; supports optional inline `jobs`; validates `deliverable_id` belongs to `project_id`) |
| `GET` | `/api/gamecut/productions` | `200` | List productions with eager-loaded `jobs` and `attempts` (filters: `project_id`, `deliverable_id`, `status`; sort: `id`, `run_number`, `status`, `created_at`) |
| `GET` | `/api/gamecut/productions/{production_id}` | `200` / `404` | Retrieve a production with nested `jobs` and `attempts` |
| `PATCH` | `/api/gamecut/productions/{production_id}` | `200` / `404` / `409` / `422` | Update production state/metadata |
| `DELETE` | `/api/gamecut/productions/{production_id}` | `204` / `404` | Delete a production (cascades to its jobs and attempts) |
| `POST` | `/api/gamecut/productions/{production_id}/jobs` | `201` / `404` / `409` | Create a job inside a production (`job_key` unique per production) |
| `GET` | `/api/gamecut/production-jobs` | `200` | List jobs with eager-loaded `attempts` (filters: `production_id`, `job_type`, `status`; sort: `id`, `sort_order`, `priority`, `status`, `created_at`) |
| `GET` | `/api/gamecut/production-jobs/{job_id}` | `200` / `404` | Retrieve a production job with ordered `attempts` |
| `PATCH` | `/api/gamecut/production-jobs/{job_id}` | `200` / `404` / `422` | Update job status, progress, payload/result JSON, or timestamps |
| `POST` | `/api/gamecut/production-jobs/{job_id}/attempts` | `201` / `404` / `409` / `422` | Record an attempt (auto-assigns `attempt_number` if omitted; rejects `> max_attempts`) |
| `PATCH` | `/api/gamecut/production-jobs/{job_id}/attempts/{attempt_id}` | `200` / `404` / `422` | Update attempt status, exit code, error details, metrics, or duration |
