from __future__ import annotations

from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.modules.codeacademy.models import (
    WorkflowActivityEvent,
    WorkflowInstance,
    WorkflowStage,
    WorkflowStageDependency,
    WorkflowStageInstance,
    WorkflowStageInstanceDependency,
    WorkflowTemplate,
)
from app.modules.codeacademy.schemas.workflow import (
    WorkflowStageCreate,
    WorkflowStageInstanceUpdate,
    WorkflowStageUpdate,
    WorkflowTemplateCreate,
    WorkflowTemplateUpdate,
)
from app.modules.codeacademy.services.common import (
    apply_updates,
    commit_or_conflict,
    count_total,
    escape_like,
)
from app.modules.codeacademy.services.content_service import get_production_run
from app.modules.codeacademy.services.exceptions import ConflictError, NotFoundError, ValidationError

_TEMPLATE_NON_NULLABLE = frozenset({"name", "content_type", "version", "is_active"})
_STAGE_NON_NULLABLE = frozenset(
    {"key", "name", "position", "execution_type", "is_required", "requires_approval"}
)

ALLOWED_STAGE_TRANSITIONS: dict[str, frozenset[str]] = {
    "pending": frozenset({"in_progress", "skipped"}),
    "in_progress": frozenset({"awaiting_approval", "completed", "failed", "skipped"}),
    "awaiting_approval": frozenset({"completed", "in_progress", "failed"}),
    "failed": frozenset({"in_progress", "skipped"}),
    "skipped": frozenset({"pending", "in_progress"}),
    "completed": frozenset({"in_progress"}),
}


# ---------------------------------------------------------------------------
# Serialization helpers (keep API route handlers thin and avoid N+1 loads)
# ---------------------------------------------------------------------------


def serialize_stage(stage: WorkflowStage) -> dict[str, Any]:
    return {
        "id": stage.id,
        "template_id": stage.template_id,
        "key": stage.key,
        "name": stage.name,
        "description": stage.description,
        "position": stage.position,
        "execution_type": stage.execution_type,
        "completion_criteria": stage.completion_criteria,
        "is_required": stage.is_required,
        "requires_approval": stage.requires_approval,
        "depends_on_stage_ids": sorted(link.depends_on_stage_id for link in stage.dependency_links),
    }


def serialize_template(template: WorkflowTemplate) -> dict[str, Any]:
    ordered_stages = sorted(template.stages, key=lambda s: (s.position, s.id))
    return {
        "id": template.id,
        "name": template.name,
        "description": template.description,
        "content_type": template.content_type,
        "version": template.version,
        "is_active": template.is_active,
        "created_at": template.created_at,
        "updated_at": template.updated_at,
        "stages": [serialize_stage(stage) for stage in ordered_stages],
    }


def serialize_stage_instance(stage_instance: WorkflowStageInstance) -> dict[str, Any]:
    return {
        "id": stage_instance.id,
        "workflow_instance_id": stage_instance.workflow_instance_id,
        "stage_key": stage_instance.stage_key,
        "name": stage_instance.name,
        "description": stage_instance.description,
        "position": stage_instance.position,
        "execution_type": stage_instance.execution_type,
        "completion_criteria": stage_instance.completion_criteria,
        "is_required": stage_instance.is_required,
        "requires_approval": stage_instance.requires_approval,
        "status": stage_instance.status,
        "notes": stage_instance.notes,
        "created_at": stage_instance.created_at,
        "updated_at": stage_instance.updated_at,
        "depends_on_stage_instance_ids": sorted(
            link.depends_on_stage_instance_id for link in stage_instance.dependency_links
        ),
    }


def serialize_workflow_instance(instance: WorkflowInstance) -> dict[str, Any]:
    ordered_stages = sorted(instance.stage_instances, key=lambda s: (s.position, s.id))
    return {
        "id": instance.id,
        "production_run_id": instance.production_run_id,
        "template_id": instance.template_id,
        "template_name": instance.template_name,
        "template_version": instance.template_version,
        "status": instance.status,
        "created_at": instance.created_at,
        "updated_at": instance.updated_at,
        "stage_instances": [serialize_stage_instance(s) for s in ordered_stages],
    }


