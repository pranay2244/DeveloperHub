from __future__ import annotations

import os
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from fastapi import UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.gamecut.models import Game
from app.modules.gamecut.services.exceptions import (
    NotFoundError,
    PayloadTooLargeError,
    UnsupportedMediaTypeError,
    ValidationError,
    VolumeUnavailableError,
)

GAME_IMAGES_SUBDIR = "game_images"

ALLOWED_IMAGE_EXTENSIONS: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
}

_CANONICAL_EXT_BY_FORMAT: dict[str, tuple[str, str]] = {
    "jpeg": (".jpg", "image/jpeg"),
    "png": (".png", "image/png"),
    "webp": (".webp", "image/webp"),
    "gif": (".gif", "image/gif"),
}

_ALLOWED_GENERIC_CONTENT_TYPES = frozenset({"", "application/octet-stream", "binary/octet-stream"})
_ASSET_KEY_RE = re.compile(r"^[a-f0-9]{32}\.(jpg|png|webp|gif)$")
_READ_CHUNK_BYTES = 64 * 1024


@dataclass(frozen=True)
class StoredGameImage:
    path: Path
    asset_key: str
    media_type: str
    file_size: int


def get_game_images_dir(settings: Settings, *, create: bool = False) -> Path:
    """Resolve the managed game images directory inside the primary approved media root."""
    roots = settings.effective_vision_review_media_roots
    if not roots:
        raise VolumeUnavailableError("No approved media storage roots are configured.")
    primary_root = roots[0].resolve()
    images_dir = (primary_root / GAME_IMAGES_SUBDIR).resolve(strict=False)
    if not images_dir.is_relative_to(primary_root) or images_dir == primary_root:
        raise ValidationError("Game images directory escapes approved media storage root.")
    if create:
        try:
            images_dir.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise VolumeUnavailableError("Game images storage directory could not be created.") from exc
    return images_dir


def validate_external_image_url(raw_url: str | None) -> str | None:
    """Validate an optional external image URL, allowing only http:// and https:// schemes."""
    if raw_url is None:
        return None
    cleaned = raw_url.strip()
    if not cleaned:
        return None
    if len(cleaned) > 2048:
        raise ValidationError("Image URL must be 2048 characters or fewer.")
    if "\x00" in cleaned or "\r" in cleaned or "\n" in cleaned:
        raise ValidationError("Image URL contains invalid control characters.")
    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.netloc:
        raise ValidationError("Image URL must be a valid http:// or https:// URL.")
    return cleaned


def validate_asset_key(asset_key: str) -> str:
    """Validate that a managed game image key matches the strict server-generated pattern."""
    cleaned = asset_key.strip()
    if not _ASSET_KEY_RE.fullmatch(cleaned):
        raise ValidationError("Invalid managed game image asset key.")
    return cleaned


def detect_image_format(header: bytes) -> str | None:
    """Identify image format from magic bytes rather than trusting client metadata."""
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if header.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "webp"
    if header.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    return None


def media_type_for_asset_key(asset_key: str) -> str:
    ext = Path(asset_key).suffix.lower()
    return ALLOWED_IMAGE_EXTENSIONS.get(ext, "application/octet-stream")


def build_game_image_endpoint(game_id: int) -> str:
    return f"/api/gamecut/games/{game_id}/image"


def resolve_game_image_path(settings: Settings, asset_key: str) -> StoredGameImage:
    """Resolve a stored game image safely within the managed game images directory."""
    safe_key = validate_asset_key(asset_key)
    images_dir = get_game_images_dir(settings, create=False)
    if not images_dir.exists() or not images_dir.is_dir():
        raise NotFoundError("Game image file not found in storage.")
    candidate = images_dir / safe_key
    if candidate.is_symlink():
        raise ValidationError("Symbolic links are not allowed for game image assets.")
    resolved = candidate.resolve(strict=False)
    if not resolved.is_relative_to(images_dir) or resolved == images_dir:
        raise ValidationError("Resolved game image path escapes managed storage directory.")
    if not resolved.exists() or not resolved.is_file():
        raise NotFoundError("Game image file not found in storage.")
    try:
        file_size = resolved.stat().st_size
    except OSError as exc:
        raise NotFoundError("Game image file could not be read.") from exc
    return StoredGameImage(
        path=resolved,
        asset_key=safe_key,
        media_type=media_type_for_asset_key(safe_key),
        file_size=file_size,
    )


