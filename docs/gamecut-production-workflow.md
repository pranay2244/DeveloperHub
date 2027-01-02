# Historical Design: GameCut Production, Review History & YouTube Publishing

> **Historical design document — not the current API contract.** This document predates the unified StudioDeck backend and contains earlier port, proxy, and API assumptions. It is retained as design history; verify current behaviour against the implementation, tests, and [GameCut API reference](gamecut-api.md).

This document specifies the minimal SQLite schema additions and FastAPI endpoints required in the **real local GameCut backend** (`http://127.0.0.1:8001`, configured via `GAMECUT_API_URL`) to support the DeveloperHub Review Projects, multiple deliverables per project, revision-preserving Review History, Renders & Exports, and YouTube Publishing Wizard.

> **Workspace note:** This container hosts the React/TypeScript frontend only — no Python/FastAPI backend, SQLite database, or Alembic migrations are present here. The DeveloperHub frontend uses relative proxy paths (`/api/gamecut/api/*`), detects mock mode via `/api/gamecut/health` (`mode === "mock"`), and cleanly surfaces a pending-backend notice in real mode when these routes return `404`. All mock responses in AI Studio are explicitly tagged `is_mock: true`.

---

## 1. Reuse Existing Infrastructure

Do **not** create a separate server, port, or database. Extend the existing GameCut FastAPI app (`:8001`) and SQLite database alongside:

- Existing `recordings` table (source clips, durations, thumbnails, metadata)
- Existing `projects` table (optional linkage via `legacy_project_id` or project grouping)
- Existing Vision Review annotation storage (`expected_sha256` optimistic concurrency and `409 Conflict` response preserved)
- Shared DeveloperHub `calendar_events` repository (no separate Publishing Calendar table; scheduled YouTube items write a `gamecut` event with `meta` payload)

---

## 2. Minimal SQLite Schema Additions

```sql
-- 1. Review Projects (groups 1+ source recordings + creative brief for future local AI)
CREATE TABLE IF NOT EXISTS gamecut_review_projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  creative_direction TEXT NOT NULL DEFAULT '',
  editing_preferences TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gamecut_review_project_recordings (
  project_id TEXT NOT NULL REFERENCES gamecut_review_projects(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, recording_id)
);

-- 2. Independent Deliverables (full-length 16:9 videos and 9:16 YouTube Shorts)
CREATE TABLE IF NOT EXISTS gamecut_review_deliverables (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES gamecut_review_projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('full_video', 'short')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  editing_instructions TEXT NOT NULL DEFAULT '',
  aspect_ratio TEXT NOT NULL CHECK (aspect_ratio IN ('16:9', '9:16')),
  target_duration_seconds INTEGER,
  lifecycle TEXT NOT NULL CHECK (
    lifecycle IN (
      'planned', 'in_review', 'done', 'rendering',
      'rendered', 'ready_to_upload', 'scheduled', 'published'
    )
  ),
  review_done INTEGER NOT NULL DEFAULT 0, -- 0/1 independent from sibling deliverables and publishing
  active_revision_number INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gamecut_deliverable_recordings (
  deliverable_id TEXT NOT NULL REFERENCES gamecut_review_deliverables(id) ON DELETE CASCADE,
  recording_id INTEGER NOT NULL,
  PRIMARY KEY (deliverable_id, recording_id)
);

-- 3. Immutable Edit-Plan Revisions (never overwrite prior approved revisions)
CREATE TABLE IF NOT EXISTS gamecut_edit_plan_revisions (
  id TEXT PRIMARY KEY,
  deliverable_id TEXT NOT NULL REFERENCES gamecut_review_deliverables(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'superseded')),
  source_annotation_sha256 TEXT NOT NULL,
  summary_note TEXT NOT NULL DEFAULT '',
  plan_json TEXT NOT NULL, -- schema_version: "1.0" editing plan JSON
  created_at TEXT NOT NULL,
  approved_at TEXT,
  UNIQUE (deliverable_id, revision_number)
);

-- 4. Render & Export Jobs (only accepts approved edit-plan revisions)
CREATE TABLE IF NOT EXISTS gamecut_render_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES gamecut_review_projects(id) ON DELETE CASCADE,
  deliverable_id TEXT NOT NULL REFERENCES gamecut_review_deliverables(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES gamecut_edit_plan_revisions(id),
  revision_number INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  progress_pct INTEGER NOT NULL DEFAULT 0,
  output_filename TEXT,
  output_path TEXT,
  export_size_bytes INTEGER,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

-- 5. Publishing Record (1:1 latest metadata per deliverable; no separate calendar table)
CREATE TABLE IF NOT EXISTS gamecut_publishing_records (
  deliverable_id TEXT PRIMARY KEY REFERENCES gamecut_review_deliverables(id) ON DELETE CASCADE,
  youtube_title TEXT NOT NULL,
  youtube_description TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL DEFAULT 'Gaming',
  thumbnail_source TEXT NOT NULL CHECK (thumbnail_source IN ('none', 'upload', 'ai_pending')),
  thumbnail_data_url TEXT,
  thumbnail_filename TEXT,
  visibility TEXT NOT NULL CHECK (visibility IN ('private', 'unlisted', 'public')),
  publish_mode TEXT NOT NULL CHECK (publish_mode IN ('immediate', 'scheduled')),
  scheduled_for TEXT,
  scheduled_calendar_event_id TEXT,
  youtube_video_id TEXT,
  youtube_url TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);
```