# ---------------------------------------------------------------------------
# Internal graph validation helpers
# ---------------------------------------------------------------------------


def _creates_dependency_cycle(
    db: Session,
    *,
    template_id: int,
    stage_id: int,
    depends_on_stage_id: int,
) -> bool:
    """Return True if adding edge (stage_id -> depends_on_stage_id) introduces a cycle."""
    stage_ids = list(
        db.execute(select(WorkflowStage.id).where(WorkflowStage.template_id == template_id))
        .scalars()
        .all()
    )
    if not stage_ids:
        return False
    dep_rows = db.execute(
        select(WorkflowStageDependency.stage_id, WorkflowStageDependency.depends_on_stage_id).where(
            WorkflowStageDependency.stage_id.in_(stage_ids)
        )
    ).all()
    adj: dict[int, list[int]] = {}
    for src, dst in dep_rows:
        adj.setdefault(int(src), []).append(int(dst))

    # Walk prerequisites starting from depends_on_stage_id; if we reach stage_id, cycle exists.
    stack = [depends_on_stage_id]
    visited: set[int] = set()
    while stack:
        current = stack.pop()
        if current == stage_id:
            return True
        if current in visited:
            continue
        visited.add(current)
        stack.extend(adj.get(current, ()))
    return False


def _validate_seed_dependency_graph(stages: list[Any]) -> None:
    keys = [s.key for s in stages]
    if len(keys) != len(set(keys)):
        raise ConflictError("Duplicate stage keys provided in workflow template.")
    positions = [s.position for s in stages]
    if len(positions) != len(set(positions)):
        raise ConflictError("Duplicate stage positions provided in workflow template.")

    key_set = set(keys)
    adj: dict[str, list[str]] = {}
    for stage in stages:
        for dep_key in stage.depends_on_keys:
            if dep_key == stage.key:
                raise ValidationError(f"Stage '{stage.key}' cannot depend on itself.")
            if dep_key not in key_set:
                raise ValidationError(
                    f"Stage '{stage.key}' references unknown dependency key '{dep_key}'."
                )
        adj[stage.key] = list(stage.depends_on_keys)

    # DFS cycle check
    state: dict[str, int] = {}  # 0=unvisited, 1=visiting, 2=done

    def _visit(node: str) -> None:
        state[node] = 1
        for nxt in adj.get(node, ()):
            nxt_state = state.get(nxt, 0)
            if nxt_state == 1:
                raise ValidationError("Workflow stage dependencies cannot contain cycles.")
            if nxt_state == 0:
                _visit(nxt)
        state[node] = 2

    for key in keys:
        if state.get(key, 0) == 0:
            _visit(key)


# ---------------------------------------------------------------------------
# Workflow Templates, Stages & Dependencies
# ---------------------------------------------------------------------------


def _load_template(db: Session, template_id: int) -> WorkflowTemplate:
    stmt = (
        select(WorkflowTemplate)
        .options(selectinload(WorkflowTemplate.stages).selectinload(WorkflowStage.dependency_links))
        .where(WorkflowTemplate.id == template_id)
    )
    template = db.execute(stmt).scalar_one_or_none()
    if template is None:
        raise NotFoundError(f"Workflow template {template_id} not found.")
    return template


