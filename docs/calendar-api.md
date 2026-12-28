# DeveloperHub Shared Calendar Module (`calendar_events`)

> **Phase 6A Status:** Database ORM model (`CalendarEvent`) and Alembic migration (`0005_calendar_events`) are **implemented**. HTTP API endpoints, Pydantic schemas, and services described below are **planned** for a later phase and are **not yet implemented**.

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
| `start_at` | `DATETIME (TZ)` | No | — | Stored normalized to UTC |
| `end_at` | `DATETIME (TZ)` | Yes | `NULL` | When set, must satisfy `end_at >= start_at` |
| `all_day` | `BOOLEAN` | No | `False` | Validated as boolean (`0`/`1` in SQLite) |
| `timezone` | `VARCHAR(64)` | No | `'UTC'` | Validated as an IANA timezone identifier via `zoneinfo` |
| `location` | `VARCHAR(255)` | Yes | `NULL` | Optional physical or virtual location |
| `external_url` | `VARCHAR(2048)` | Yes | `NULL` | Optional link to related asset/page |
| `source_type` | `VARCHAR(64)` | Yes | `NULL` | Loose origin identifier (e.g., `gamecut_production`) |
| `source_id` | `VARCHAR(128)` | Yes | `NULL` | Loose origin record ID as string (e.g., `"123"`) |
| `metadata_json` | `JSON` | Yes | `NULL` | Optional structured metadata |
| `created_at` | `DATETIME (TZ)` | No | UTC now | Audit creation timestamp |
| `updated_at` | `DATETIME (TZ)` | No | UTC now | Audit update timestamp |

### Source Ownership & Uniqueness Strategy
- Calendar events carry **no foreign keys** to GameCut or CodeAcademy tables so the Calendar module remains decoupled and independent of other modules' lifecycles.
- `source_type` and `source_id` must either both be `NULL` (standalone/manual event) or both be non-empty strings.
- A **partial unique index** `uq_calendar_events_source_event_schedule` covers `(source_type, source_id, event_type, start_at) WHERE source_type IS NOT NULL AND source_id IS NOT NULL`:
  - Prevents accidental duplicate events from repeated sync/creation for the exact same source, event type, and start time.
  - Allows multiple calendar events for the same source when `event_type` differs (e.g. a `production` session and a `publishing` event) or when `start_at` differs (e.g. rescheduled or multi-part work).
  - Places no uniqueness restriction on manual events where `source_type` and `source_id` are `NULL`.

### Indexes
- `ix_calendar_events_start_at` on `(start_at)`
- `ix_calendar_events_service_start_at` on `(service, start_at)`
- `ix_calendar_events_status_start_at` on `(status, start_at)`
- `ix_calendar_events_source_type_source_id` on `(source_type, source_id)`
- `uq_calendar_events_source_event_schedule` (partial unique) on `(source_type, source_id, event_type, start_at)` where both source fields are non-null

### ORM Validation
- `title`: rejects empty or whitespace-only values.
- `timezone`: validated against stdlib `zoneinfo` IANA timezone identifiers (no leading/trailing whitespace).
- `all_day`: strictly requires a Python `bool`.
- `start_at` / `end_at`: normalized to UTC (naive inputs treated as UTC); `before_insert` / `before_update` listeners enforce `end_at >= start_at` alongside the database `CHECK` constraint.

---

## Planned — Future API Contract (Not Implemented in Phase 6A)

Planned base prefix: **`/api/calendar`**

| Method | Planned Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/calendar/events` | Create a calendar event |
| `GET` | `/api/calendar/events` | List events with pagination and filters (`service`, `event_type`, `status`, `start_from`, `start_to`, `source_type`, `source_id`) |
| `GET` | `/api/calendar/events/{event_id}` | Retrieve a single calendar event |
| `PATCH` | `/api/calendar/events/{event_id}` | Update event details, schedule, or status |
| `DELETE` | `/api/calendar/events/{event_id}` | Delete a calendar event |

Planned error conventions will mirror GameCut and CodeAcademy (`404 not_found`, `409 conflict` on duplicate source/type/start, `422 validation_error` on invalid fields/timezones/windows).
