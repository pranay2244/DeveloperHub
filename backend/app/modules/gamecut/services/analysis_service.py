from __future__ import annotations

from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.modules.gamecut.models import (
    AnalysisPlan,
    Evidence,
    GameplayEvent,
    Transcription,
    VisualSampling,
)
from app.modules.gamecut.schemas.analysis import (
    AnalysisPlanCreate,
    AnalysisPlanUpdate,
    EvidenceCreate,
    EvidenceUpdate,
    GameplayEventCreate,
    GameplayEventUpdate,
    TranscriptionCreate,
    TranscriptionUpdate,
    VisualSamplingCreate,
    VisualSamplingUpdate,
)
from app.modules.gamecut.schemas.common import SortDirection, validate_sha256_hex
from app.modules.gamecut.services.catalog_service import get_recording
from app.modules.gamecut.services.common import (
    apply_updates,
    commit_or_conflict,
    count_total,
    escape_like,
    resolve_sort_clause,
)
from app.modules.gamecut.services.exceptions import NotFoundError, ValidationError
from app.modules.gamecut.services.production_service import get_production
from app.modules.gamecut.services.project_service import get_project

ANALYSIS_PLAN_SORT_COLUMNS = {
    "id": AnalysisPlan.id,
    "version": AnalysisPlan.version,
    "title": AnalysisPlan.title,
    "status": AnalysisPlan.status,
    "created_at": AnalysisPlan.created_at,
}

TRANSCRIPTION_SORT_COLUMNS = {
    "id": Transcription.id,
    "segment_index": Transcription.segment_index,
    "start_seconds": Transcription.start_seconds,
    "end_seconds": Transcription.end_seconds,
    "created_at": Transcription.created_at,
}

EVIDENCE_SORT_COLUMNS = {
    "id": Evidence.id,
    "evidence_type": Evidence.evidence_type,
    "start_seconds": Evidence.start_seconds,
    "end_seconds": Evidence.end_seconds,
    "confidence": Evidence.confidence,
    "score": Evidence.score,
    "created_at": Evidence.created_at,
}

GAMEPLAY_EVENT_SORT_COLUMNS = {
    "id": GameplayEvent.id,
    "event_type": GameplayEvent.event_type,
    "start_seconds": GameplayEvent.start_seconds,
    "end_seconds": GameplayEvent.end_seconds,
    "confidence": GameplayEvent.confidence,
    "severity_score": GameplayEvent.severity_score,
    "decision": GameplayEvent.decision,
    "created_at": GameplayEvent.created_at,
}

VISUAL_SAMPLING_SORT_COLUMNS = {
    "id": VisualSampling.id,
    "timestamp_seconds": VisualSampling.timestamp_seconds,
    "frame_index": VisualSampling.frame_index,
    "strategy": VisualSampling.strategy,
    "created_at": VisualSampling.created_at,
}


def _validate_time_window(start_seconds: float, end_seconds: float) -> None:
    if start_seconds < 0:
        raise ValidationError("start_seconds must be non-negative.")
    if end_seconds < start_seconds:
        raise ValidationError("end_seconds cannot be earlier than start_seconds.")


def _validate_plan_for_recording(
    db: Session,
    *,
    recording_id: int,
    analysis_plan_id: int | None,
) -> AnalysisPlan | None:
    if analysis_plan_id is None:
        return None
    plan = get_analysis_plan(db, analysis_plan_id)
    if plan.recording_id != recording_id:
        raise ValidationError(
            f"Analysis plan {analysis_plan_id} belongs to recording {plan.recording_id}, "
            f"not recording {recording_id}."
        )
    return plan


