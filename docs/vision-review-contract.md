# Historical Design: Vision Review Contract & GameCut FastAPI Integration

> **Historical design document — not the current integration contract.** This document predates the unified StudioDeck backend and contains earlier backend-location and proxy assumptions. It is retained as design history; use the [Vision Review API reference](vision-review-api.md) and current implementation for authoritative behaviour.

Vision Review is a first-class React workspace inside **GameCut** (`frontend/src/pages/vision-review/`) routed through the single **GameCut FastAPI backend** (`GAMECUT_API_URL`, default `http://127.0.0.1:8001`).

- The standalone HTML/CSS/JS Vision Review interface (`frontend/public/gamecut/vision-review/`) has been removed.
- The standalone Vision Review server and port `8765` proxy have been removed.
- Changing `GAMECUT_API_URL` in one place updates both GameCut and Vision Review.

> **Backend repository note**: Only the `DeveloperHub` frontend exists in this workspace (no GameCut Python backend files, migrations, or SQLite DBs are present). Wire the FastAPI router described below inside your existing GameCut FastAPI application on port `8001`.

## Proxy Mapping (Single Backend URL)

In `real` mode, Vite strips `/api/gamecut` and forwards requests to `GAMECUT_API_URL` (`http://127.0.0.1:8001`):

| Browser Request | GameCut FastAPI Route (`:8001`) | Purpose |
| --- | --- | --- |
| `GET /api/gamecut/api/vision-review/state` | `GET /api/vision-review/state` | Load annotation file SHA, event labels, and candidates (`Cache-Control: no-store`) |
| `PUT /api/gamecut/api/vision-review/annotations` | `PUT /api/vision-review/annotations` | Save candidate annotation with `expected_sha256` optimistic concurrency |
| `GET /api/gamecut/api/vision-review/media/<path>` | `GET /api/vision-review/media/<path>` | Stream review clips and optional thumbnails (`<video controls preload="metadata">`) |

In `mock` mode (AI Studio preview), `/frontend/dev/mockApiPlugin.ts` serves the exact same `/api/gamecut/api/vision-review/*` paths with 3 illustrative candidates and full `409 Conflict` enforcement.

## FastAPI Router Contract to Wire in GameCut (`:8001`)

### `GET /api/vision-review/state`
- Returns `200 OK` with `Cache-Control: no-store` containing `sha256`, `event_labels`, and `candidates[]`.
- Relative `/media/...` URLs in `review_clip_url` and `thumbnail_url` are rewritten automatically to `/api/gamecut/api/vision-review/media/...` by `resolveVisionMediaUrl()`.

### `PUT /api/vision-review/annotations`
- Request body: `{ expected_sha256, candidate_id, candidate, timestamp_mode }`.
- `200 OK`: `{ candidate, sha256, backup_path }`.
- `409 Conflict`: `{ error }` — UI preserves the in-page draft and offers **Keep my edits** or **Reload latest**.
- `400 / 422`: `{ errors: string[] }` or `{ error: string }`.

### `GET /api/vision-review/media/{media_path:path}`
- Streams the clip or thumbnail file from GameCut's configured review media directory with HTTP range request support (`FileResponse`). Validate resolved paths stay inside the configured media root.

## GameCut Production Workflow API Status

| Stage | UI Surface | Backend Status |
| --- | --- | --- |
| 1. Import / Upload recordings | GameCut Dashboard & Recordings (`Import / Upload`) | Pending backend endpoint |
| 2. Review recordings | Vision Review (`#/gamecut/vision-review`) | Active via `/api/vision-review/*` |
| 3. Create & modify editing plans | Edit Plan tab (AI generate / Modify plan / Manual) | Active client-side JSON contract; local AI inference pending |
| 4. Generate / Render edited videos | Renders & Exports (`#/gamecut/renders`) | Pending backend endpoint |
| 5. Browse generated outputs | Renders & Exports (`#/gamecut/renders`) | Pending backend endpoint |
| 6. Export final videos | Renders & Exports (`#/gamecut/renders`) | Pending backend endpoint |

## Frontend Architecture

Under `frontend/src/pages/vision-review/`:
- `VisionReviewWorkspace.tsx` — Coordinates state loading, per-candidate drafts, `Keep` / `Trim` / `Remove` decisions, `expected_sha256` save, HTTP `409` conflict handling, and library ↔ studio routing (`#/gamecut/vision-review/<candidateId>`).
- `RecordingLibrary.tsx` — Searchable card grid with status filter (`CustomSelect`); clicking any card opens its review studio directly.
- `ClipTimeline.tsx` — `<video>` player with metadata-safe seek synchronization, click/drag pointer scrubbing, mouse-wheel scrubbing (`Shift` for fine steps), source/clip-local clock toggle, and playhead split action.
- `EditPlanPanel.tsx` — Three distinct edit-plan workflows outputting the exact same JSON contract:
  - **AI generate** (`creation_mode: "ai_generate"`) — Future local AI brief; inference explicitly pending.
  - **Modify plan** (`creation_mode: "modify_existing"`) — Shows current segment context alongside natural-language modification instructions.
  - **Manual** (`creation_mode: "manual"`) — Deterministic timestamp instruction parser (`Keep` / `Trim` / `Remove MM:SS–MM:SS [note]`) plus editable structured plan table.

## Unified Edit-Plan JSON Contract (`schema_version: "1.0"`)

Produced by `buildEditPlan()` in `frontend/src/services/visionReviewApi.ts` for all three workflows. Local AI inference is future work and explicitly disabled (`ai_metadata.enabled: false`, `ai_metadata.model: null`, `ai_metadata.status: "pending_local_model"`):

```json
{
  "schema_version": "1.0",
  "plan_id": "plan-c001",
  "recording_id": 1,
  "recording_filename": "example_capture.mkv",
  "candidate_id": "C001",
  "source_annotation_sha256": "<current sha256>",
  "creation_mode": "manual",
  "instruction_source": "manual",
  "timestamp_reference": "source",
  "approval_status": "draft",
  "approved_at": null,
  "summary": {
    "kept_segments": 2,
    "trimmed_segments": 1,
    "removed_segments": 1,
    "original_duration_seconds": 120,
    "kept_duration_seconds": 85.5
  },
  "manual_instructions_text": "Keep 00:00–05:12\nTrim 05:12–05:20\nKeep 05:20–12:45\nRemove 12:45–13:10",
  "ai_metadata": {
    "enabled": false,
    "model": null,
    "status": "pending_local_model",
    "instructions_text": ""
  },
  "segments": [
    {
      "segment_id": "man-01",
      "source_event_id": "manual-01",
      "action": "keep",
      "label": "opening sequence",
      "source_start_seconds": 0,
      "source_end_seconds": 312,
      "duration_seconds": 312,
      "notes": "opening sequence",
      "order": 1
    }
  ]
}
```
