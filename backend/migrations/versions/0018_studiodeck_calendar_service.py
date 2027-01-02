"""Rename the legacy DeveloperHub calendar service to StudioDeck.

Revision ID: 0018_studiodeck_calendar_service
Revises: 0017_vision_review_ai_jobs
Create Date: 2027-01-02 11:45:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0018_studiodeck_calendar_service"
down_revision: str | Sequence[str] | None = "0017_vision_review_ai_jobs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Remove the old constraint first so existing rows can be renamed safely.
    with op.batch_alter_table("calendar_events") as batch_op:
        batch_op.drop_constraint("ck_calendar_events_service_valid", type_="check")

    op.execute(
        "UPDATE calendar_events SET service = 'studiodeck' "
        "WHERE service = 'developerhub'"
    )

    with op.batch_alter_table("calendar_events") as batch_op:
        batch_op.create_check_constraint(
            "ck_calendar_events_service_valid",
            "service IN ('gamecut', 'codeacademy', 'studiodeck')",
        )


def downgrade() -> None:
    with op.batch_alter_table("calendar_events") as batch_op:
        batch_op.drop_constraint("ck_calendar_events_service_valid", type_="check")

    op.execute(
        "UPDATE calendar_events SET service = 'developerhub' "
        "WHERE service = 'studiodeck'"
    )

    with op.batch_alter_table("calendar_events") as batch_op:
        batch_op.create_check_constraint(
            "ck_calendar_events_service_valid",
            "service IN ('gamecut', 'codeacademy', 'developerhub')",
        )