def _validate_evidence_for_event(
    db: Session,
    *,
    recording_id: int,
    analysis_plan_id: int | None,
    evidence_id: int | None,
) -> Evidence | None:
    if evidence_id is None:
        return None
    evidence = get_evidence(db, evidence_id)
    if evidence.recording_id != recording_id:
        raise ValidationError(
            f"Evidence {evidence_id} belongs to recording {evidence.recording_id}, "
            f"not recording {recording_id}."
        )
    if (
        analysis_plan_id is not None
        and evidence.analysis_plan_id is not None
        and evidence.analysis_plan_id != analysis_plan_id
    ):
        raise ValidationError(
            f"Evidence {evidence_id} belongs to analysis plan {evidence.analysis_plan_id}, "
            f"not analysis plan {analysis_plan_id}."
        )
    return evidence


def _collect_records_for_plan_ids(db: Session, plan_ids: list[int]) -> dict[str, list[Any]]:
    if not plan_ids:
        return {
            "transcriptions": [],
            "evidence_items": [],
            "gameplay_events": [],
            "visual_samplings": [],
        }

    transcriptions = list(
        db.execute(
            select(Transcription)
            .where(Transcription.analysis_plan_id.in_(plan_ids))
            .order_by(Transcription.start_seconds.asc(), Transcription.segment_index.asc(), Transcription.id.asc())
        )
        .scalars()
        .all()
    )
    evidence_items = list(
        db.execute(
            select(Evidence)
            .where(Evidence.analysis_plan_id.in_(plan_ids))
            .order_by(Evidence.start_seconds.asc(), Evidence.id.asc())
        )
        .scalars()
        .all()
    )
    gameplay_events = list(
        db.execute(
            select(GameplayEvent)
            .where(GameplayEvent.analysis_plan_id.in_(plan_ids))
            .order_by(GameplayEvent.start_seconds.asc(), GameplayEvent.id.asc())
        )
        .scalars()
        .all()
    )
    visual_samplings = list(
        db.execute(
            select(VisualSampling)
            .where(VisualSampling.analysis_plan_id.in_(plan_ids))
            .order_by(VisualSampling.timestamp_seconds.asc(), VisualSampling.id.asc())
        )
        .scalars()
        .all()
    )
    return {
        "transcriptions": transcriptions,
        "evidence_items": evidence_items,
        "gameplay_events": gameplay_events,
        "visual_samplings": visual_samplings,
    }


# --- Analysis Plans ---


def create_analysis_plan(db: Session, payload: AnalysisPlanCreate) -> AnalysisPlan:
    get_recording(db, payload.recording_id)
    if payload.project_id is not None:
        get_project(db, payload.project_id)

    version = payload.version
    if version is None:
        current_max = db.execute(
            select(func.max(AnalysisPlan.version)).where(AnalysisPlan.recording_id == payload.recording_id)
        ).scalar()
        version = (int(current_max) if current_max is not None else 0) + 1

    data = payload.model_dump(exclude={"version"})
    plan = AnalysisPlan(version=version, **data)
    db.add(plan)
    commit_or_conflict(
        db,
        f"Analysis plan version {version} already exists for recording {payload.recording_id}.",
    )
    db.refresh(plan)
    return plan


