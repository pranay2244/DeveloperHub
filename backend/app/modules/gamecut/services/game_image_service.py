from __future__ import annotations

import http.client
import io
import ipaddress
import logging
import os
import re
import socket
import ssl
import uuid
import warnings
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol
from urllib.parse import urljoin, urlparse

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

logger = logging.getLogger(__name__)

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
_REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})
_MAX_IMAGE_SINGLE_SIDE = 16_384


@dataclass(frozen=True)
class StoredGameImage:
    path: Path
    asset_key: str
    media_type: str
    file_size: int


@dataclass(frozen=True)
class RemoteFetchResponse:
    status_code: int
    headers: dict[str, str]
    body: bytes


class GameImageStorage(Protocol):
    """Abstract storage interface so managed game images can migrate to S3/object storage later."""

    def put_bytes(self, asset_key: str, data: bytes) -> None: ...

    def resolve(self, asset_key: str) -> StoredGameImage: ...

    def delete(self, asset_key: str) -> bool: ...

    def exists(self, asset_key: str) -> bool: ...


def validate_asset_key(asset_key: str) -> str:
    """Validate that a managed game image key matches the strict server-generated pattern."""
    cleaned = asset_key.strip()
    if not _ASSET_KEY_RE.fullmatch(cleaned):
        raise ValidationError("Invalid managed game image asset key.")
    return cleaned


def media_type_for_asset_key(asset_key: str) -> str:
    ext = Path(asset_key).suffix.lower()
    return ALLOWED_IMAGE_EXTENSIONS.get(ext, "application/octet-stream")


def build_game_image_endpoint(game_id: int, asset_key: str | None = None) -> str:
    base = f"/api/gamecut/games/{game_id}/image"
    if asset_key:
        return f"{base}?v={asset_key}"
    return base


def get_game_images_dir(settings: Settings, *, create: bool = False) -> Path:
    """Resolve the persistent managed game images directory."""
    raw_override = settings.game_images_storage_dir.strip()
    if raw_override:
        images_dir = settings.effective_game_images_dir
    else:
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
            raise VolumeUnavailableError(
                "Game images storage directory could not be created."
            ) from exc
    return images_dir


class LocalGameImageStorage:
    """Filesystem-backed GameImageStorage confined to the configured persistent directory."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    @property
    def root_dir(self) -> Path:
        return get_game_images_dir(self._settings, create=False)

    def _safe_target(self, asset_key: str, *, create_dir: bool) -> tuple[Path, Path, str]:
        safe_key = validate_asset_key(asset_key)
        images_dir = get_game_images_dir(self._settings, create=create_dir)
        candidate = images_dir / safe_key
        if candidate.is_symlink():
            raise ValidationError("Symbolic links are not allowed for game image assets.")
        resolved = candidate.resolve(strict=False)
        if not resolved.is_relative_to(images_dir) or resolved == images_dir:
            raise ValidationError("Resolved game image path escapes managed storage directory.")
        return images_dir, resolved, safe_key

    def put_bytes(self, asset_key: str, data: bytes) -> None:
        images_dir, target_path, _safe_key = self._safe_target(asset_key, create_dir=True)
        temp_path = images_dir / f".tmp-{uuid.uuid4().hex}"
        try:
            with temp_path.open("wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_path, target_path)
        except OSError as exc:
            cleanup_image_file_unchecked(temp_path)
            raise VolumeUnavailableError("Failed to persist game image in managed storage.") from exc

    def resolve(self, asset_key: str) -> StoredGameImage:
        images_dir, resolved, safe_key = self._safe_target(asset_key, create_dir=False)
        if not images_dir.exists() or not images_dir.is_dir():
            raise NotFoundError("Game image file not found in storage.")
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

    def delete(self, asset_key: str) -> bool:
        try:
            _images_dir, resolved, _safe_key = self._safe_target(asset_key, create_dir=False)
            if resolved.exists() and resolved.is_file():
                resolved.unlink()
                return True
        except (OSError, ValidationError, VolumeUnavailableError):
            return False
        return False

    def exists(self, asset_key: str) -> bool:
        try:
            self.resolve(asset_key)
            return True
        except (NotFoundError, ValidationError, VolumeUnavailableError):
            return False


def get_game_image_storage(settings: Settings) -> GameImageStorage:
    return LocalGameImageStorage(settings)


def validate_external_image_url(raw_url: str | None) -> str | None:
    """Validate an optional external image URL, allowing only public http:// and https:// URLs."""
    if raw_url is None:
        return None
    cleaned = raw_url.strip()
    if not cleaned:
        return None
    if len(cleaned) > 2048:
        raise ValidationError("Image URL must be 2048 characters or fewer.")
    if any(ch in cleaned for ch in ("\x00", "\r", "\n")):
        raise ValidationError("Image URL contains invalid control characters.")
    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.netloc or not parsed.hostname:
        raise ValidationError("Image URL must be a valid http:// or https:// URL.")
    if parsed.username or parsed.password:
        raise ValidationError("Image URL must not include embedded credentials.")
    hostname = parsed.hostname.strip().lower().rstrip(".")
    if hostname in {"localhost"} or hostname.endswith(".localhost") or hostname.endswith(".local"):
        raise ValidationError("Image URL host must be a public address.")
    try:
        ip_literal = ipaddress.ip_address(hostname)
    except ValueError:
        ip_literal = None
    if ip_literal is not None and not _is_public_ip(ip_literal):
        raise ValidationError("Remote image URL must point to a public IP address.")
    return cleaned


