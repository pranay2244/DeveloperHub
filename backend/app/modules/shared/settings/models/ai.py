"""AI provider and task-specific routing ORM models (no API keys stored here)."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import Boolean, CheckConstraint, DateTime, Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.shared.settings.models.common import utcnow

if TYPE_CHECKING:
    from app.modules.shared.settings.models.vault import VaultCredential

AI_PROVIDER_TYPES: tuple[str, ...] = ("ollama", "openai", "anthropic", "gemini", "custom")


class AIProvider(Base):
    """Configured AI provider metadata (API keys live only in VaultCredential)."""

    __tablename__ = "settings_ai_providers"
    __table_args__ = (
        CheckConstraint("length(trim(provider_key)) > 0", name="key_non_empty"),
        CheckConstraint(
            "provider_type IN ('ollama', 'openai', 'anthropic', 'gemini', 'custom')",
            name="type_valid",
        ),
        CheckConstraint("length(trim(display_name)) > 0", name="name_non_empty"),
        CheckConstraint("timeout_seconds > 0 AND timeout_seconds <= 600", name="timeout_range"),
        CheckConstraint(
            "max_output_tokens IS NULL OR (max_output_tokens >= 1 AND max_output_tokens <= 1048576)",
            name="max_tokens_range",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    provider_key: Mapped[str] = mapped_column(String(80), unique=True, index=True, nullable=False)
    provider_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    base_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    api_key_cred_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_vault_credentials.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    default_model: Mapped[str | None] = mapped_column(String(160), nullable=True)
    timeout_seconds: Mapped[float] = mapped_column(Float, default=60.0, nullable=False)
    max_output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    config_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    last_health_check_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    api_key_credential: Mapped[VaultCredential | None] = relationship(
        "VaultCredential",
        foreign_keys=[api_key_cred_id],
    )
    task_routes: Mapped[list[AITaskRoute]] = relationship(
        "AITaskRoute",
        back_populates="provider",
        passive_deletes=True,
    )

    def __repr__(self) -> str:
        return (
            f"AIProvider(id={self.id!r}, provider_key={self.provider_key!r}, "
            f"provider_type={self.provider_type!r}, is_enabled={self.is_enabled!r})"
        )


class AITaskRoute(Base):
    """Task-specific model routing pointing at an AIProvider (non-secret config only)."""

    __tablename__ = "settings_ai_task_routes"
    __table_args__ = (
        CheckConstraint("length(trim(task_key)) > 0", name="task_key_non_empty"),
        CheckConstraint("length(trim(model_name)) > 0", name="model_non_empty"),
        CheckConstraint(
            "temperature IS NULL OR (temperature >= 0.0 AND temperature <= 2.0)",
            name="temp_range",
        ),
        CheckConstraint(
            "timeout_seconds IS NULL OR (timeout_seconds > 0 AND timeout_seconds <= 600)",
            name="timeout_range",
        ),
        CheckConstraint(
            "max_output_tokens IS NULL OR (max_output_tokens >= 1 AND max_output_tokens <= 1048576)",
            name="max_tokens_range",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_key: Mapped[str] = mapped_column(String(80), unique=True, index=True, nullable=False)
    provider_id: Mapped[int] = mapped_column(
        ForeignKey("settings_ai_providers.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    model_name: Mapped[str] = mapped_column(String(160), nullable=False)
    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)
    timeout_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    config_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    provider: Mapped[AIProvider] = relationship(
        "AIProvider",
        back_populates="task_routes",
    )

    def __repr__(self) -> str:
        return (
            f"AITaskRoute(id={self.id!r}, task_key={self.task_key!r}, "
            f"provider_id={self.provider_id!r}, model_name={self.model_name!r})"
        )