def list_analysis_plans(
    db: Session,
    *,
    project_id: int | None = None,
    recording_id: int | None = None,
    mode: str | None = None,
    status: str | None = None,
    search: str | None = None,
    sort_by: str = "created_at",
    sort_dir: SortDirection = "desc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[AnalysisPlan], int]:
    stmt = select(AnalysisPlan)
    if project_id is not None:
        stmt = stmt.where(AnalysisPlan.project_id == project_id)
    if recording_id is not None:
        stmt = stmt.where(AnalysisPlan.recording_id == recording_id)
    if mode:
        stmt = stmt.where(AnalysisPlan.mode == mode)
    if status:
        stmt = stmt.where(AnalysisPlan.status == status)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                AnalysisPlan.title.ilike(pattern, escape="\\"),
                AnalysisPlan.instructions_text.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, ANALYSIS_PLAN_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, AnalysisPlan.id.desc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def list_project_analysis_plans(db: Session, project_id: int) -> list[AnalysisPlan]:
    get_project(db, project_id)
    stmt = (
        select(AnalysisPlan)
        .where(AnalysisPlan.project_id == project_id)
        .order_by(AnalysisPlan.recording_id.asc(), AnalysisPlan.version.desc(), AnalysisPlan.id.desc())
    )
    return list(db.execute(stmt).scalars().all())


def get_analysis_plan(db: Session, plan_id: int) -> AnalysisPlan:
    plan = db.get(AnalysisPlan, plan_id)
    if plan is None:
        raise NotFoundError(f"Analysis plan {plan_id} not found.")
    return plan


def update_analysis_plan(
    db: Session,
    plan_id: int,
    payload: AnalysisPlanUpdate,
) -> AnalysisPlan:
    plan = get_analysis_plan(db, plan_id)
    updates = payload.model_dump(exclude_unset=True)
    if "project_id" in updates and updates["project_id"] is not None:
        get_project(db, updates["project_id"])
    apply_updates(
        plan,
        updates,
        non_nullable_fields=frozenset({"title", "mode", "status", "schema_version"}),
    )
    commit_or_conflict(db, "Update conflicts with analysis plan constraints.")
    db.refresh(plan)
    return plan


def delete_analysis_plan(db: Session, plan_id: int) -> None:
    plan = get_analysis_plan(db, plan_id)
    db.delete(plan)
    db.commit()


# --- Transcriptions ---


def create_transcription(db: Session, payload: TranscriptionCreate) -> Transcription:
    get_recording(db, payload.recording_id)
    _validate_plan_for_recording(
        db,
        recording_id=payload.recording_id,
        analysis_plan_id=payload.analysis_plan_id,
    )
    item = Transcription(**payload.model_dump())
    db.add(item)
    commit_or_conflict(db, "Failed to create transcription due to a constraint conflict.")
    db.refresh(item)
    return item


def list_transcriptions(
    db: Session,
    *,
    recording_id: int | None = None,
    analysis_plan_id: int | None = None,
    language: str | None = None,
    speaker: str | None = None,
    search: str | None = None,
    sort_by: str = "start_seconds",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Transcription], int]:
    stmt = select(Transcription)
    if recording_id is not None:
        stmt = stmt.where(Transcription.recording_id == recording_id)
    if analysis_plan_id is not None:
        stmt = stmt.where(Transcription.analysis_plan_id == analysis_plan_id)
    if language:
        stmt = stmt.where(Transcription.language == language.strip())
    if speaker:
        stmt = stmt.where(Transcription.speaker == speaker.strip())
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(Transcription.text.ilike(pattern, escape="\\"))

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, TRANSCRIPTION_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, Transcription.id.asc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def get_transcription(db: Session, transcription_id: int) -> Transcription:
    item = db.get(Transcription, transcription_id)
    if item is None:
        raise NotFoundError(f"Transcription {transcription_id} not found.")
    return item


def update_transcription(
    db: Session,
    transcription_id: int,
    payload: TranscriptionUpdate,
) -> Transcription:
    item = get_transcription(db, transcription_id)
    updates = payload.model_dump(exclude_unset=True)

    effective_start = updates["start_seconds"] if "start_seconds" in updates else item.start_seconds
    effective_end = updates["end_seconds"] if "end_seconds" in updates else item.end_seconds
    if effective_start is None or effective_end is None:
        raise ValidationError("start_seconds and end_seconds cannot be null.")
    _validate_time_window(effective_start, effective_end)

    if "analysis_plan_id" in updates:
        _validate_plan_for_recording(
            db,
            recording_id=item.recording_id,
            analysis_plan_id=updates["analysis_plan_id"],
        )

    apply_updates(
        item,
        updates,
        non_nullable_fields=frozenset(
            {"segment_index", "language", "start_seconds", "end_seconds", "text"}
        ),
    )
    commit_or_conflict(db, "Update conflicts with transcription constraints.")
    db.refresh(item)
    return item


def delete_transcription(db: Session, transcription_id: int) -> None:
    item = get_transcription(db, transcription_id)
    db.delete(item)
    db.commit()