def create_workflow_template(db: Session, payload: WorkflowTemplateCreate) -> WorkflowTemplate:
    if payload.stages:
        _validate_seed_dependency_graph(payload.stages)

    try:
        template = WorkflowTemplate(
            name=payload.name,
            description=payload.description,
            content_type=payload.content_type,
            version=payload.version,
            is_active=payload.is_active,
        )
        db.add(template)
        db.flush()

        stage_by_key: dict[str, WorkflowStage] = {}
        for seed in payload.stages:
            stage = WorkflowStage(
                template_id=template.id,
                key=seed.key,
                name=seed.name,
                description=seed.description,
                position=seed.position,
                execution_type=seed.execution_type,
                completion_criteria=seed.completion_criteria,
                is_required=seed.is_required,
                requires_approval=seed.requires_approval,
            )
            db.add(stage)
            stage_by_key[seed.key] = stage
        if stage_by_key:
            db.flush()

        seen_pairs: set[tuple[int, int]] = set()
        for seed in payload.stages:
            stage_id = stage_by_key[seed.key].id
            for dep_key in seed.depends_on_keys:
                dep_id = stage_by_key[dep_key].id
                if (stage_id, dep_id) in seen_pairs:
                    continue
                seen_pairs.add((stage_id, dep_id))
                db.add(WorkflowStageDependency(stage_id=stage_id, depends_on_stage_id=dep_id))

        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError("Workflow template could not be created due to a constraint conflict.") from exc
    except Exception:
        db.rollback()
        raise

    return _load_template(db, template.id)


def get_workflow_template(db: Session, template_id: int) -> WorkflowTemplate:
    return _load_template(db, template_id)


def list_workflow_templates(
    db: Session,
    *,
    content_type: str | None = None,
    is_active: bool | None = None,
    search: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[WorkflowTemplate], int]:
    stmt = select(WorkflowTemplate)
    if content_type is not None:
        stmt = stmt.where(WorkflowTemplate.content_type == content_type)
    if is_active is not None:
        stmt = stmt.where(WorkflowTemplate.is_active.is_(is_active))
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                WorkflowTemplate.name.ilike(pattern, escape="\\"),
                WorkflowTemplate.description.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    items_stmt = (
        stmt.options(selectinload(WorkflowTemplate.stages).selectinload(WorkflowStage.dependency_links))
        .order_by(WorkflowTemplate.created_at.desc(), WorkflowTemplate.id.asc())
        .limit(limit)
        .offset(offset)
    )
    items = list(db.execute(items_stmt).scalars().all())
    return items, total


def update_workflow_template(
    db: Session,
    template_id: int,
    payload: WorkflowTemplateUpdate,
) -> WorkflowTemplate:
    template = _load_template(db, template_id)
    updates = payload.model_dump(exclude_unset=True)
    apply_updates(template, updates, non_nullable_fields=_TEMPLATE_NON_NULLABLE)
    commit_or_conflict(db, f"Workflow template {template_id} update conflicted with existing data.")
    return _load_template(db, template_id)


def delete_workflow_template(db: Session, template_id: int) -> None:
    template = db.get(WorkflowTemplate, template_id)
    if template is None:
        raise NotFoundError(f"Workflow template {template_id} not found.")
    db.delete(template)
    commit_or_conflict(db, f"Workflow template {template_id} could not be deleted.")


def _get_template_stage(db: Session, template_id: int, stage_id: int) -> WorkflowStage:
    stmt = (
        select(WorkflowStage)
        .options(selectinload(WorkflowStage.dependency_links))
        .where(WorkflowStage.id == stage_id, WorkflowStage.template_id == template_id)
    )
    stage = db.execute(stmt).scalar_one_or_none()
    if stage is None:
        raise NotFoundError(f"Workflow stage {stage_id} not found in template {template_id}.")
    return stage


def list_template_stages(db: Session, template_id: int) -> list[WorkflowStage]:
    template = _load_template(db, template_id)
    return sorted(template.stages, key=lambda s: (s.position, s.id))


def create_template_stage(
    db: Session,
    template_id: int,
    payload: WorkflowStageCreate,
) -> WorkflowStage:
    if db.get(WorkflowTemplate, template_id) is None:
        raise NotFoundError(f"Workflow template {template_id} not found.")
    stage = WorkflowStage(template_id=template_id, **payload.model_dump())
    db.add(stage)
    commit_or_conflict(
        db,
        f"Stage key '{payload.key}' or position {payload.position} already exists in template {template_id}.",
    )
    return _get_template_stage(db, template_id, stage.id)


