from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

import re
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_serializer, field_validator, model_validator

from app.modules.gamecut.schemas.common import (
    FileVersionRole,
    FingerprintStatus,
    OrmSchema,
    RecordingAvailability,
    RecordingReviewStatus,
    RecordingWorkflowStatus,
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


StorageVolumeAccessMode = Literal["read_write", "read_only", "permission_denied", "unavailable"]


class StorageVolumeResponse(OrmSchema):
    id: int
    name: str
    volume_key: str
    mount_path: str
    volume_type: VolumeType
    is_online: bool
    is_default: bool
    # Computed from live filesystem probing against approved media roots or registered volumes.
    mount_verified: bool = False
    is_approved: bool = False
    is_writable: bool = False
    access_mode: StorageVolumeAccessMode = "unavailable"
    unavailable_reason: str | None = None
    permission_guidance: str | None = None
    total_bytes: int | None
    used_bytes: int | None = None
    free_bytes: int | None
    last_scanned_at: datetime | None
    notes: str | None
    created_at: datetime
    updated_at: datetime


class DiscoveredStorageVolumeResponse(BaseModel):
    name: str
    mount_path: str
    volume_type: VolumeType
    access_mode: StorageVolumeAccessMode
    is_writable: bool = False
    unavailable_reason: str | None = None
    permission_guidance: str | None = None
    host_app_hint: str | None = None
    total_bytes: int | None = None
    used_bytes: int | None = None
    free_bytes: int | None = None
    already_registered: bool = False
    registered_volume_id: int | None = None


class StorageVolumeRegisterRequest(OrmSchema):
    mount_path: str = Field(..., min_length=1, max_length=512)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    notes: str | None = None


class SourceFolderApproveRequest(OrmSchema):
    folder_path: str = Field(..., min_length=1, max_length=1024)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    notes: str | None = None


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


_STANDARD_RESOLUTION_LABELS: dict[tuple[int, int], str] = {
    (7680, 4320): "8K",
    (4096, 2160): "4K DCI",
    (3840, 2160): "4K",
    (2560, 1440): "1440p",
    (1920, 1080): "1080p",
    (1280, 720): "720p",
    (854, 480): "480p",
    (640, 480): "480p",
    (640, 360): "360p",
}


def format_resolution_label(width: int | None, height: int | None) -> str | None:
    """Return a concise label for standard resolutions while falling back to exact W × H."""
    if not width or not height:
        return None
    label = _STANDARD_RESOLUTION_LABELS.get((int(width), int(height)))
    if label:
        return label
    return f"{int(width)} × {int(height)}"


class MediaMetadataResponse(MediaMetadataPayload):
    id: int
    recording_id: int
    resolution_label: str | None = None
    created_at: datetime
    updated_at: datetime

    @model_validator(mode="after")
    def _populate_resolution_label(self) -> "MediaMetadataResponse":
        if self.resolution_label is None:
            self.resolution_label = format_resolution_label(self.width, self.height)
        return self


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
    workflow_status: RecordingWorkflowStatus = "active"
    completed_at: datetime | None = None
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
    workflow_status: RecordingWorkflowStatus | None = None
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
    source_path: str | None = None
    volume_identity: str | None = None
    duration_seconds: float | None
    file_size_bytes: int | None
    availability: RecordingAvailability
    fingerprint_status: FingerprintStatus = "pending"
    fingerprint_progress_pct: int | None = None
    review_status: RecordingReviewStatus
    workflow_status: RecordingWorkflowStatus = "active"
    completed_at: datetime | None = None
    file_verified: bool = False


class RecordingResponse(BaseModel):
    model_config = OrmSchema.model_config

    id: int
    game_id: int | None
    storage_volume_id: int | None
    filename: str
    original_filename: str | None
    relative_path: str
    source_path: str | None = None
    volume_identity: str | None = None
    file_extension: str | None = None
    media_type: str | None = None
    source_mtime_ns: int | None = None
    source_modified_at: datetime | None = None
    source_device_id: str | None = None
    source_inode: str | None = None
    fingerprint_status: FingerprintStatus = "pending"
    fingerprint_progress_pct: int | None = None
    fingerprint_error: str | None = None
    last_verified_at: datetime | None = None
    sha256: str | None
    file_size_bytes: int | None
    duration_seconds: float | None
    availability: RecordingAvailability
    review_status: RecordingReviewStatus
    workflow_status: RecordingWorkflowStatus = "active"
    completed_at: datetime | None = None
    recorded_at: datetime | None
    ingested_at: datetime | None
    is_deleted: bool
    file_verified: bool = False
    notes: str | None
    game_title: str | None = None
    storage_volume_name: str | None = None
    associated_project_names: list[str] = Field(default_factory=list)
    media_metadata: MediaMetadataResponse | None = None
    file_versions: list[RecordingFileVersionResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime

    @field_serializer("completed_at", "source_modified_at", "last_verified_at")
    def _serialize_utc_datetime(self, value: datetime | None) -> str | None:
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        else:
            value = value.astimezone(timezone.utc)
        return value.isoformat().replace("+00:00", "Z")


# --- Recording Import & Storage Discovery ---


class StorageMediaFileResponse(BaseModel):
    relative_path: str
    filename: str
    extension: str
    media_type: str | None = None
    file_size_bytes: int
    modified_at: datetime
    storage_volume_id: int | None
    already_imported: bool
    existing_recording_id: int | None = None


class StorageDirectoryResponse(BaseModel):
    name: str
    relative_path: str
    video_count: int = 0
    direct_video_count: int = 0
    has_subdirectories: bool = False


class StorageFileListResponse(BaseModel):
    storage_volume_id: int | None
    volume_name: str
    subpath: str | None = None
    parent_subpath: str | None = None
    recursive: bool = True
    is_writable: bool = False
    directories: list[StorageDirectoryResponse] = Field(default_factory=list)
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


# --- Source-Referenced Registration, Fingerprinting, Verification, Relink & Staging ---


class RecordingRegisterRequest(OrmSchema):
    storage_volume_id: int | None = Field(default=None, ge=1)
    relative_paths: list[str] = Field(default_factory=list, max_length=500)
    folder_subpath: str | None = None
    recursive: bool = True
    game_id: int | None = Field(default=None, ge=1)
    notes: str | None = None
    probe_metadata: bool = False
    wait_for_fingerprint: bool = False


class RecordingRegisterItemResult(BaseModel):
    relative_path: str
    source_path: str | None = None
    filename: str
    status: Literal["registered", "updated", "skipped_duplicate", "error"]
    recording_id: int | None = None
    fingerprint_status: FingerprintStatus | None = None
    reason: str | None = None
    recording: RecordingResponse | None = None


class RecordingRegisterResponse(BaseModel):
    registered_count: int
    updated_count: int = 0
    skipped_count: int
    error_count: int
    fingerprints_queued: int = 0
    results: list[RecordingRegisterItemResult] = Field(default_factory=list)


class RecordingFingerprintStatusResponse(BaseModel):
    recording_id: int
    sha256: str | None = None
    fingerprint_status: FingerprintStatus
    fingerprint_progress_pct: int | None = None
    fingerprint_error: str | None = None
    availability: RecordingAvailability
    last_verified_at: datetime | None = None


class RecordingMetadataRefreshRequest(OrmSchema):
    recording_ids: list[int] | None = Field(default=None, max_length=500)
    force: bool = False


class RecordingMetadataRefreshResponse(BaseModel):
    ffprobe_available: bool
    queued_count: int
    skipped_count: int
    recording_ids: list[int] = Field(default_factory=list)


class RecordingVerifyResponse(BaseModel):
    recording_id: int
    availability: RecordingAvailability
    fingerprint_status: FingerprintStatus
    verified: bool
    rehashed: bool = False
    reason: str
    permission_guidance: str | None = None
    source_path: str | None = None
    stored_sha256: str | None = None
    computed_sha256: str | None = None
    checked_at: datetime
    recording: RecordingResponse


class RecordingRelinkRequest(OrmSchema):
    storage_volume_id: int | None = Field(default=None, ge=1)
    relative_path: str = Field(..., min_length=1, max_length=1024)
    register_as_new: bool = False
    game_id: int | None = Field(default=None, ge=1)
    notes: str | None = None


class RecordingRelinkResponse(BaseModel):
    status: Literal["relinked", "hash_mismatch", "registered_new"]
    matched: bool
    reason: str
    stored_sha256: str | None = None
    candidate_sha256: str | None = None
    candidate_source_path: str
    recording: RecordingResponse | None = None


class RecordingBatchRelinkRequest(OrmSchema):
    storage_volume_id: int | None = Field(default=None, ge=1)
    folder_subpath: str | None = None
    recording_ids: list[int] | None = None
    recursive: bool = True


class RecordingBatchRelinkItem(BaseModel):
    recording_id: int
    filename: str
    previous_source_path: str | None = None
    new_source_path: str | None = None
    candidate_paths: list[str] = Field(default_factory=list)
    reason: str


class RecordingBatchRelinkResponse(BaseModel):
    relinked: list[RecordingBatchRelinkItem] = Field(default_factory=list)
    ambiguous: list[RecordingBatchRelinkItem] = Field(default_factory=list)
    unmatched_recordings: list[RecordingBatchRelinkItem] = Field(default_factory=list)
    unmatched_files: list[str] = Field(default_factory=list)


class RecordingStageRequest(OrmSchema):
    job_key: str = Field(..., min_length=1, max_length=120)
    recording_ids: list[int] = Field(..., min_length=1, max_length=50)
    reuse_existing: bool = True


class StagedRecordingAsset(BaseModel):
    recording_id: int
    source_path: str
    staged_path: str
    file_size_bytes: int
    sha256: str | None = None
    reused: bool = False


class RecordingStageResponse(BaseModel):
    job_key: str
    workspace_dir: str
    staged: list[StagedRecordingAsset] = Field(default_factory=list)


# --- Native OS Picker, Folder Scan, Relink-by-File & Replace Source ---


class NativePickerCapabilitiesResponse(BaseModel):
    supported: bool
    platform: str
    supports_folder: bool
    supports_file: bool
    reason: str | None = None


class NativePickerRequest(OrmSchema):
    prompt: str | None = Field(default=None, max_length=240)
    allowed_extensions: list[str] | None = None


class NativePickerResultResponse(BaseModel):
    status: Literal["selected", "cancelled", "unavailable", "permission_denied"]
    selected_path: str | None = None
    display_name: str | None = None
    reason: str | None = None


class ScanFolderRequest(OrmSchema):
    folder_path: str = Field(..., min_length=1, max_length=1024)
    recursive: bool = True
    probe_metadata: bool = False
    cursor: str | None = Field(default=None, max_length=128)
    page_size: int = Field(default=200, ge=1, le=500)


class ScannedVideoItem(BaseModel):
    relative_path: str
    relative_folder: str
    filename: str
    extension: str
    file_size_bytes: int
    modified_at: datetime
    duration_seconds: float | None = None
    width: int | None = None
    height: int | None = None
    already_registered: bool = False
    existing_recording_id: int | None = None
    thumbnail_token: str | None = None


class ScanFolderResponse(BaseModel):
    status: Literal["ok", "needs_approval", "permission_denied", "unavailable"]
    folder_path: str
    folder_name: str
    friendly_path: str
    storage_volume_id: int | None = None
    storage_volume_name: str | None = None
    needs_approval: bool = False
    approval_reason: str | None = None
    permission_guidance: str | None = None
    total_count: int = 0
    registered_count: int = 0
    new_count: int = 0
    page_size: int = 200
    offset: int = 0
    returned_count: int = 0
    has_more: bool = False
    next_cursor: str | None = None
    truncated: bool = False
    items: list[ScannedVideoItem] = Field(default_factory=list)


class RecordingRelinkByPathRequest(OrmSchema):
    candidate_path: str = Field(..., min_length=1, max_length=1024)
    notes: str | None = None


class RecordingReplaceSourceRequest(OrmSchema):
    candidate_path: str = Field(..., min_length=1, max_length=1024)
    confirmed: bool = False
    notes: str | None = None


class RecordingReplaceSourcePreview(BaseModel):
    previous_source_path: str | None = None
    previous_filename: str
    previous_file_size_bytes: int | None = None
    previous_sha256: str | None = None
    candidate_source_path: str
    candidate_filename: str
    candidate_file_size_bytes: int
    candidate_sha256: str
    hashes_match: bool
    dependent_analysis_plans_count: int = 0
    dependent_reviews_count: int = 0
    dependent_projects_count: int = 0


class RecordingReplaceSourceResponse(BaseModel):
    status: Literal["preview", "replaced", "same_file"]
    confirmed: bool
    reason: str
    stale_analysis_plans_marked: int = 0
    preview: RecordingReplaceSourcePreview
    recording: RecordingResponse | None = None