# --- Evidence ---


def create_evidence(db: Session, payload: EvidenceCreate) -> Evidence:
    get_recording(db, payload.recording_id)
    _validate_plan_for_recording(
        db,
        recording_id=payload.recording_id,
        analysis_plan_id=payload.analysis_plan_id,
    )
    item = Evidence(**payload.model_dump())
    db.add(item)
    commit_or_conflict(db, "Failed to create evidence due to a constraint conflict.")
    db.refresh(item)
    return item


def list_evidence(
    db: Session,
    *,
    recording_id: int | None = None,
    analysis_plan_id: int | None = None,
    evidence_type: str | None = None,
    source: str | None = None,
    search: str | None = None,
    sort_by: str = "start_seconds",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Evidence], int]:
    stmt = select(Evidence)
    if recording_id is not None:
        stmt = stmt.where(Evidence.recording_id == recording_id)
    if analysis_plan_id is not None:
        stmt = stmt.where(Evidence.analysis_plan_id == analysis_plan_id)
    if evidence_type:
        stmt = stmt.where(Evidence.evidence_type == evidence_type)
    if source:
        stmt = stmt.where(Evidence.source == source.strip())
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(Evidence.summary.ilike(pattern, escape="\\"))

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, EVIDENCE_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, Evidence.id.asc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def get_evidence(db: Session, evidence_id: int) -> Evidence:
    item = db.get(Evidence, evidence_id)
    if item is None:
        raise NotFoundError(f"Evidence {evidence_id} not found.")
    return item


def update_evidence(
    db: Session,
    evidence_id: int,
    payload: EvidenceUpdate,
) -> Evidence:
    item = get_evidence(db, evidence_id)
    updates = payload.model_dump(exclude_unset=True)

    effective_start = updates["start_seconds"] if "start_seconds" in updates else item.start_seconds
    effective_end = updates["end_seconds"] if "end_seconds" in updates else item.end_seconds
    if effective_start is None or effective_end is None:
        raise ValidationError("start_seconds and end_seconds cannot be null.")
    _validate_time_window(effective_start, effective_end)

    if "analysis_plan_id" in updates:
        _validate_plan_for_recording(
            db,
            recording_id=item.recording_id,
            analysis_plan_id=updates["analysis_plan_id"],
        )

    apply_updates(
        item,
        updates,
        non_nullable_fields=frozenset(
            {"evidence_type", "start_seconds", "end_seconds", "source", "summary"}
        ),
    )
    commit_or_conflict(db, "Update conflicts with evidence constraints.")
    db.refresh(item)
    return item


def delete_evidence(db: Session, evidence_id: int) -> None:
    item = get_evidence(db, evidence_id)
    db.delete(item)
    db.commit()


# --- Gameplay Events ---


def create_gameplay_event(db: Session, payload: GameplayEventCreate) -> GameplayEvent:
    get_recording(db, payload.recording_id)
    _validate_plan_for_recording(
        db,
        recording_id=payload.recording_id,
        analysis_plan_id=payload.analysis_plan_id,
    )
    _validate_evidence_for_event(
        db,
        recording_id=payload.recording_id,
        analysis_plan_id=payload.analysis_plan_id,
        evidence_id=payload.evidence_id,
    )
    item = GameplayEvent(**payload.model_dump())
    db.add(item)
    commit_or_conflict(db, "Failed to create gameplay event due to a constraint conflict.")
    db.refresh(item)
    return item