def _is_public_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    return (
        ip_obj.is_global
        and not ip_obj.is_private
        and not ip_obj.is_loopback
        and not ip_obj.is_link_local
        and not ip_obj.is_multicast
        and not ip_obj.is_reserved
        and not ip_obj.is_unspecified
    )


def _resolve_public_ip(hostname: str, port: int) -> str:
    """Resolve hostname and require every returned IP address to be globally routable."""
    # Handle IP literal directly without unnecessary DNS lookup.
    try:
        ip_literal = ipaddress.ip_address(hostname)
    except ValueError:
        ip_literal = None
    if ip_literal is not None:
        if not _is_public_ip(ip_literal):
            raise ValidationError("Remote image URL must point to a public IP address.")
        return str(ip_literal)

    try:
        addr_infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValidationError(f"Could not resolve image host '{hostname}'.") from exc

    resolved_ips: list[str] = []
    for _family, _socktype, _proto, _canonname, sockaddr in addr_infos:
        ip_str = str(sockaddr[0])
        try:
            ip_obj = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if not _is_public_ip(ip_obj):
            raise ValidationError("Remote image URL resolves to a non-public address and was blocked.")
        if ip_str not in resolved_ips:
            resolved_ips.append(ip_str)

    if not resolved_ips:
        raise ValidationError(f"Could not resolve a public address for '{hostname}'.")
    return resolved_ips[0]


def _default_pinned_http_fetch(
    *,
    scheme: str,
    hostname: str,
    port: int,
    pinned_ip: str,
    target_path: str,
    connect_timeout: float,
    read_timeout: float,
    max_bytes: int,
) -> RemoteFetchResponse:
    """Connect directly to the already-validated IP (prevents DNS rebinding) without auth headers."""
    conn: http.client.HTTPConnection | None = None
    try:
        if scheme == "https":
            ssl_ctx = ssl.create_default_context()

            class _PinnedHTTPSConnection(http.client.HTTPSConnection):
                def connect(self) -> None:
                    raw_sock = socket.create_connection(
                        (pinned_ip, self.port),
                        timeout=connect_timeout,
                    )
                    raw_sock.settimeout(read_timeout)
                    self.sock = ssl_ctx.wrap_socket(raw_sock, server_hostname=hostname)

            conn = _PinnedHTTPSConnection(hostname, port=port, timeout=connect_timeout, context=ssl_ctx)
        else:

            class _PinnedHTTPConnection(http.client.HTTPConnection):
                def connect(self) -> None:
                    raw_sock = socket.create_connection(
                        (pinned_ip, self.port),
                        timeout=connect_timeout,
                    )
                    raw_sock.settimeout(read_timeout)
                    self.sock = raw_sock

            conn = _PinnedHTTPConnection(hostname, port=port, timeout=connect_timeout)

        host_header = hostname
        if (scheme == "http" and port != 80) or (scheme == "https" and port != 443):
            host_header = f"[{hostname}]:{port}" if ":" in hostname else f"{hostname}:{port}"

        conn.request(
            "GET",
            target_path,
            headers={
                "Host": host_header,
                "User-Agent": "StudioDeck-GameImageFetcher/1.0",
                "Accept": "image/webp,image/png,image/jpeg,image/gif,*/*;q=0.1",
                "Accept-Encoding": "identity",
                "Connection": "close",
            },
        )
        resp = conn.getresponse()
        headers = {k.lower(): v for k, v in resp.getheaders()}

        if resp.status in _REDIRECT_STATUSES:
            return RemoteFetchResponse(status_code=resp.status, headers=headers, body=b"")

        content_length_raw = headers.get("content-length", "").strip()
        if content_length_raw.isdigit() and int(content_length_raw) > max_bytes:
            raise PayloadTooLargeError(
                f"Remote image exceeds maximum allowed size of {max_bytes} bytes."
            )

        buffer = bytearray()
        while True:
            chunk = resp.read(_READ_CHUNK_BYTES)
            if not chunk:
                break
            buffer.extend(chunk)
            if len(buffer) > max_bytes:
                raise PayloadTooLargeError(
                    f"Remote image exceeds maximum allowed size of {max_bytes} bytes."
                )

        return RemoteFetchResponse(status_code=resp.status, headers=headers, body=bytes(buffer))
    except (PayloadTooLargeError, ValidationError):
        raise
    except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
        raise ValidationError(f"Failed to download image from remote host: {exc}") from exc
    finally:
        if conn is not None:
            try:
                conn.close()
            except OSError:
                pass