def update_template_stage(
    db: Session,
    template_id: int,
    stage_id: int,
    payload: WorkflowStageUpdate,
) -> WorkflowStage:
    stage = _get_template_stage(db, template_id, stage_id)
    updates = payload.model_dump(exclude_unset=True)
    apply_updates(stage, updates, non_nullable_fields=_STAGE_NON_NULLABLE)
    commit_or_conflict(
        db,
        f"Workflow stage {stage_id} update conflicts with an existing key or position in template {template_id}.",
    )
    return _get_template_stage(db, template_id, stage_id)


def delete_template_stage(db: Session, template_id: int, stage_id: int) -> None:
    stage = _get_template_stage(db, template_id, stage_id)
    db.delete(stage)
    commit_or_conflict(db, f"Workflow stage {stage_id} could not be deleted.")


def add_stage_dependency(
    db: Session,
    template_id: int,
    stage_id: int,
    depends_on_stage_id: int,
) -> WorkflowStageDependency:
    if db.get(WorkflowTemplate, template_id) is None:
        raise NotFoundError(f"Workflow template {template_id} not found.")
    stage = db.get(WorkflowStage, stage_id)
    if stage is None or stage.template_id != template_id:
        raise NotFoundError(f"Workflow stage {stage_id} not found in template {template_id}.")
    prereq = db.get(WorkflowStage, depends_on_stage_id)
    if prereq is None:
        raise NotFoundError(f"Prerequisite stage {depends_on_stage_id} not found.")
    if prereq.template_id != template_id:
        raise ValidationError("Stage dependencies must reference stages within the same template.")
    if stage_id == depends_on_stage_id:
        raise ValidationError("A stage cannot depend on itself.")
    if _creates_dependency_cycle(
        db,
        template_id=template_id,
        stage_id=stage_id,
        depends_on_stage_id=depends_on_stage_id,
    ):
        raise ValidationError("Adding this dependency would create a cycle.")

    dep = WorkflowStageDependency(stage_id=stage_id, depends_on_stage_id=depends_on_stage_id)
    db.add(dep)
    commit_or_conflict(
        db,
        f"Stage {stage_id} already depends on stage {depends_on_stage_id}.",
    )
    db.refresh(dep)
    return dep


def remove_stage_dependency(
    db: Session,
    template_id: int,
    stage_id: int,
    depends_on_stage_id: int,
) -> None:
    _get_template_stage(db, template_id, stage_id)
    dep = db.execute(
        select(WorkflowStageDependency).where(
            WorkflowStageDependency.stage_id == stage_id,
            WorkflowStageDependency.depends_on_stage_id == depends_on_stage_id,
        )
    ).scalar_one_or_none()
    if dep is None:
        raise NotFoundError(
            f"Dependency from stage {stage_id} to {depends_on_stage_id} not found."
        )
    db.delete(dep)
    commit_or_conflict(db, "Stage dependency could not be deleted.")


# ---------------------------------------------------------------------------
# Workflow Instances, Stage Instances & Activity Events
# ---------------------------------------------------------------------------


def _load_workflow_instance(db: Session, workflow_instance_id: int) -> WorkflowInstance:
    stmt = (
        select(WorkflowInstance)
        .options(
            selectinload(WorkflowInstance.stage_instances).selectinload(
                WorkflowStageInstance.dependency_links
            )
        )
        .where(WorkflowInstance.id == workflow_instance_id)
    )
    instance = db.execute(stmt).scalar_one_or_none()
    if instance is None:
        raise NotFoundError(f"Workflow instance {workflow_instance_id} not found.")
    return instance


