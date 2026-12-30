# CodeAcademy Unified Backend API (Phase 5B)

Base prefix: **`/api/codeacademy`** (mounted inside the unified DeveloperHub FastAPI backend alongside GameCut—single SQLite database, single SQLAlchemy `Base`, single Alembic history).

## Endpoints

### Topics
| Method | Path | Status | Description |
| --- | --- | --- | --- |
| `POST` | `/api/codeacademy/topics` | `201` / `422` | Create a topic. |
| `GET` | `/api/codeacademy/topics` | `200` | List topics (paginated). Filters: `status`, `search`. Sort: `sort_by`, `sort_dir`. |
| `GET` | `/api/codeacademy/topics/{topic_id}` | `200` / `404` | Retrieve a topic. |
| `PATCH` | `/api/codeacademy/topics/{topic_id}` | `200` / `404` / `422` | Update topic fields. |
| `DELETE` | `/api/codeacademy/topics/{topic_id}` | `204` / `404` | Delete a topic (cascades to content pieces, runs, workflows, and events). |

### Content Pieces
| Method | Path | Status | Description |
| --- | --- | --- | --- |
| `POST` | `/api/codeacademy/content-pieces` | `201` / `404` / `422` | Create a content piece (validates referenced `topic_id`). |
| `GET` | `/api/codeacademy/content-pieces` | `200` | List content pieces (paginated). Filters: `topic_id`, `content_type`, `status`, `search`. |
| `GET` | `/api/codeacademy/content-pieces/{content_piece_id}` | `200` / `404` | Retrieve a content piece. |
| `PATCH` | `/api/codeacademy/content-pieces/{content_piece_id}` | `200` / `404` / `422` | Update a content piece (re-validates `topic_id` if provided). |
| `DELETE` | `/api/codeacademy/content-pieces/{content_piece_id}` | `204` / `404` | Delete a content piece. |

### Production Runs
| Method | Path | Status | Description |
| --- | --- | --- | --- |
| `POST` | `/api/codeacademy/content-pieces/{content_piece_id}/production-runs` | `201` / `404` / `409` / `422` | Create a production run. Auto-assigns `run_number` when omitted; enforces uniqueness per content piece. Does **not** auto-create a workflow instance. |
| `GET` | `/api/codeacademy/content-pieces/{content_piece_id}/production-runs` | `200` / `404` | List production runs for a content piece (paginated, filter: `status`). |
| `GET` | `/api/codeacademy/production-runs/{production_run_id}` | `200` / `404` | Retrieve a production run. |
| `PATCH` | `/api/codeacademy/production-runs/{production_run_id}` | `200` / `404` / `422` | Update status, notes, `started_at`, or `completed_at` (`completed_at >= started_at`). |

### Workflow Templates, Stages & Dependencies
| Method | Path | Status | Description |
| --- | --- | --- | --- |
| `POST` | `/api/codeacademy/workflow-templates` | `201` / `409` / `422` | Create a template (optionally with nested `stages` and `depends_on_keys` atomically). |
| `GET` | `/api/codeacademy/workflow-templates` | `200` | List templates (paginated). Filters: `content_type`, `is_active`, `search`. |
| `GET` | `/api/codeacademy/workflow-templates/{template_id}` | `200` / `404` | Retrieve template with ordered stages and prerequisite IDs. |
| `PATCH` | `/api/codeacademy/workflow-templates/{template_id}` | `200` / `404` / `422` | Update template metadata. |
| `DELETE` | `/api/codeacademy/workflow-templates/{template_id}` | `204` / `404` | Delete template (existing workflow instances keep snapshot fields with `template_id = null`). |
| `POST` | `/api/codeacademy/workflow-templates/{template_id}/stages` | `201` / `404` / `409` / `422` | Add a stage to a template. |
| `GET` | `/api/codeacademy/workflow-templates/{template_id}/stages` | `200` / `404` | List stages belonging to a template ordered by `position`. |
| `PATCH` | `/api/codeacademy/workflow-templates/{template_id}/stages/{stage_id}` | `200` / `404` / `409` / `422` | Update a template stage. |
| `DELETE` | `/api/codeacademy/workflow-templates/{template_id}/stages/{stage_id}` | `204` / `404` | Delete a template stage (cascades its dependencies). |
| `POST` | `/api/codeacademy/workflow-templates/{template_id}/stages/{stage_id}/dependencies` | `201` / `404` / `409` / `422` | Add a prerequisite dependency (rejects self-deps, cross-template refs, cycles, and duplicates). |
| `DELETE` | `/api/codeacademy/workflow-templates/{template_id}/stages/{stage_id}/dependencies/{depends_on_stage_id}` | `204` / `404` | Remove a prerequisite dependency. |

