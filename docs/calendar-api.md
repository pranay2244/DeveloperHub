# DeveloperHub Shared Calendar Module (`/api/calendar`)

> **Phase 6B Status:** Database ORM model (`CalendarEvent`), Alembic migration (`0005_calendar_events`), Pydantic v2 schemas, reusable service layer (including cross-module integration helpers), and FastAPI HTTP API under `/api/calendar` are **implemented**.
>
> **Not yet implemented:** Automatic event generation from GameCut/CodeAcademy workflows, frontend Calendar UI integration, recurring events, and external calendar synchronization.

---

## Implemented — Database Schema (`calendar_events`)

Registered on the shared SQLAlchemy 2.x `Base` (`app.modules.calendar.models.CalendarEvent`) and created by Alembic revision `0005_calendar_events` (parent: `0004_codeacademy_models`).

| Column | Type | Nullable | Default | Notes |
| --- | --- | --- | --- | --- |
| `id` | `INTEGER` | No | Auto-increment | Primary key (`pk_calendar_events`) |
| `title` | `VARCHAR(200)` | No | — | Non-empty (`length(trim(title)) > 0`) |
| `description` | `TEXT` | Yes | `NULL` | Optional event details |
| `service` | `VARCHAR(32)` | No | — | `gamecut`, `codeacademy`, or `developerhub` |
| `event_type` | `VARCHAR(32)` | No | — | `deadline`, `milestone`, `production`, `publishing`, `meeting`, `reminder`, or `other` |
| `status` | `VARCHAR(32)` | No | `'scheduled'` | `scheduled`, `completed`, or `cancelled` |
| `start_at` | `DATETIME (TZ)` | No | — | Stored and serialized in UTC |
| `end_at` | `DATETIME (TZ)` | Yes | `NULL` | When set, must satisfy `end_at >= start_at` |
| `all_day` | `BOOLEAN` | No | `False` | Strict boolean (`0`/`1` in SQLite) |
| `timezone` | `VARCHAR(64)` | No | `'UTC'` | Validated against stdlib `zoneinfo` IANA identifiers |
| `location` | `VARCHAR(255)` | Yes | `NULL` | Optional physical or virtual location |
| `external_url` | `VARCHAR(2048)` | Yes | `NULL` | Optional link to related asset/page |
| `source_type` | `VARCHAR(64)` | Yes | `NULL` | Optional loose origin identifier (e.g., `gamecut_production`) |
| `source_id` | `VARCHAR(128)` | Yes | `NULL` | Optional loose origin record ID as string (e.g., `"123"`) |
| `metadata_json` | `JSON` | Yes | `NULL` | Optional structured metadata |
| `created_at` | `DATETIME (TZ)` | No | UTC now | Read-only audit creation timestamp |
| `updated_at` | `DATETIME (TZ)` | No | UTC now | Read-only audit update timestamp |

### Supported Enum Values
- **`service`**: `gamecut`, `codeacademy`, `developerhub`
- **`event_type`**: `deadline`, `milestone`, `production`, `publishing`, `meeting`, `reminder`, `other`
- **`status`**: `scheduled`, `completed`, `cancelled`

### Source Ownership & Uniqueness
- Zero foreign keys to GameCut or CodeAcademy tables.
- `source_type` and `source_id` must either **both be `null`** (manual event) or **both be non-empty strings**.
- Partial unique index `uq_calendar_events_source_event_schedule` covers `(source_type, source_id, event_type, start_at) WHERE source_type IS NOT NULL AND source_id IS NOT NULL`.
  - Multiple events for the same source are allowed when `event_type` or `start_at` differs.
  - Unlinked manual events (`NULL`/`NULL`) have no uniqueness restriction.

---

## Implemented — HTTP API (`/api/calendar`)

All endpoints return JSON and reject unknown/read-only fields (`id`, `created_at`, `updated_at`) with HTTP `422`.