### Key Integrity Rules

1. **Independent completion (`review_done`)**: Toggling `review_done` on one deliverable updates only that row. Completing a deliverable never marks its siblings or the parent Review Project as complete, and `done` is distinct from `published`.
2. **Immutable approved revisions**: When saving a new approved revision, any previously `approved` revision for that deliverable transitions to `superseded` and remains stored permanently for Review History. `reopen` moves the deliverable back to `in_review` and sets `review_done = 0` without deleting past revisions or render records.
3. **Render gate**: Creating a render job requires an `approved` edit-plan revision. A failed render leaves the deliverable in `done` so the user can retry without losing their approved plan. Only after a render completes does the deliverable transition to `ready_to_upload`.
4. **Calendar-safe scheduling**: The frontend invokes `/publish` *before* creating a linked event in the shared DeveloperHub Calendar. If YouTube API publishing/scheduling fails (HTTP `502` or error), the backend keeps `lifecycle = 'ready_to_upload'` and the frontend creates **no** calendar event.

---

## 3. FastAPI Endpoints (Relative to `GAMECUT_API_URL`, proxied as `/api/gamecut`)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/review-projects` | List all Review Projects with nested `deliverables`, `revisions`, `publishing`, and `source_recording_ids`. |
| `POST` | `/api/review-projects` | Create a Review Project with 1+ `source_recording_ids`, optional `description`, `creative_direction`, and `editing_preferences`. |
| `POST` | `/api/review-projects/{project_id}/deliverables` | Add a `full_video` (`16:9`) or `short` (`9:16`) deliverable to the project. |
| `PATCH` | `/api/review-projects/{project_id}/deliverables/{deliverable_id}` | Update deliverable metadata, source recordings, `editing_instructions`, `review_done`, or `lifecycle`. |
| `POST` | `/api/review-projects/{project_id}/deliverables/{deliverable_id}/revisions` | Save a new `schema_version: "1.0"` edit-plan revision (`approve: true` supersedes prior approved revision and marks `review_done = true`, `lifecycle = 'done'`). |
| `POST` | `/api/review-projects/{project_id}/deliverables/{deliverable_id}/reopen` | Re-review workflow: moves deliverable back to `in_review` while keeping all prior revisions intact. |
| `GET` | `/api/renders` | List all render/export jobs sorted newest first. |
| `POST` | `/api/renders` | Queue/start a render job for `{ project_id, deliverable_id }` (requires an approved revision). |
| `POST` | `/api/renders/{render_id}/retry` | Retry a `failed` render job; on success transitions deliverable to `ready_to_upload`. |
| `POST` | `/api/review-projects/{project_id}/deliverables/{deliverable_id}/publish` | Submit YouTube publishing/scheduling metadata (requires `ready_to_upload` or `scheduled`). On failure returns HTTP `502` and keeps `ready_to_upload`. |

### Edit-Plan JSON Contract (`schema_version: "1.0"`)

Reuses the existing Vision Review JSON structure unchanged (`source_recording_id`, `annotation_sha256`, `segments[]` with `keep`/`trim`/`remove`, `instructions`, `mode`), stored inside `gamecut_edit_plan_revisions.plan_json`.

### Shared DeveloperHub Calendar Event Payload

When scheduling succeeds, the frontend writes to the existing shared `calendarRepository` with:

```ts
{
  title: `[YouTube] ${youtubeTitle}`,
  service: 'gamecut',
  eventType: 'publish',
  date: scheduledDateYYYYMMDD,
  time: scheduledTimeHHMM,
  completed: false,
  meta: {
    linkedEntityType: 'gamecut_deliverable',
    projectId,
    projectTitle,
    deliverableId,
    deliverableType, // 'full_video' | 'short'
    visibility,      // 'private' | 'unlisted' | 'public'
    publishStatus,   // 'scheduled' | 'published'
    thumbnailDataUrl,
    youtubeTitle,
  }
}
```

Clicking the event in the shared Calendar displays the video details card and a direct link to **Review History**.

---

## 4. Future Local Integrations (Not Yet Implemented)

- **Local AI edit-plan generation & natural-language revision** using project `description`, `creative_direction`, and `editing_preferences` as prompt context.
- **Local AI thumbnail generation** in the Publishing Wizard Step 2 (currently marked *Pending integration*; manual image upload with local preview is active).
- **Real YouTube Data API v3 upload/scheduling** behind the GameCut FastAPI `/publish` route (never store OAuth client secrets or tokens in the frontend).