def list_gameplay_events(
    db: Session,
    *,
    recording_id: int | None = None,
    analysis_plan_id: int | None = None,
    evidence_id: int | None = None,
    event_type: str | None = None,
    decision: str | None = None,
    source: str | None = None,
    search: str | None = None,
    sort_by: str = "start_seconds",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[GameplayEvent], int]:
    stmt = select(GameplayEvent)
    if recording_id is not None:
        stmt = stmt.where(GameplayEvent.recording_id == recording_id)
    if analysis_plan_id is not None:
        stmt = stmt.where(GameplayEvent.analysis_plan_id == analysis_plan_id)
    if evidence_id is not None:
        stmt = stmt.where(GameplayEvent.evidence_id == evidence_id)
    if event_type:
        stmt = stmt.where(GameplayEvent.event_type == event_type.strip())
    if decision:
        stmt = stmt.where(GameplayEvent.decision == decision)
    if source:
        stmt = stmt.where(GameplayEvent.source == source.strip())
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                GameplayEvent.label.ilike(pattern, escape="\\"),
                GameplayEvent.notes.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, GAMEPLAY_EVENT_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, GameplayEvent.id.asc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def get_gameplay_event(db: Session, event_id: int) -> GameplayEvent:
    item = db.get(GameplayEvent, event_id)
    if item is None:
        raise NotFoundError(f"Gameplay event {event_id} not found.")
    return item


def update_gameplay_event(
    db: Session,
    event_id: int,
    payload: GameplayEventUpdate,
) -> GameplayEvent:
    item = get_gameplay_event(db, event_id)
    updates = payload.model_dump(exclude_unset=True)

    effective_start = updates["start_seconds"] if "start_seconds" in updates else item.start_seconds
    effective_end = updates["end_seconds"] if "end_seconds" in updates else item.end_seconds
    if effective_start is None or effective_end is None:
        raise ValidationError("start_seconds and end_seconds cannot be null.")
    _validate_time_window(effective_start, effective_end)

    effective_plan_id = (
        updates["analysis_plan_id"] if "analysis_plan_id" in updates else item.analysis_plan_id
    )
    effective_evidence_id = updates["evidence_id"] if "evidence_id" in updates else item.evidence_id

    if "analysis_plan_id" in updates:
        _validate_plan_for_recording(
            db,
            recording_id=item.recording_id,
            analysis_plan_id=effective_plan_id,
        )
    if "evidence_id" in updates or "analysis_plan_id" in updates:
        _validate_evidence_for_event(
            db,
            recording_id=item.recording_id,
            analysis_plan_id=effective_plan_id,
            evidence_id=effective_evidence_id,
        )

    apply_updates(
        item,
        updates,
        non_nullable_fields=frozenset(
            {"event_type", "label", "start_seconds", "end_seconds", "decision", "source"}
        ),
    )
    commit_or_conflict(db, "Update conflicts with gameplay event constraints.")
    db.refresh(item)
    return item


def delete_gameplay_event(db: Session, event_id: int) -> None:
    item = get_gameplay_event(db, event_id)
    db.delete(item)
    db.commit()


# --- Visual Samplings ---


def create_visual_sampling(db: Session, payload: VisualSamplingCreate) -> VisualSampling:
    get_recording(db, payload.recording_id)
    _validate_plan_for_recording(
        db,
        recording_id=payload.recording_id,
        analysis_plan_id=payload.analysis_plan_id,
    )
    item = VisualSampling(**payload.model_dump())
    db.add(item)
    commit_or_conflict(db, "Failed to create visual sampling due to a constraint conflict.")
    db.refresh(item)
    return item


def list_visual_samplings(
    db: Session,
    *,
    recording_id: int | None = None,
    analysis_plan_id: int | None = None,
    strategy: str | None = None,
    sha256: str | None = None,
    sort_by: str = "timestamp_seconds",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[VisualSampling], int]:
    stmt = select(VisualSampling)
    if recording_id is not None:
        stmt = stmt.where(VisualSampling.recording_id == recording_id)
    if analysis_plan_id is not None:
        stmt = stmt.where(VisualSampling.analysis_plan_id == analysis_plan_id)
    if strategy:
        stmt = stmt.where(VisualSampling.strategy == strategy)
    if sha256:
        try:
            normalized_sha = validate_sha256_hex(sha256)
        except ValueError as exc:
            raise ValidationError(str(exc)) from exc
        stmt = stmt.where(VisualSampling.sha256 == normalized_sha)

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, VISUAL_SAMPLING_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, VisualSampling.id.asc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def get_visual_sampling(db: Session, sampling_id: int) -> VisualSampling:
    item = db.get(VisualSampling, sampling_id)
    if item is None:
        raise NotFoundError(f"Visual sampling {sampling_id} not found.")
    return item


