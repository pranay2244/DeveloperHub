from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

import re
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator, model_validator

from app.modules.gamecut.schemas.common import (
    FileVersionRole,
    OrmSchema,
    RecordingAvailability,
    RecordingReviewStatus,
    VolumeType,
)

_GAME_SLUG_RE = re.compile(r"^[a-z0-9]+(?:[-_][a-z0-9]+)*$")


def _normalize_game_slug(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lower()
    if not cleaned:
        raise ValueError("Slug cannot be empty.")
    if not _GAME_SLUG_RE.fullmatch(cleaned):
        raise ValueError(
            "Slug must be URL-safe (lowercase letters, numbers, hyphens, or underscores)."
        )
    return cleaned


def _normalize_game_title(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Title cannot be empty.")
    return cleaned


def _normalize_game_image_url(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 2048:
        raise ValueError("Image URL must be 2048 characters or fewer.")
    if "\x00" in cleaned or "\r" in cleaned or "\n" in cleaned:
        raise ValueError("Image URL contains invalid control characters.")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Image URL must be a valid http:// or https:// URL.")
    return cleaned


# --- Games ---


class GameCreate(OrmSchema):
    slug: str = Field(..., min_length=1, max_length=120)
    title: str = Field(..., min_length=1, max_length=200)
    platform: str | None = Field(default=None, max_length=64)
    genre: str | None = Field(default=None, max_length=100)
    developer: str | None = Field(default=None, max_length=150)
    release_year: int | None = Field(default=None, ge=1950, le=2100)
    description: str | None = None
    default_tags: list[str] | None = None
    image_url: str | None = Field(default=None, max_length=2048)

    @field_validator("slug")
    @classmethod
    def _validate_slug(cls, value: str) -> str:
        result = _normalize_game_slug(value)
        assert result is not None
        return result

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = _normalize_game_title(value)
        assert result is not None
        return result

    @field_validator("image_url")
    @classmethod
    def _validate_image_url(cls, value: str | None) -> str | None:
        return _normalize_game_image_url(value)


class GameUpdate(OrmSchema):
    slug: str | None = Field(default=None, min_length=1, max_length=120)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    platform: str | None = Field(default=None, max_length=64)
    genre: str | None = Field(default=None, max_length=100)
    developer: str | None = Field(default=None, max_length=150)
    release_year: int | None = Field(default=None, ge=1950, le=2100)
    description: str | None = None
    default_tags: list[str] | None = None
    image_url: str | None = Field(default=None, max_length=2048)
    # Only explicit null is allowed here to clear a managed upload; keys are server-generated.
    image_asset_key: str | None = None

    @field_validator("slug")
    @classmethod
    def _validate_slug(cls, value: str | None) -> str | None:
        return _normalize_game_slug(value)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        return _normalize_game_title(value)

    @field_validator("image_url")
    @classmethod
    def _validate_image_url(cls, value: str | None) -> str | None:
        return _normalize_game_image_url(value)

    @field_validator("image_asset_key")
    @classmethod
    def _validate_asset_key(cls, value: str | None) -> str | None:
        if value is not None:
            raise ValueError(
                "Managed image asset keys cannot be set directly; use the image upload endpoint."
            )
        return None


class GameResponse(OrmSchema):
    id: int
    slug: str
    title: str
    platform: str | None
    genre: str | None
    developer: str | None
    release_year: int | None
    description: str | None
    default_tags: list[str] | None
    image_url: str | None = None
    image_asset_key: str | None = None
    resolved_image_url: str | None = None
    created_at: datetime
    updated_at: datetime

    @model_validator(mode="after")
    def _populate_resolved_image_url(self) -> GameResponse:
        if self.image_asset_key:
            self.resolved_image_url = (
                f"/api/gamecut/games/{self.id}/image?v={self.image_asset_key}"
            )
        else:
            self.resolved_image_url = None
        # Never expose original external URLs in API responses; all images are served by StudioDeck.
        self.image_url = None
        return self


# --- Storage Volumes ---


class StorageVolumeCreate(OrmSchema):
    name: str = Field(..., min_length=1, max_length=120)
    volume_key: str = Field(..., min_length=1, max_length=120)
    mount_path: str = Field(..., min_length=1, max_length=512)
    volume_type: VolumeType = "local"
    # Never assume a newly registered volume is mounted or reachable.
    is_online: bool = False
    is_default: bool = False
    total_bytes: int | None = Field(default=None, ge=0)
    free_bytes: int | None = Field(default=None, ge=0)
    last_scanned_at: datetime | None = None
    notes: str | None = None


class StorageVolumeUpdate(OrmSchema):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    volume_key: str | None = Field(default=None, min_length=1, max_length=120)
    mount_path: str | None = Field(default=None, min_length=1, max_length=512)
    volume_type: VolumeType | None = None
    is_online: bool | None = None
    is_default: bool | None = None
    total_bytes: int | None = Field(default=None, ge=0)
    free_bytes: int | None = Field(default=None, ge=0)
    last_scanned_at: datetime | None = None
    notes: str | None = None


class StorageVolumeResponse(OrmSchema):
    id: int
    name: str
    volume_key: str
    mount_path: str
    volume_type: VolumeType
    is_online: bool
    is_default: bool
    # Explicitly marks that the backend has not probed the physical filesystem mount.
    mount_verified: bool = False
    total_bytes: int | None
    free_bytes: int | None
    last_scanned_at: datetime | None
    notes: str | None
    created_at: datetime
    updated_at: datetime


# --- Media Metadata & Recording File Versions ---


class MediaMetadataPayload(OrmSchema):
    container_format: str | None = Field(default=None, max_length=64)
    video_codec: str | None = Field(default=None, max_length=64)
    video_profile: str | None = Field(default=None, max_length=64)
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    fps: float | None = Field(default=None, gt=0)
    frame_count: int | None = Field(default=None, ge=0)
    bit_rate_bps: int | None = Field(default=None, ge=0)
    pixel_format: str | None = Field(default=None, max_length=64)
    color_space: str | None = Field(default=None, max_length=64)
    color_transfer: str | None = Field(default=None, max_length=64)
    color_primaries: str | None = Field(default=None, max_length=64)
    is_hdr: bool = False
    hdr_format: str | None = Field(default=None, max_length=64)
    audio_codec: str | None = Field(default=None, max_length=64)
    audio_sample_rate_hz: int | None = Field(default=None, gt=0)
    audio_channels: int | None = Field(default=None, gt=0)
    audio_track_count: int | None = Field(default=None, ge=0)
    subtitle_track_count: int | None = Field(default=None, ge=0)
    raw_probe_json: dict[str, Any] | None = None
    probed_at: datetime | None = None


class MediaMetadataResponse(MediaMetadataPayload):
    id: int
    recording_id: int
    created_at: datetime
    updated_at: datetime


class RecordingFileVersionCreate(OrmSchema):
    storage_volume_id: int | None = None
    version_number: int = Field(..., ge=1)
    role: FileVersionRole = "source"
    relative_path: str = Field(..., min_length=1, max_length=1024)
    filename: str = Field(..., min_length=1, max_length=255)
    sha256: str | None = Field(default=None, max_length=64)
    file_size_bytes: int | None = Field(default=None, ge=0)
    duration_seconds: float | None = Field(default=None, ge=0)
    is_current: bool = False
    is_available: bool = False
    notes: str | None = None


class RecordingFileVersionResponse(OrmSchema):
    id: int
    recording_id: int
    storage_volume_id: int | None
    version_number: int
    role: FileVersionRole
    relative_path: str
    filename: str
    sha256: str | None
    file_size_bytes: int | None
    duration_seconds: float | None
    is_current: bool
    is_available: bool
    file_verified: bool = False
    notes: str | None
    created_at: datetime
    updated_at: datetime


# --- Recordings ---


class RecordingCreate(OrmSchema):
    game_id: int | None = None
    storage_volume_id: int | None = None
    filename: str = Field(..., min_length=1, max_length=255)
    original_filename: str | None = Field(default=None, max_length=255)
    relative_path: str = Field(..., min_length=1, max_length=1024)
    sha256: str | None = Field(default=None, max_length=64)
    file_size_bytes: int | None = Field(default=None, ge=0)
    duration_seconds: float | None = Field(default=None, ge=0)
    # Default to pending_ingest so metadata registration does not claim disk presence.
    availability: RecordingAvailability = "pending_ingest"
    review_status: RecordingReviewStatus = "unreviewed"
    recorded_at: datetime | None = None
    ingested_at: datetime | None = None
    is_deleted: bool = False
    notes: str | None = None
    media_metadata: MediaMetadataPayload | None = None
    file_versions: list[RecordingFileVersionCreate] | None = None


class RecordingUpdate(OrmSchema):
    game_id: int | None = None
    storage_volume_id: int | None = None
    filename: str | None = Field(default=None, min_length=1, max_length=255)
    original_filename: str | None = Field(default=None, max_length=255)
    relative_path: str | None = Field(default=None, min_length=1, max_length=1024)
    sha256: str | None = Field(default=None, max_length=64)
    file_size_bytes: int | None = Field(default=None, ge=0)
    duration_seconds: float | None = Field(default=None, ge=0)
    availability: RecordingAvailability | None = None
    review_status: RecordingReviewStatus | None = None
    recorded_at: datetime | None = None
    ingested_at: datetime | None = None
    is_deleted: bool | None = None
    notes: str | None = None
    media_metadata: MediaMetadataPayload | None = None


class RecordingSummaryResponse(OrmSchema):
    id: int
    game_id: int | None
    storage_volume_id: int | None
    filename: str
    relative_path: str
    duration_seconds: float | None
    file_size_bytes: int | None
    availability: RecordingAvailability
    review_status: RecordingReviewStatus
    file_verified: bool = False


class RecordingResponse(BaseModel):
    model_config = OrmSchema.model_config

    id: int
    game_id: int | None
    storage_volume_id: int | None
    filename: str
    original_filename: str | None
    relative_path: str
    sha256: str | None
    file_size_bytes: int | None
    duration_seconds: float | None
    availability: RecordingAvailability
    review_status: RecordingReviewStatus
    recorded_at: datetime | None
    ingested_at: datetime | None
    is_deleted: bool
    file_verified: bool = False
    notes: str | None
    media_metadata: MediaMetadataResponse | None = None
    file_versions: list[RecordingFileVersionResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


# --- Recording Import & Storage Discovery ---


class StorageMediaFileResponse(BaseModel):
    relative_path: str
    filename: str
    extension: str
    file_size_bytes: int
    modified_at: datetime
    storage_volume_id: int | None
    already_imported: bool
    existing_recording_id: int | None = None


class StorageFileListResponse(BaseModel):
    storage_volume_id: int | None
    volume_name: str
    subpath: str | None = None
    items: list[StorageMediaFileResponse] = Field(default_factory=list)
    total: int
    truncated: bool = False
    allowed_extensions: list[str] = Field(default_factory=list)


class RecordingImportRequest(OrmSchema):
    storage_volume_id: int | None = Field(default=None, ge=1)
    relative_paths: list[str] = Field(..., min_length=1, max_length=200)
    game_id: int | None = Field(default=None, ge=1)
    notes: str | None = None
    probe_metadata: bool = True


ImportItemStatus = Literal["imported", "skipped_duplicate", "error"]


class RecordingImportItemResult(BaseModel):
    relative_path: str
    filename: str
    status: ImportItemStatus
    recording_id: int | None = None
    reason: str | None = None
    recording: RecordingResponse | None = None


class RecordingImportResponse(BaseModel):
    imported_count: int
    skipped_count: int
    error_count: int
    results: list[RecordingImportItemResult] = Field(default_factory=list)