def create_workflow_for_production_run(
    db: Session,
    production_run_id: int,
    template_id: int,
) -> WorkflowInstance:
    """Create a WorkflowInstance from a WorkflowTemplate inside a single transaction."""
    get_production_run(db, production_run_id)

    existing = db.execute(
        select(WorkflowInstance.id).where(WorkflowInstance.production_run_id == production_run_id)
    ).scalar_one_or_none()
    if existing is not None:
        raise ConflictError(
            f"Production run {production_run_id} already has workflow instance {existing}."
        )

    template = _load_template(db, template_id)

    try:
        instance = WorkflowInstance(
            production_run_id=production_run_id,
            template_id=template.id,
            template_name=template.name,
            template_version=template.version,
            status="pending",
        )
        db.add(instance)
        db.flush()

        stage_map: dict[int, WorkflowStageInstance] = {}
        ordered_stages = sorted(template.stages, key=lambda s: (s.position, s.id))
        for stage in ordered_stages:
            stage_instance = WorkflowStageInstance(
                workflow_instance_id=instance.id,
                stage_key=stage.key,
                name=stage.name,
                description=stage.description,
                position=stage.position,
                execution_type=stage.execution_type,
                completion_criteria=stage.completion_criteria,
                is_required=stage.is_required,
                requires_approval=stage.requires_approval,
                status="pending",
            )
            db.add(stage_instance)
            stage_map[stage.id] = stage_instance

        if stage_map:
            db.flush()

        template_stage_ids = list(stage_map.keys())
        if template_stage_ids:
            dep_rows = (
                db.execute(
                    select(WorkflowStageDependency).where(
                        WorkflowStageDependency.stage_id.in_(template_stage_ids),
                        WorkflowStageDependency.depends_on_stage_id.in_(template_stage_ids),
                    )
                )
                .scalars()
                .all()
            )
            for dep in dep_rows:
                db.add(
                    WorkflowStageInstanceDependency(
                        stage_instance_id=stage_map[dep.stage_id].id,
                        depends_on_stage_instance_id=stage_map[dep.depends_on_stage_id].id,
                    )
                )

        db.add(
            WorkflowActivityEvent(
                workflow_instance_id=instance.id,
                stage_instance_id=None,
                event_type="workflow_created",
                actor_type="system",
                actor_name=None,
                message=(
                    f"Workflow created from template '{template.name}' "
                    f"(version {template.version}) with {len(stage_map)} stage(s)."
                ),
            )
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(
            f"Workflow instance could not be created for production run {production_run_id}."
        ) from exc
    except Exception:
        db.rollback()
        raise

    return _load_workflow_instance(db, instance.id)


def get_workflow_for_production_run(db: Session, production_run_id: int) -> WorkflowInstance:
    get_production_run(db, production_run_id)
    stmt = (
        select(WorkflowInstance)
        .options(
            selectinload(WorkflowInstance.stage_instances).selectinload(
                WorkflowStageInstance.dependency_links
            )
        )
        .where(WorkflowInstance.production_run_id == production_run_id)
    )
    instance = db.execute(stmt).scalar_one_or_none()
    if instance is None:
        raise NotFoundError(f"No workflow instance found for production run {production_run_id}.")
    return instance


def get_workflow_instance(db: Session, workflow_instance_id: int) -> WorkflowInstance:
    return _load_workflow_instance(db, workflow_instance_id)


def list_stage_instances(db: Session, workflow_instance_id: int) -> list[WorkflowStageInstance]:
    instance = _load_workflow_instance(db, workflow_instance_id)
    return sorted(instance.stage_instances, key=lambda s: (s.position, s.id))


def get_stage_instance(
    db: Session,
    workflow_instance_id: int,
    stage_instance_id: int,
) -> WorkflowStageInstance:
    if db.get(WorkflowInstance, workflow_instance_id) is None:
        raise NotFoundError(f"Workflow instance {workflow_instance_id} not found.")
    stmt = (
        select(WorkflowStageInstance)
        .options(selectinload(WorkflowStageInstance.dependency_links))
        .where(
            WorkflowStageInstance.id == stage_instance_id,
            WorkflowStageInstance.workflow_instance_id == workflow_instance_id,
        )
    )
    stage_instance = db.execute(stmt).scalar_one_or_none()
    if stage_instance is None:
        raise NotFoundError(
            f"Stage instance {stage_instance_id} not found in workflow {workflow_instance_id}."
        )
    return stage_instance


def _event_type_for_status(target_status: str) -> str:
    if target_status == "awaiting_approval":
        return "stage_approval_requested"
    if target_status == "completed":
        return "stage_completed"
    if target_status == "failed":
        return "stage_failed"
    if target_status == "skipped":
        return "stage_skipped"
    return "stage_status_changed"


def update_stage_instance(
    db: Session,
    workflow_instance_id: int,
    stage_instance_id: int,
    payload: WorkflowStageInstanceUpdate,
) -> WorkflowStageInstance:
    stage = get_stage_instance(db, workflow_instance_id, stage_instance_id)
    fields_set = payload.model_fields_set

    previous_status = stage.status
    previous_notes = stage.notes

    status_changed = False
    target_status = previous_status
    if "status" in fields_set:
        if payload.status is None:
            raise ValidationError("Field 'status' cannot be null.")
        target_status = payload.status
        if target_status != previous_status:
            allowed = ALLOWED_STAGE_TRANSITIONS.get(previous_status, frozenset())
            if target_status not in allowed:
                raise ValidationError(
                    f"Invalid stage status transition from '{previous_status}' to '{target_status}'."
                )
            if target_status == "skipped" and stage.is_required:
                raise ValidationError(
                    f"Required stage '{stage.stage_key}' cannot be skipped."
                )
            if target_status == "awaiting_approval" and not stage.requires_approval:
                raise ValidationError(
                    f"Stage '{stage.stage_key}' does not require approval and cannot enter 'awaiting_approval'."
                )
            if target_status == "completed":
                if stage.requires_approval and previous_status != "awaiting_approval":
                    raise ValidationError(
                        f"Stage '{stage.stage_key}' requires approval and must transition through 'awaiting_approval' before completion."
                    )
                prereq_ids = [link.depends_on_stage_instance_id for link in stage.dependency_links]
                if prereq_ids:
                    prereqs = (
                        db.execute(
                            select(WorkflowStageInstance).where(
                                WorkflowStageInstance.id.in_(prereq_ids)
                            )
                        )
                        .scalars()
                        .all()
                    )
                    incomplete = sorted(p.stage_key for p in prereqs if p.status != "completed")
                    if incomplete:
                        raise ValidationError(
                            f"Cannot complete stage '{stage.stage_key}' while prerequisite stage(s) are incomplete: {', '.join(incomplete)}."
                        )
            status_changed = True

    notes_changed = False
    if "notes" in fields_set and payload.notes != previous_notes:
        stage.notes = payload.notes
        notes_changed = True

    if status_changed:
        stage.status = target_status

    if not status_changed and not notes_changed:
        return stage

    try:
        if status_changed:
            event_type = _event_type_for_status(target_status)
            default_message = (
                f"Stage '{stage.stage_key}' status changed from '{previous_status}' to '{target_status}'."
            )
            if notes_changed:
                default_message += " Notes updated."
        else:
            event_type = "stage_notes_updated"
            default_message = f"Notes updated for stage '{stage.stage_key}'."

        db.add(
            WorkflowActivityEvent(
                workflow_instance_id=workflow_instance_id,
                stage_instance_id=stage.id,
                event_type=event_type,
                actor_type=payload.actor_type,
                actor_name=payload.actor_name,
                message=payload.message or default_message,
            )
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(
            f"Stage instance {stage_instance_id} could not be updated due to a constraint conflict."
        ) from exc
    except Exception:
        db.rollback()
        raise

    return get_stage_instance(db, workflow_instance_id, stage_instance_id)


def list_workflow_activity(
    db: Session,
    workflow_instance_id: int,
    *,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[WorkflowActivityEvent], int]:
    if db.get(WorkflowInstance, workflow_instance_id) is None:
        raise NotFoundError(f"Workflow instance {workflow_instance_id} not found.")
    stmt = select(WorkflowActivityEvent).where(
        WorkflowActivityEvent.workflow_instance_id == workflow_instance_id
    )
    total = count_total(db, stmt)
    items = list(
        db.execute(
            stmt.order_by(WorkflowActivityEvent.created_at.asc(), WorkflowActivityEvent.id.asc())
            .limit(limit)
            .offset(offset)
        )
        .scalars()
        .all()
    )
    return items, total
