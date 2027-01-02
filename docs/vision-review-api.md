# Vision Review API Reference (StudioDeck)

Base prefix: **`/api/gamecut/vision-review`** (mounted inside the unified StudioDeck FastAPI backend—no standalone Vision Review server or port `8765`).

## Storage & Architecture

- **Database**: Uses the single shared SQLite database (`backend/data/studiodeck.db`), shared SQLAlchemy `Base`, and shared Alembic migration history (current database schema is managed through the repository's complete Alembic chain).
- **New Tables**:
  - `gamecut_vision_review_candidates` — Links a unique `candidate_key` to an existing `Recording` and optional `Project`, `Deliverable`, and `GameplayEvent`. Tracks `review_status`, `decision`, `current_revision_number`, `current_sha256`, and relative file paths.
  - `gamecut_vision_review_revisions` — Immutable append-only revision history (`UNIQUE(candidate_id, revision_number)`) storing `sha256`, `parent_sha256`, `annotation_json`, `snapshot_rel_path`, and `backup_rel_path`.
- **File Store (`VISION_REVIEW_DATA_DIR`)**: Stores authoritative annotation JSON (`annotations/<candidate_key>.json`), immutable revision snapshots (`revisions/<candidate_key>/rNNNN_<sha8>.json`), and pre-replace backups (`backups/<candidate_key>/<utc>_<prev_sha8>_<nonce>.json`). No second SQLite database is created.

## Configuration

| Environment Variable | Default | Description |
| --- | --- | --- |
| `VISION_REVIEW_DATA_DIR` | `backend/data/vision_review` | Root directory for annotation JSON, immutable snapshots, and backups |
| `VISION_REVIEW_MEDIA_ROOTS` | `backend/data/media` | Comma-separated or JSON array of approved media root directories |
| `MEDIA_STREAM_CHUNK_SIZE` | `1048576` (1 MiB) | Bounded streaming chunk size in bytes (`65536`–`8388608`) |

## Endpoints

| Method | Path | Status | Description |
| --- | --- | --- | --- |
| `GET` | `/api/gamecut/vision-review/state` | `200` | Workspace state (`candidates`, `recordings`, `status_counts`, `total_candidates`, `media_roots_configured`). Sets `Cache-Control: no-store`. Optional filters: `project_id`, `recording_id`. |
| `POST` | `/api/gamecut/vision-review/candidates` | `201` / `404` / `409` / `422` | Create a Vision Review candidate linked to an existing recording. |
| `GET` | `/api/gamecut/vision-review/candidates` | `200` | Paginated, filtered candidate list (`recording_id`, `project_id`, `deliverable_id`, `review_status`, `decision`, `search`, `limit`, `offset`). |
| `GET` | `/api/gamecut/vision-review/candidates/{candidate_key}` | `200` / `404` / `422` | Retrieve candidate metadata with linked recording/project/deliverable summaries. |
| `GET` | `/api/gamecut/vision-review/candidates/{candidate_key}/annotations` | `200` / `404` / `409` | Retrieve current annotation JSON, `sha256`, `revision_number`, and `persisted` flag. Sets `Cache-Control: no-store`. |
| `PUT` | `/api/gamecut/vision-review/candidates/{candidate_key}/annotations` | `200` / `404` / `409` / `422` | Save annotations atomically with required `expected_sha256` optimistic concurrency check, backup creation, and new immutable revision. |
| `PUT` | `/api/gamecut/vision-review/annotations` | `200` / `404` / `409` / `422` | Convenience contract route accepting `candidate_key` in request body alongside `expected_sha256`. |
| `POST` | `/api/gamecut/vision-review/candidates/{candidate_key}/reopen` | `200` / `404` / `409` | Reopen a candidate into `in_review` as a new immutable revision without deleting prior history. |
| `GET` | `/api/gamecut/vision-review/candidates/{candidate_key}/revisions` | `200` / `404` | List all historical revisions (newest first). |
| `GET` | `/api/gamecut/vision-review/candidates/{candidate_key}/revisions/{revision_number}` | `200` / `404` | Retrieve a specific historical revision snapshot. |
| `GET` / `HEAD` | `/api/gamecut/vision-review/media/recordings/{recording_id}` | `200` / `206` / `404` / `416` / `422` / `503` | Stream a recording file resolved solely from DB metadata within approved media roots with HTTP Range support. |
| `GET` / `HEAD` | `/api/gamecut/vision-review/media/candidates/{candidate_key}/{asset_kind}` | `200` / `206` / `404` / `416` / `422` / `503` | Stream a candidate's `clip` or `thumbnail` with HTTP Range support. |

## Optimistic Concurrency (`expected_sha256`)

- Before any annotation file exists for a candidate, `sha256` is `null`; the first save must submit `"expected_sha256": null`.
- Every subsequent save must submit the latest `sha256` returned by `/annotations` or the prior `PUT` response.
- If the submitted `expected_sha256` does not match the current stored version, the backend rejects the write with **HTTP `409 Conflict`**:

```json
{
  "code": "conflict",
  "detail": "Annotation version mismatch. Reload latest state before saving.",
  "current_sha256": "<actual-sha256>",
  "current_revision_number": 2,
  "expected_sha256": "<submitted-sha256>"
}
```

## Atomic Writes, Backups & Corruption Protection

1. Candidate updates are serialized per `candidate_key` via a **process-local** in-memory lock (`threading.Lock`).
2. **Deployment constraint (single worker required):** Because annotation locks are process-local, the current implementation **requires running a single backend worker process** (for example, `uvicorn --workers 1`). Multi-process write safety across multiple workers or instances is **not** guaranteed.
3. When replacing an existing file, its exact prior bytes are backed up atomically under `backups/<candidate_key>/` before replacement.
4. The canonical JSON payload is hashed with SHA-256 and saved as an immutable snapshot under `revisions/<candidate_key>/`.
5. The active annotation file is replaced using `NamedTemporaryFile` (same directory) → `flush()` → `os.fsync()` → `os.replace()`. Failed writes remove the temp file without altering the existing file.
6. If the DB commit fails after file replacement, the prior file bytes are restored (best-effort rollback).
7. If the stored annotation file contains invalid or non-object JSON, the backend returns **HTTP `409` (`code: "corrupted_annotation"`)** instead of silently overwriting it.

## Media Streaming, Range Requests & Security

- **No arbitrary client paths**: Files are resolved strictly from DB metadata (`Recording.relative_path`, `StorageVolume.mount_path`, `VisionReviewCandidate.review_clip_rel_path`, `thumbnail_rel_path`).
- **Traversal & symlink protection**: Absolute paths, null bytes, backslashes, and `..` segments are rejected (`422`). Resolved paths (including symlink targets) must remain strictly inside a configured `VISION_REVIEW_MEDIA_ROOTS` directory.
- **Volume availability**: Offline volumes (`is_online = false`) or missing/inaccessible mount directories return **HTTP `503` (`code: "volume_unavailable"`)**. Missing files inside an accessible approved root return **HTTP `404`**.
- **Bounded streaming**: Files are streamed in `MEDIA_STREAM_CHUNK_SIZE` chunks using `StreamingResponse` (never read wholly into memory).
- **HTTP Range support**: Supports `bytes=start-end`, `bytes=start-`, and `bytes=-suffix`, returning `206 Partial Content` with `Content-Range`, `Accept-Ranges: bytes`, and `Content-Length`. Malformed or unsatisfiable ranges return `416 Range Not Satisfiable` with `Content-Range: bytes */<size>`.
- **Zero-byte files**: A non-range `GET` on an empty media file returns `200` with `Content-Length: 0` and an empty body; `HEAD` returns the same headers with no body. Any `Range` request against an empty file returns `416 Range Not Satisfiable` with `Content-Range: bytes */0`.