| Method | Path | Success | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/calendar/events` | `201 Created` | Create a calendar event (`409` on duplicate source/type/start) |
| `GET` | `/api/calendar/events` | `200 OK` | List events with interval-overlap date filtering, filters, search, and pagination |
| `GET` | `/api/calendar/events/{event_id}` | `200 OK` | Retrieve a single calendar event |
| `PATCH` | `/api/calendar/events/{event_id}` | `200 OK` | Partial update distinguishing omitted fields from explicit `null` |
| `PATCH` | `/api/calendar/events/{event_id}/status` | `200 OK` | Update only `status` (`scheduled`, `completed`, `cancelled`) |
| `DELETE` | `/api/calendar/events/{event_id}` | `204 No Content` | Delete a calendar event |
| `GET` | `/api/calendar/sources/{source_type}/{source_id}/events` | `200 OK` | List events linked to `(source_type, source_id)`, ordered by `start_at` ascending |

### Request & Response Examples

#### Create Event — `POST /api/calendar/events`
Request:
```json
{
  "title": "Publish Episode 4",
  "description": "Final upload and thumbnail check",
  "service": "codeacademy",
  "event_type": "publishing",
  "status": "scheduled",
  "start_at": "2026-12-28T09:30:00-05:00",
  "end_at": "2026-12-28T10:30:00-05:00",
  "all_day": false,
  "timezone": "America/New_York",
  "location": "YouTube Studio",
  "external_url": "https://example.com/episodes/4",
  "source_type": "codeacademy_content",
  "source_id": "4",
  "metadata_json": { "channel": "main" }
}
```
Response (`201 Created`):
```json
{
  "id": 1,
  "title": "Publish Episode 4",
  "description": "Final upload and thumbnail check",
  "service": "codeacademy",
  "event_type": "publishing",
  "status": "scheduled",
  "start_at": "2026-12-28T14:30:00Z",
  "end_at": "2026-12-28T15:30:00Z",
  "all_day": false,
  "timezone": "America/New_York",
  "location": "YouTube Studio",
  "external_url": "https://example.com/episodes/4",
  "source_type": "codeacademy_content",
  "source_id": "4",
  "metadata_json": { "channel": "main" },
  "created_at": "2026-12-27T21:00:00Z",
  "updated_at": "2026-12-27T21:00:00Z"
}
```

#### Partial Update — `PATCH /api/calendar/events/{event_id}`
- Omitted fields remain unchanged.
- Explicit `null` clears nullable fields (`description`, `end_at`, `location`, `external_url`, `metadata_json`, or both `source_type` and `source_id` together).
- Explicit `null` on non-nullable fields (`title`, `service`, `event_type`, `status`, `start_at`, `all_day`, `timezone`) returns `422`.

```json
{
  "title": "Publish Episode 4 (Final)",
  "description": null
}
```

#### Update Status — `PATCH /api/calendar/events/{event_id}/status`
```json
{
  "status": "completed"
}
```

#### List Response Envelope — `GET /api/calendar/events` & `GET /api/calendar/sources/{source_type}/{source_id}/events`
```json
{
  "items": [ { "id": 1, "title": "Publish Episode 4", "...": "..." } ],
  "total": 1,
  "limit": 50,
  "offset": 0
}
```

### Date-Range Filtering & Timezone Semantics
- All input timestamps (`start_at`, `end_at`, `start_at_from`, `start_at_to`) are normalized to UTC (naive inputs are treated as UTC).
- All serialized timestamps are returned in UTC.
- `timezone` stores the display/origin IANA timezone identifier (no leading/trailing whitespace, validated via `zoneinfo`).
- `GET /api/calendar/events` uses **interval-overlap semantics**:
  - `effective_end = COALESCE(end_at, start_at)`
  - When `start_at_from` is supplied: `effective_end >= start_at_from`
  - When `start_at_to` is supplied: `start_at <= start_at_to`
  - If both are supplied and `start_at_to < start_at_from`, the API returns `422`.
  - Events without `end_at` act as point-in-time events whose effective end equals `start_at`.
  - Events that start before, end after, or span completely across the requested window are included.

### Filters & Pagination
`GET /api/calendar/events` supports:
- `start_at_from` (ISO-8601 datetime)
- `start_at_to` (ISO-8601 datetime)
- `service` (`gamecut` | `codeacademy` | `developerhub`)
- `event_type` (`deadline` | `milestone` | `production` | `publishing` | `meeting` | `reminder` | `other`)
- `status` (`scheduled` | `completed` | `cancelled`)
- `source_type` (exact match)
- `source_id` (exact match)
- `search` (case-insensitive substring match against `title` and `description`; SQL LIKE wildcards escaped)
- `limit` (default `50`, range `1..200`)
- `offset` (default `0`, `>= 0`)

Results are ordered deterministically by `start_at ASC, id ASC`.

### Error Responses
Domain errors follow the DeveloperHub `{ "code": "...", "detail": "..." }` format; FastAPI/Pydantic request validation errors return standard HTTP `422`.

| Status | `code` | Cause |
| --- | --- | --- |
| `404` | `not_found` | Event ID or targeted source event does not exist |
| `409` | `conflict` | Duplicate `(source_type, source_id, event_type, start_at)` on create/update, or ambiguous source target |
| `422` | `validation_error` | Invalid enum, timezone, date range (`start_at_to < start_at_from` or `end_at < start_at`), non-boolean `all_day`, invalid source pair, explicit `null` on required field, or immutable field |
| `400` | `calendar_error` | Fallback for unexpected Calendar service errors |

---

## Implemented — Integration-Ready Service Functions

Import from `app.modules.calendar.services` (uses the shared SQLAlchemy `Session`, no cross-module foreign keys):

- `create_event(db, payload)` — creates event; raises `CalendarConflictError` on duplicate key.
- `get_event(db, event_id)` — fetches by ID; raises `CalendarNotFoundError` if missing.
- `list_events(db, *, start_at_from=None, start_at_to=None, service=None, event_type=None, status=None, source_type=None, source_id=None, search=None, limit=50, offset=0)` — returns `(items, total)`.
- `update_event(db, event_id, payload)` — partial update preserving omitted fields.
- `update_event_status(db, event_id, status)` — status-only transition.
- `delete_event(db, event_id)` — removes event by ID.
- `list_source_events(db, source_type, source_id, *, limit=50, offset=0)` — returns `(items, total)` ordered by `start_at ASC, id ASC`.

Cross-module helpers:
- `create_source_event(db, *, source_type, source_id, title, service, event_type, start_at, ...)`
  - Safe and **idempotent** against `(source_type, source_id, event_type, start_at)` (including race-safe `IntegrityError` recovery).
  - If an event already exists for the exact key, returns it unchanged without duplicating or overwriting fields.
  - Allows multiple events for the same source when `event_type` or `start_at` differs.
- `update_source_event(db, *, source_type, source_id, updates, event_id=None, event_type=None, start_at=None)`
  - Targets a single event belonging to `(source_type, source_id)`.
  - Raises `CalendarNotFoundError` if missing or owned by a different source, and `CalendarConflictError` if multiple events match without an unambiguous selector (`event_id` or `event_type` + `start_at`).
  - Forbids changing `source_type` or `source_id`.
- `cancel_source_event(db, *, source_type, source_id, event_id=None, event_type=None, start_at=None)`
  - Uses the same strict target resolution and idempotently sets `status = "cancelled"`.

---

## Future Work (Not Implemented in Phase 6B)
- Frontend Calendar UI integration consuming `/api/calendar`.
- Automatic Calendar event creation/sync hooks from GameCut and CodeAcademy services.
- Recurring events and external calendar synchronization (Google/Apple/Outlook).
