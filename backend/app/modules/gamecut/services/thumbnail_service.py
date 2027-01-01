from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from app.core.config import Settings

_THUMBNAIL_TIMEOUT_SECONDS = 10
_THUMBNAIL_MAX_WIDTH = 320


def resolve_thumbnails_cache_dir(settings: Settings) -> Path:
    """Return the isolated thumbnail cache directory (never game_images, media, or editing_workspace)."""
    cache_dir = Path(os.path.realpath(os.fspath(settings.effective_thumbnails_cache_dir)))
    forbidden_dirs = [
        Path(os.path.realpath(os.fspath(settings.effective_game_images_dir))),
        Path(os.path.realpath(os.fspath(settings.effective_editing_workspace_dir))),
    ]
    for root in settings.effective_vision_review_media_roots:
        forbidden_dirs.append(Path(os.path.realpath(os.fspath(root))))
    for forbidden in forbidden_dirs:
        if cache_dir == forbidden or cache_dir.is_relative_to(forbidden):
            raise ValueError(
                "Thumbnail cache directory must remain isolated from game_images, media roots, and editing_workspace."
            )
    return cache_dir


def build_thumbnail_cache_key(
    *,
    source_path: str | Path,
    sha256: str | None = None,
    file_size_bytes: int | None = None,
    source_mtime_ns: int | None = None,
) -> str:
    """Compute a deterministic cache key that stays unchanged while the source fingerprint/metadata matches."""
    if sha256 and sha256.strip():
        material = f"sha256:{sha256.strip().lower()}"
    else:
        canonical = os.path.realpath(os.fspath(source_path))
        size = int(file_size_bytes) if file_size_bytes is not None else -1
        mtime = int(source_mtime_ns) if source_mtime_ns is not None else -1
        material = f"stat:{canonical}|{size}|{mtime}"
    return hashlib.sha256(material.encode("utf-8")).hexdigest()[:40]


def get_cached_thumbnail_path(settings: Settings, cache_key: str) -> Path:
    safe_key = "".join(ch for ch in cache_key.lower() if ch in "0123456789abcdef")[:40]
    if len(safe_key) < 8:
        raise ValueError("Invalid thumbnail cache key.")
    cache_dir = resolve_thumbnails_cache_dir(settings)
    return cache_dir / f"{safe_key}.jpg"


def get_or_generate_thumbnail(
    settings: Settings,
    source_path: Path,
    *,
    sha256: str | None = None,
    file_size_bytes: int | None = None,
    source_mtime_ns: int | None = None,
    seek_seconds: float = 1.0,
) -> Path | None:
    """Lazily extract a JPEG preview frame via FFmpeg without copying the source video.

    Returns the cached thumbnail Path on success, or None if FFmpeg is missing or fails.
    """
    resolved_source = Path(os.path.realpath(os.fspath(source_path)))
    if not resolved_source.is_file():
        return None

    try:
        st = os.stat(resolved_source)
    except OSError:
        return None

    eff_size = file_size_bytes if file_size_bytes is not None else int(st.st_size)
    eff_mtime = source_mtime_ns if source_mtime_ns is not None else int(st.st_mtime_ns)
    cache_key = build_thumbnail_cache_key(
        source_path=resolved_source,
        sha256=sha256,
        file_size_bytes=eff_size,
        source_mtime_ns=eff_mtime,
    )
    target_path = get_cached_thumbnail_path(settings, cache_key)
    if target_path.is_file() and target_path.stat().st_size > 0:
        return target_path

    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return None

    cache_dir = target_path.parent
    cache_dir.mkdir(parents=True, exist_ok=True)

    tmp_fd, tmp_name = tempfile.mkstemp(prefix=".thumb-", suffix=".jpg", dir=str(cache_dir))
    os.close(tmp_fd)
    tmp_path = Path(tmp_name)
    safe_seek = max(0.0, float(seek_seconds))
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        f"{safe_seek:.3f}",
        "-i",
        str(resolved_source),
        "-frames:v",
        "1",
        "-vf",
        f"scale='min({_THUMBNAIL_MAX_WIDTH},iw)':-2",
        "-q:v",
        "5",
        str(tmp_path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            shell=False,
            capture_output=True,
            text=True,
            timeout=_THUMBNAIL_TIMEOUT_SECONDS,
            check=False,
        )
        if proc.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size == 0:
            # Retry once from frame 0 for very short clips.
            if safe_seek > 0.0:
                cmd[cmd.index("-ss") + 1] = "0.000"
                proc = subprocess.run(
                    cmd,
                    shell=False,
                    capture_output=True,
                    text=True,
                    timeout=_THUMBNAIL_TIMEOUT_SECONDS,
                    check=False,
                )
            if proc.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size == 0:
                tmp_path.unlink(missing_ok=True)
                return None

        os.replace(tmp_path, target_path)
        return target_path
    except (OSError, subprocess.SubprocessError):
        tmp_path.unlink(missing_ok=True)
        return None