RemoteFetcher = Callable[..., RemoteFetchResponse]
ResolverFn = Callable[[str, int], str]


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


def _looks_like_svg_or_html(payload: bytes) -> bool:
    head = payload[:256].lstrip().lower()
    return head.startswith((b"<svg", b"<?xml", b"<!doctype html", b"<html", b"<script"))


def optimize_image_bytes(
    raw_bytes: bytes,
    settings: Settings,
    *,
    detected_format: str,
) -> tuple[bytes, str, str]:
    """Validate dimensions, resize to max dimension, strip metadata, and encode to WebP when Pillow is available."""
    canonical_ext, canonical_mime = _CANONICAL_EXT_BY_FORMAT[detected_format]
    try:
        from PIL import Image, ImageOps, UnidentifiedImageError
    except ImportError:
        logger.warning(
            "Pillow is not installed; storing validated game image in original %s format without WebP optimisation.",
            detected_format,
        )
        return raw_bytes, canonical_ext, canonical_mime

    max_pixels = settings.game_image_max_source_pixels
    max_dim = settings.game_image_max_dimension
    quality = settings.game_image_webp_quality

    previous_max_pixels = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = max_pixels
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(
                io.BytesIO(raw_bytes),
                formats=[detected_format.upper()],
            ) as img:
                width, height = img.size
                if width <= 0 or height <= 0:
                    raise UnsupportedMediaTypeError("Image dimensions are invalid.")
                if width > _MAX_IMAGE_SINGLE_SIDE or height > _MAX_IMAGE_SINGLE_SIDE:
                    raise UnsupportedMediaTypeError(
                        "Image dimensions exceed safe processing limits."
                    )
                if width * height > max_pixels:
                    raise UnsupportedMediaTypeError(
                        "Image pixel count exceeds safe processing limits."
                    )

                # Apply EXIF orientation before stripping metadata.
                transposed = ImageOps.exif_transpose(img)
                if transposed is None:
                    transposed = img

                has_alpha = transposed.mode in ("RGBA", "LA", "PA") or (
                    transposed.mode == "P" and "transparency" in transposed.info
                )
                target_mode = "RGBA" if has_alpha else "RGB"
                clean = transposed.convert(target_mode)

                if max(clean.size) > max_dim:
                    clean.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

                # Reconstruct pixel buffer without EXIF/ICC/text metadata chunks.
                stripped = Image.new(target_mode, clean.size)
                stripped.paste(clean)

                out = io.BytesIO()
                stripped.save(
                    out,
                    format="WEBP",
                    quality=quality,
                    method=4,
                    exact=has_alpha,
                )
                return out.getvalue(), ".webp", "image/webp"
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise UnsupportedMediaTypeError(
            "Image exceeds decompression safety limits."
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise UnsupportedMediaTypeError(
            "Uploaded or downloaded image could not be safely decoded."
        ) from exc
    finally:
        Image.MAX_IMAGE_PIXELS = previous_max_pixels


def _validate_and_store_image_bytes(
    settings: Settings,
    raw_bytes: bytes,
    *,
    expected_mime: str | None = None,
    storage: GameImageStorage | None = None,
) -> tuple[str, str]:
    if not raw_bytes:
        raise ValidationError("Image file is empty.")
    if len(raw_bytes) > settings.max_game_image_upload_bytes:
        raise PayloadTooLargeError(
            f"Game image exceeds maximum allowed size of {settings.max_game_image_upload_bytes} bytes."
        )
    if _looks_like_svg_or_html(raw_bytes):
        raise UnsupportedMediaTypeError("SVG and HTML documents are not allowed as game images.")

    detected = detect_image_format(raw_bytes[:16])
    if detected is None:
        raise UnsupportedMediaTypeError(
            "File content is not a valid JPEG, PNG, WebP, or GIF image."
        )
    _canonical_ext, canonical_mime = _CANONICAL_EXT_BY_FORMAT[detected]
    if expected_mime is not None and canonical_mime != expected_mime:
        raise UnsupportedMediaTypeError(
            f"Image content ({canonical_mime}) does not match file extension ({expected_mime})."
        )

    optimized_bytes, stored_ext, stored_mime = optimize_image_bytes(
        raw_bytes,
        settings,
        detected_format=detected,
    )
    asset_key = f"{uuid.uuid4().hex}{stored_ext}"
    target_storage = storage or get_game_image_storage(settings)
    target_storage.put_bytes(asset_key, optimized_bytes)
    return asset_key, stored_mime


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
    *,
    storage: GameImageStorage | None = None,
) -> tuple[str, str]:
    """Validate, optimise, and atomically store an uploaded game cover image."""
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

    return _validate_and_store_image_bytes(
        settings,
        bytes(buffer),
        expected_mime=expected_mime,
        storage=storage,
    )


