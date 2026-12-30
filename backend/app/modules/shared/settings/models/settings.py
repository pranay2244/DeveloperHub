"""Non-secret application settings model."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.modules.shared.settings.models.common import utcnow

APP_SETTING_SCOPES: tuple[str, ...] = ("global", "gamecut", "codeacademy", "shared")
APP_SETTING_VALUE_TYPES: tuple[str, ...] = ("string", "integer", "float", "boolean", "json")


class AppSetting(Base):
    """Non-secret scoped application setting key-value record."""

    __tablename__ = "settings_app_settings"
    __table_args__ = (
        UniqueConstraint("scope", "setting_key", name="uq_settings_app_settings_scope_key"),
        CheckConstraint(
            "scope IN ('global', 'gamecut', 'codeacademy', 'shared')",
            name="scope_valid",
        ),
        CheckConstraint("length(trim(setting_key)) > 0", name="setting_key_non_empty"),
        CheckConstraint(
            "value_type IN ('string', 'integer', 'float', 'boolean', 'json')",
            name="value_type_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    scope: Mapped[str] = mapped_column(String(32), default="global", index=True, nullable=False)
    setting_key: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    value_json: Mapped[Any] = mapped_column(JSON, nullable=False)
    value_type: Mapped[str] = mapped_column(String(16), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    def __repr__(self) -> str:
        return (
            f"AppSetting(id={self.id!r}, scope={self.scope!r}, "
            f"setting_key={self.setting_key!r}, value_type={self.value_type!r})"
        )