def _validate_declared_upload(filename: str | None, content_type: str | None) -> str:
    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_IMAGE_EXTENSIONS))
        raise UnsupportedMediaTypeError(
            f"Unsupported image format '{ext or '(none)'}'. Allowed extensions: {allowed}."
        )
    expected_mime = ALLOWED_IMAGE_EXTENSIONS[ext]
    normalized_ct = (content_type or "").split(";", 1)[0].strip().lower()
    if normalized_ct not in _ALLOWED_GENERIC_CONTENT_TYPES and normalized_ct != expected_mime:
        raise UnsupportedMediaTypeError(
            f"Image MIME type '{normalized_ct}' does not match extension '{ext}'."
        )
    return expected_mime


async def store_uploaded_game_image(
    settings: Settings,
    upload: UploadFile,
) -> tuple[str, str]:
    """Validate and atomically store an uploaded game cover image, returning (asset_key, media_type)."""
    expected_mime = _validate_declared_upload(upload.filename, upload.content_type)
    max_bytes = settings.max_game_image_upload_bytes

    buffer = bytearray()
    while True:
        chunk = await upload.read(_READ_CHUNK_BYTES)
        if not chunk:
            break
        buffer.extend(chunk)
        if len(buffer) > max_bytes:
            raise PayloadTooLargeError(
                f"Game image exceeds maximum allowed size of {max_bytes} bytes."
            )

    if not buffer:
        raise ValidationError("Uploaded image file is empty.")

    detected = detect_image_format(bytes(buffer[:16]))
    if detected is None:
        raise UnsupportedMediaTypeError(
            "Uploaded file content is not a valid JPEG, PNG, WebP, or GIF image."
        )
    canonical_ext, canonical_mime = _CANONICAL_EXT_BY_FORMAT[detected]
    if canonical_mime != expected_mime:
        raise UnsupportedMediaTypeError(
            f"Uploaded image content ({canonical_mime}) does not match file extension ({expected_mime})."
        )

    images_dir = get_game_images_dir(settings, create=True)
    asset_key = f"{uuid.uuid4().hex}{canonical_ext}"
    temp_path = images_dir / f".tmp-{uuid.uuid4().hex}"
    target_path = images_dir / asset_key

    try:
        with temp_path.open("wb") as handle:
            handle.write(buffer)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_path, target_path)
    except OSError as exc:
        cleanup_image_file_unchecked(temp_path)
        raise VolumeUnavailableError("Failed to persist uploaded game image.") from exc

    return asset_key, canonical_mime


def cleanup_image_file_unchecked(path: Path) -> None:
    """Best-effort removal of a newly written or temp file on rollback."""
    try:
        if path.exists() and not path.is_symlink():
            path.unlink()
    except OSError:
        pass


def remove_asset_if_unreferenced(
    db: Session,
    settings: Settings,
    asset_key: str | None,
    *,
    exclude_game_id: int | None = None,
) -> bool:
    """Delete a managed game image file only when no remaining game record references it."""
    if not asset_key:
        return False
    try:
        safe_key = validate_asset_key(asset_key)
    except ValidationError:
        return False

    stmt = select(func.count(Game.id)).where(Game.image_asset_key == safe_key)
    if exclude_game_id is not None:
        stmt = stmt.where(Game.id != exclude_game_id)
    ref_count = int(db.execute(stmt).scalar_one())
    if ref_count > 0:
        return False

    try:
        images_dir = get_game_images_dir(settings, create=False)
        candidate = images_dir / safe_key
        if candidate.is_symlink():
            return False
        resolved = candidate.resolve(strict=False)
        if not resolved.is_relative_to(images_dir) or resolved == images_dir:
            return False
        if resolved.exists() and resolved.is_file():
            resolved.unlink()
            return True
    except (OSError, ValidationError, VolumeUnavailableError):
        return False
    return False