def ingest_remote_game_image(
    settings: Settings,
    raw_url: str,
    *,
    storage: GameImageStorage | None = None,
    fetcher: RemoteFetcher | None = None,
    resolver: ResolverFn | None = None,
) -> tuple[str, str]:
    """Safely download, validate, optimise, and persist an external image URL into managed storage."""
    current_url = validate_external_image_url(raw_url)
    if current_url is None:
        raise ValidationError("Image URL is required.")

    fetch_fn = fetcher or _default_pinned_http_fetch
    resolve_fn = resolver or _resolve_public_ip
    max_redirects = settings.game_image_fetch_max_redirects
    max_bytes = settings.max_game_image_upload_bytes

    for hop in range(max_redirects + 1):
        parsed = urlparse(current_url)
        scheme = parsed.scheme.lower()
        hostname = (parsed.hostname or "").strip().lower().rstrip(".")
        port = parsed.port or (443 if scheme == "https" else 80)
        pinned_ip = resolve_fn(hostname, port)

        target_path = parsed.path or "/"
        if parsed.query:
            target_path = f"{target_path}?{parsed.query}"

        response = fetch_fn(
            scheme=scheme,
            hostname=hostname,
            port=port,
            pinned_ip=pinned_ip,
            target_path=target_path,
            connect_timeout=settings.game_image_fetch_connect_timeout_seconds,
            read_timeout=settings.game_image_fetch_timeout_seconds,
            max_bytes=max_bytes,
        )

        if response.status_code in _REDIRECT_STATUSES:
            location = response.headers.get("location", "").strip()
            if not location:
                raise ValidationError("Remote image server returned a redirect without Location.")
            if hop >= max_redirects:
                raise ValidationError("Remote image URL exceeded maximum allowed redirects.")
            next_url = urljoin(current_url, location)
            validated_next = validate_external_image_url(next_url)
            if validated_next is None:
                raise ValidationError("Redirect target URL is invalid.")
            current_url = validated_next
            continue

        if response.status_code < 200 or response.status_code >= 300:
            raise ValidationError(
                f"Remote image download failed with HTTP status {response.status_code}."
            )

        content_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        allowed_cts = set(ALLOWED_IMAGE_EXTENSIONS.values()) | _ALLOWED_GENERIC_CONTENT_TYPES
        if content_type not in allowed_cts:
            raise UnsupportedMediaTypeError(
                f"Remote resource Content-Type '{content_type}' is not a supported image format."
            )

        return _validate_and_store_image_bytes(
            settings,
            response.body,
            expected_mime=None,
            storage=storage,
        )

    raise ValidationError("Remote image URL exceeded maximum allowed redirects.")


def resolve_game_image_path(
    settings: Settings,
    asset_key: str,
    *,
    storage: GameImageStorage | None = None,
) -> StoredGameImage:
    """Resolve a stored game image safely within managed storage."""
    target_storage = storage or get_game_image_storage(settings)
    return target_storage.resolve(asset_key)


def cleanup_image_file_unchecked(path: Path) -> None:
    """Best-effort removal of a newly written or temp file on rollback."""
    try:
        if path.exists() and not path.is_symlink():
            path.unlink()
    except OSError:
        pass


def cleanup_asset_key_unchecked(
    settings: Settings,
    asset_key: str | None,
    *,
    storage: GameImageStorage | None = None,
) -> None:
    if not asset_key:
        return
    target_storage = storage or get_game_image_storage(settings)
    target_storage.delete(asset_key)


def remove_asset_if_unreferenced(
    db: Session,
    settings: Settings,
    asset_key: str | None,
    *,
    exclude_game_id: int | None = None,
    storage: GameImageStorage | None = None,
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

    target_storage = storage or get_game_image_storage(settings)
    return target_storage.delete(safe_key)
