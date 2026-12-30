"""Create pipeline_links cross-module orchestration link table.

Revision ID: 0008_pipeline_links
Revises: 0007_youtube_analytics
Create Date: 2026-12-28 06:18:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0008_pipeline_links"
down_revision: str | Sequence[str] | None = "0007_youtube_analytics"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "pipeline_links",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("content_piece_id", sa.Integer(), nullable=False),
        sa.Column("production_run_id", sa.Integer(), nullable=True),
        sa.Column("gamecut_project_id", sa.Integer(), nullable=True),
        sa.Column("gamecut_deliverable_id", sa.Integer(), nullable=True),
        sa.Column("gamecut_production_id", sa.Integer(), nullable=True),
        sa.Column("vision_review_id", sa.Integer(), nullable=True),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "role IN ('primary', 'derived_short', 'teaser')",
            name="ck_pipeline_links_role_valid",
        ),
        sa.CheckConstraint(
            "content_piece_id >= 1",
            name="ck_pipeline_links_content_piece_id_positive",
        ),
        sa.CheckConstraint(
            "production_run_id IS NULL OR production_run_id >= 1",
            name="ck_pipeline_links_production_run_id_positive",
        ),
        sa.CheckConstraint(
            "gamecut_project_id IS NULL OR gamecut_project_id >= 1",
            name="ck_pipeline_links_gamecut_project_id_positive",
        ),
        sa.CheckConstraint(
            "gamecut_deliverable_id IS NULL OR gamecut_deliverable_id >= 1",
            name="ck_pipeline_links_gamecut_deliverable_id_positive",
        ),
        sa.CheckConstraint(
            "gamecut_production_id IS NULL OR gamecut_production_id >= 1",
            name="ck_pipeline_links_gamecut_production_id_positive",
        ),
        sa.CheckConstraint(
            "vision_review_id IS NULL OR vision_review_id >= 1",
            name="ck_pipeline_links_vision_review_id_positive",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_pipeline_links"),
    )
    op.create_index(
        "ix_pipeline_links_content_piece_id",
        "pipeline_links",
        ["content_piece_id"],
        unique=False,
    )
    op.create_index(
        "ix_pipeline_links_production_run_id",
        "pipeline_links",
        ["production_run_id"],
        unique=False,
    )
    op.create_index(
        "ix_pipeline_links_gamecut_project_id",
        "pipeline_links",
        ["gamecut_project_id"],
        unique=False,
    )
    op.create_index(
        "ix_pipeline_links_gamecut_deliverable_id",
        "pipeline_links",
        ["gamecut_deliverable_id"],
        unique=False,
    )
    op.create_index(
        "ix_pipeline_links_gamecut_production_id",
        "pipeline_links",
        ["gamecut_production_id"],
        unique=False,
    )
    op.create_index(
        "ix_pipeline_links_vision_review_id",
        "pipeline_links",
        ["vision_review_id"],
        unique=False,
    )
    op.create_index(
        "ix_pipeline_links_role",
        "pipeline_links",
        ["role"],
        unique=False,
    )
    op.create_index(
        "uq_pipeline_links_run_primary",
        "pipeline_links",
        ["production_run_id"],
        unique=True,
        sqlite_where=sa.text("production_run_id IS NOT NULL AND role = 'primary'"),
        postgresql_where=sa.text("production_run_id IS NOT NULL AND role = 'primary'"),
    )
    op.create_index(
        "uq_pipeline_links_run_deliverable",
        "pipeline_links",
        ["production_run_id", "gamecut_deliverable_id"],
        unique=True,
        sqlite_where=sa.text("production_run_id IS NOT NULL AND gamecut_deliverable_id IS NOT NULL"),
        postgresql_where=sa.text("production_run_id IS NOT NULL AND gamecut_deliverable_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_pipeline_links_run_deliverable", table_name="pipeline_links")
    op.drop_index("uq_pipeline_links_run_primary", table_name="pipeline_links")
    op.drop_index("ix_pipeline_links_role", table_name="pipeline_links")
    op.drop_index("ix_pipeline_links_vision_review_id", table_name="pipeline_links")
    op.drop_index("ix_pipeline_links_gamecut_production_id", table_name="pipeline_links")
    op.drop_index("ix_pipeline_links_gamecut_deliverable_id", table_name="pipeline_links")
    op.drop_index("ix_pipeline_links_gamecut_project_id", table_name="pipeline_links")
    op.drop_index("ix_pipeline_links_production_run_id", table_name="pipeline_links")
    op.drop_index("ix_pipeline_links_content_piece_id", table_name="pipeline_links")
    op.drop_table("pipeline_links")