def update_visual_sampling(
    db: Session,
    sampling_id: int,
    payload: VisualSamplingUpdate,
) -> VisualSampling:
    item = get_visual_sampling(db, sampling_id)
    updates = payload.model_dump(exclude_unset=True)
    if "analysis_plan_id" in updates:
        _validate_plan_for_recording(
            db,
            recording_id=item.recording_id,
            analysis_plan_id=updates["analysis_plan_id"],
        )
    apply_updates(
        item,
        updates,
        non_nullable_fields=frozenset({"strategy", "timestamp_seconds"}),
    )
    commit_or_conflict(db, "Update conflicts with visual sampling constraints.")
    db.refresh(item)
    return item


def delete_visual_sampling(db: Session, sampling_id: int) -> None:
    item = get_visual_sampling(db, sampling_id)
    db.delete(item)
    db.commit()


# --- Aggregated Analysis Reads ---


def get_analysis_plan_results(db: Session, plan_id: int) -> dict[str, Any]:
    plan = get_analysis_plan(db, plan_id)
    return {"analysis_plan": plan, **_collect_records_for_plan_ids(db, [plan.id])}


def get_recording_analysis(db: Session, recording_id: int) -> dict[str, Any]:
    get_recording(db, recording_id)
    plans = list(
        db.execute(
            select(AnalysisPlan)
            .where(AnalysisPlan.recording_id == recording_id)
            .order_by(AnalysisPlan.version.desc(), AnalysisPlan.id.desc())
        )
        .scalars()
        .all()
    )
    transcriptions = list(
        db.execute(
            select(Transcription)
            .where(Transcription.recording_id == recording_id)
            .order_by(Transcription.start_seconds.asc(), Transcription.segment_index.asc(), Transcription.id.asc())
        )
        .scalars()
        .all()
    )
    evidence_items = list(
        db.execute(
            select(Evidence)
            .where(Evidence.recording_id == recording_id)
            .order_by(Evidence.start_seconds.asc(), Evidence.id.asc())
        )
        .scalars()
        .all()
    )
    gameplay_events = list(
        db.execute(
            select(GameplayEvent)
            .where(GameplayEvent.recording_id == recording_id)
            .order_by(GameplayEvent.start_seconds.asc(), GameplayEvent.id.asc())
        )
        .scalars()
        .all()
    )
    visual_samplings = list(
        db.execute(
            select(VisualSampling)
            .where(VisualSampling.recording_id == recording_id)
            .order_by(VisualSampling.timestamp_seconds.asc(), VisualSampling.id.asc())
        )
        .scalars()
        .all()
    )
    return {
        "recording_id": recording_id,
        "analysis_plans": plans,
        "transcriptions": transcriptions,
        "evidence_items": evidence_items,
        "gameplay_events": gameplay_events,
        "visual_samplings": visual_samplings,
    }


def get_project_analysis(db: Session, project_id: int) -> dict[str, Any]:
    plans = list_project_analysis_plans(db, project_id)
    plan_ids = [plan.id for plan in plans]
    return {
        "project_id": project_id,
        "analysis_plans": plans,
        **_collect_records_for_plan_ids(db, plan_ids),
    }


def get_production_analysis(db: Session, production_id: int) -> dict[str, Any]:
    production = get_production(db, production_id)
    plan = get_analysis_plan(db, production.analysis_plan_id) if production.analysis_plan_id else None
    plan_ids = [plan.id] if plan is not None else []
    return {
        "production_id": production.id,
        "project_id": production.project_id,
        "deliverable_id": production.deliverable_id,
        "analysis_plan": plan,
        **_collect_records_for_plan_ids(db, plan_ids),
    }
