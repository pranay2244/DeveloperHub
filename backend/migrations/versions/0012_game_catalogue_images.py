"""Add optional image_url and image_asset_key columns to gamecut_games.

Revision ID: 0012_game_catalogue_images
Revises: 0011_settings_and_credential_vault
Create Date: 2026-12-30 09:00:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0012_game_catalogue_images"
down_revision: str | Sequence[str] | None = "0011_settings_and_credential_vault"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "gamecut_games",
        sa.Column("image_url", sa.String(length=2048), nullable=True),
    )
    op.add_column(
        "gamecut_games",
        sa.Column("image_asset_key", sa.String(length=255), nullable=True),
    )


def downgrade() -> None:
    with op.batch_alter_table("gamecut_games") as batch_op:
        batch_op.drop_column("image_asset_key")
        batch_op.drop_column("image_url")
