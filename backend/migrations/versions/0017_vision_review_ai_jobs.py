"""Allow durable AI planning jobs to belong directly to Vision Reviews.

Revision ID: 0017_vision_review_ai_jobs
Revises: 0016_recording_fingerprint_tasks
Create Date: 2027-01-01 18:30:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017_vision_review_ai_jobs"
down_revision: str | Sequence[str] | None = "0016_recording_fingerprint_tasks"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("gamecut_vision_reviews") as batch_op:
        batch_op.add_column(
            sa.Column(
                "ai_analysis_generation",
                sa.Integer(),
                server_default="0",
                nullable=False,
            )
        )

    with op.batch_alter_table("gamecut_production_jobs") as batch_op:
        batch_op.alter_column(
            "production_id",
            existing_type=sa.Integer(),
            nullable=True,
        )
        batch_op.add_column(sa.Column("vision_review_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_gamecut_production_jobs_vision_review_id_gamecut_vision_reviews",
            "gamecut_vision_reviews",
            ["vision_review_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch_op.create_check_constraint(
            "ck_gamecut_production_jobs_parent_owner_valid",
            "((production_id IS NOT NULL AND vision_review_id IS NULL) OR "
            "(production_id IS NULL AND vision_review_id IS NOT NULL))",
        )
        batch_op.create_check_constraint(
            "ck_gamecut_production_jobs_review_job_type_valid",
            "vision_review_id IS NULL OR job_type = 'plan'",
        )
        batch_op.create_unique_constraint(
            "uq_gamecut_production_jobs_review_key",
            ["vision_review_id", "job_key"],
        )
        batch_op.create_index(
            "ix_gamecut_production_jobs_vision_review_id",
            ["vision_review_id"],
            unique=False,
        )


def downgrade() -> None:
    with op.batch_alter_table("gamecut_production_jobs") as batch_op:
        batch_op.drop_index("ix_gamecut_production_jobs_vision_review_id")
        batch_op.drop_constraint("uq_gamecut_production_jobs_review_key", type_="unique")
        batch_op.drop_constraint("ck_gamecut_production_jobs_review_job_type_valid", type_="check")
        batch_op.drop_constraint("ck_gamecut_production_jobs_parent_owner_valid", type_="check")
        batch_op.drop_constraint(
            "fk_gamecut_production_jobs_vision_review_id_gamecut_vision_reviews",
            type_="foreignkey",
        )
        batch_op.drop_column("vision_review_id")
        batch_op.alter_column(
            "production_id",
            existing_type=sa.Integer(),
            nullable=False,
        )

    with op.batch_alter_table("gamecut_vision_reviews") as batch_op:
        batch_op.drop_column("ai_analysis_generation")
