"""Initial baseline schema for unified DeveloperHub database.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-27 00:00:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "0001_initial_schema"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Phase 1 establishes the single Alembic version table and SQLite database.
    # Module tables (GameCut, CodeAcademy, shared) will be added in subsequent revisions.
    pass


def downgrade() -> None:
    pass