### Workflow Instances, Stage Instances & Activity
| Method | Path | Status | Description |
| --- | --- | --- | --- |
| `POST` | `/api/codeacademy/production-runs/{production_run_id}/workflow` | `201` / `404` / `409` / `422` | Explicitly instantiate a workflow from `template_id` in one transaction. |
| `GET` | `/api/codeacademy/production-runs/{production_run_id}/workflow` | `200` / `404` | Retrieve the workflow instance attached to a production run. |
| `GET` | `/api/codeacademy/workflows/{workflow_instance_id}` | `200` / `404` | Retrieve a workflow instance with ordered stage instances and dependencies. |
| `GET` | `/api/codeacademy/workflows/{workflow_instance_id}/stages` | `200` / `404` | List stage instances belonging to a workflow. |
| `GET` | `/api/codeacademy/workflows/{workflow_instance_id}/stages/{stage_instance_id}` | `200` / `404` | Retrieve a single stage instance. |
| `PATCH` | `/api/codeacademy/workflows/{workflow_instance_id}/stages/{stage_instance_id}` | `200` / `404` / `422` | Update stage `status` and/or `notes` with transition, approval, required-skip, and prerequisite validation. |
| `GET` | `/api/codeacademy/workflows/{workflow_instance_id}/activity` | `200` / `404` | List `WorkflowActivityEvent` records in chronological order (`created_at ASC, id ASC`), paginated. |

## Request & Response Examples

### Create workflow from template
```http
POST /api/codeacademy/production-runs/1/workflow
Content-Type: application/json

{
  "template_id": 2
}
```

### Update stage instance
```http
PATCH /api/codeacademy/workflows/1/stages/10
Content-Type: application/json

{
  "status": "awaiting_approval",
  "notes": "Outline draft ready for review",
  "actor_type": "human",
  "actor_name": "Alex"
}
```

## Workflow Creation Semantics
- One `WorkflowInstance` per `ProductionRun` (duplicate creation returns `409 Conflict`).
- Runs inside a single database transaction: creates the `WorkflowInstance` (snapshotting `template_name` and `template_version`), copies all `WorkflowStage` rows into `WorkflowStageInstance` rows, copies `WorkflowStageDependency` links into `WorkflowStageInstanceDependency` rows, and appends an initial `workflow_created` `WorkflowActivityEvent`.
- Any failure rolls back the entire transaction so no orphan records remain.

## Stage Status Lifecycle & Transition Rules

Valid statuses: `pending`, `in_progress`, `awaiting_approval`, `completed`, `failed`, `skipped`.

| From | Allowed Targets |
| --- | --- |
| `pending` | `in_progress`, `skipped` |
| `in_progress` | `awaiting_approval`, `completed`, `failed`, `skipped` |
| `awaiting_approval` | `completed`, `in_progress`, `failed` |
| `failed` | `in_progress`, `skipped` |
| `skipped` | `pending`, `in_progress` |
| `completed` | `in_progress` |

Additional rules:
- **Required stages**: Stages with `is_required = true` cannot transition to `skipped` (`422`).
- **Approval stages**: Stages with `requires_approval = true` must enter `awaiting_approval` before transitioning to `completed` (`422`). Stages with `requires_approval = false` cannot enter `awaiting_approval` (`422`).
- **Prerequisites**: A stage cannot transition to `completed` while any prerequisite stage instance has `status != "completed"` (`422`).
- **Activity logging**: Every actual status change or notes change records a `WorkflowActivityEvent` (`workflow_created`, `stage_status_changed`, `stage_approval_requested`, `stage_completed`, `stage_failed`, `stage_skipped`, or `stage_notes_updated`). No-op updates emit no event.
- Automated and AI-assisted `execution_type` values remain metadata only; no automated or AI execution runs in Phase 5B.

## Pagination & Error Responses
- List endpoints return `{ "items": [...], "total": <int>, "limit": <int>, "offset": <int> }` (`limit`: `1–200`, default `50`; `offset >= 0`).
- Errors follow the shared GameCut envelope `{ "code": "...", "detail": "..." }`:
  - `404` (`not_found`) — missing resource or referenced parent.
  - `409` (`conflict`) — uniqueness or duplicate workflow conflict.
  - `422` (`validation_error`) — invalid payload, invalid ID (`< 1`), dependency cycle/cross-template ref, or disallowed workflow transition.
  - Raw database exceptions are never leaked to clients.
