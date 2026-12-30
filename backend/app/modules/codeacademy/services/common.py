from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sqlalchemy import Select, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.codeacademy.schemas.common import SortDirection
from app.modules.codeacademy.services.exceptions import ConflictError, ValidationError


def escape_like(term: str) -> str:
    """Escape SQL LIKE wildcard characters so user searches match literally."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def commit_or_conflict(db: Session, message: str) -> None:
    """Commit the current transaction, rolling back cleanly on IntegrityError."""
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(message) from exc


def apply_updates(
    instance: Any,
    updates: Mapping[str, Any],
    *,
    non_nullable_fields: frozenset[str] = frozenset(),
) -> None:
    """Apply partial PATCH updates while rejecting explicit nulls on required columns."""
    for field_name, value in updates.items():
        if value is None and field_name in non_nullable_fields:
            raise ValidationError(f"Field '{field_name}' cannot be null.")
        setattr(instance, field_name, value)


def resolve_sort_clause(
    sort_by: str,
    sort_dir: SortDirection,
    allowed_columns: Mapping[str, Any],
) -> Any:
    """Resolve a safe ORDER BY expression from an explicit column allowlist."""
    column = allowed_columns.get(sort_by)
    if column is None:
        allowed = ", ".join(sorted(allowed_columns))
        raise ValidationError(f"Unsupported sort_by '{sort_by}'. Allowed values: {allowed}.")
    return column.desc() if sort_dir == "desc" else column.asc()


def count_total(db: Session, stmt: Select[Any]) -> int:
    """Count total rows matching a filtered SELECT statement before pagination."""
    return int(db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one())
