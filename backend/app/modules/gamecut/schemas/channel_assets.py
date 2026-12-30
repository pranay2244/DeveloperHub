from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import Field, field_validator

from app.modules.gamecut.schemas.common import (
    ChannelAssetSource,
    ChannelAssetStatus,
    ChannelAssetType,
    OrmSchema,
    validate_safe_file_path,
    validate_safe_filename,
    validate_sha256_hex,
)


class ChannelAssetCreate(OrmSchema):
    project_id: int | None = Field(default=None, ge=1)
    deliverable_id: int | None = Field(default=None, ge=1)
    production_id: int | None = Field(default=None, ge=1)
    asset_type: ChannelAssetType
    platform: str = Field(default="youtube", min_length=1, max_length=32)
    label: str = Field(..., min_length=1, max_length=200)
    filename: str | None = Field(default=None, max_length=255)
    file_path: str | None = Field(default=None, max_length=1024)
    mime_type: str | None = Field(default=None, max_length=120)
    file_size_bytes: int | None = Field(default=None, ge=0)
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    sha256: str | None = Field(default=None, max_length=64)
    source: ChannelAssetSource = "generated"
    is_primary: bool = False
    status: ChannelAssetStatus = "ready"
    metadata_json: dict[str, Any] | None = None

    @field_validator("filename")
    @classmethod
    def _validate_filename(cls, value: str | None) -> str | None:
        return validate_safe_filename(value)

    @field_validator("file_path")
    @classmethod
    def _validate_file_path(cls, value: str | None) -> str | None:
        return validate_safe_file_path(value)

    @field_validator("sha256")
    @classmethod
    def _validate_sha256(cls, value: str | None) -> str | None:
        return validate_sha256_hex(value)


class ChannelAssetUpdate(OrmSchema):
    project_id: int | None = Field(default=None, ge=1)
    deliverable_id: int | None = Field(default=None, ge=1)
    production_id: int | None = Field(default=None, ge=1)
    asset_type: ChannelAssetType | None = None
    platform: str | None = Field(default=None, min_length=1, max_length=32)
    label: str | None = Field(default=None, min_length=1, max_length=200)
    filename: str | None = Field(default=None, max_length=255)
    file_path: str | None = Field(default=None, max_length=1024)
    mime_type: str | None = Field(default=None, max_length=120)
    file_size_bytes: int | None = Field(default=None, ge=0)
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    sha256: str | None = Field(default=None, max_length=64)
    source: ChannelAssetSource | None = None
    is_primary: bool | None = None
    status: ChannelAssetStatus | None = None
    metadata_json: dict[str, Any] | None = None

    @field_validator("filename")
    @classmethod
    def _validate_filename(cls, value: str | None) -> str | None:
        return validate_safe_filename(value)

    @field_validator("file_path")
    @classmethod
    def _validate_file_path(cls, value: str | None) -> str | None:
        return validate_safe_file_path(value)

    @field_validator("sha256")
    @classmethod
    def _validate_sha256(cls, value: str | None) -> str | None:
        return validate_sha256_hex(value)


class ChannelAssetResponse(OrmSchema):
    id: int
    project_id: int | None
    deliverable_id: int | None
    production_id: int | None
    asset_type: ChannelAssetType
    platform: str
    label: str
    filename: str | None
    file_path: str | None
    mime_type: str | None
    file_size_bytes: int | None
    width: int | None
    height: int | None
    sha256: str | None
    source: ChannelAssetSource
    is_primary: bool
    status: ChannelAssetStatus
    metadata_json: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime
