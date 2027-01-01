from __future__ import annotations

import errno
import os
import re
import shutil
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.gamecut.models import StorageVolume
from app.modules.gamecut.schemas.catalog import (
    DiscoveredStorageVolumeResponse,
    StorageVolumeAccessMode,
    StorageVolumeRegisterRequest,
)
from app.modules.gamecut.services.exceptions import ValidationError

_MACOS_SYSTEM_VOLUME_NAMES = frozenset(
    {
        "preboot",
        "vm",
        "update",
        "recovery",
        "data",
        "macintosh hd",
        "macintosh hd - data",
        "iscpreboot",
        "xart",
        "hardware",
        "base system",
        "macos base system",
        "home",
        "net",
    }
)

_FORBIDDEN_SYSTEM_PREFIXES = (
    "/System",
    "/Library",
    "/usr",
    "/bin",
    "/sbin",
    "/etc",
    "/var",
    "/dev",
    "/proc",
    "/sys",
    "/private/etc",
    "/private/var",
)

_BUNDLE_APP_NAMES = {
    "com.apple.Terminal": "Terminal",
    "com.googlecode.iterm2": "iTerm",
    "com.microsoft.VSCode": "Visual Studio Code",
    "com.microsoft.VSCodeInsiders": "Visual Studio Code Insiders",
    "com.jetbrains.pycharm": "PyCharm",
    "dev.warp.Warp-Stable": "Warp",
    "com.mitchellh.ghostty": "Ghostty",
    "net.kovidgoyal.kitty": "kitty",
    "com.todesktop.230313mzl4w4u92": "Cursor",
}

_TERM_PROGRAM_NAMES = {
    "Apple_Terminal": "Terminal",
    "iTerm.app": "iTerm",
    "vscode": "Visual Studio Code",
    "WarpTerminal": "Warp",
    "ghostty": "Ghostty",
    "kitty": "kitty",
}


@dataclass(frozen=True)
class VolumeProbeResult:
    access_mode: StorageVolumeAccessMode
    mount_verified: bool
    is_writable: bool
    unavailable_reason: str | None = None
    permission_guidance: str | None = None
    total_bytes: int | None = None
    used_bytes: int | None = None
    free_bytes: int | None = None


def detect_host_app_hint() -> str:
    """Best-effort label for the host application launching the backend (for macOS guidance)."""
    bundle_id = os.environ.get("__CFBundleIdentifier", "").strip()
    if bundle_id in _BUNDLE_APP_NAMES:
        return _BUNDLE_APP_NAMES[bundle_id]

    term_program = os.environ.get("TERM_PROGRAM", "").strip()
    if term_program in _TERM_PROGRAM_NAMES:
        return _TERM_PROGRAM_NAMES[term_program]

    if os.environ.get("PYCHARM_HOSTED"):
        return "PyCharm"
    if os.environ.get("VSCODE_PID") or os.environ.get("VSCODE_GIT_IPC_HANDLE"):
        return "Visual Studio Code"
    return "your terminal or IDE"


def build_macos_permission_guidance(host_app: str | None = None) -> str:
    """Return actionable, least-privilege macOS Removable Volumes permission guidance."""
    app_label = host_app or detect_host_app_hint()
    return (
        f"macOS blocked access to this removable volume. Open System Settings → Privacy & Security → "
        f"Files & Folders, enable Removable Volumes for {app_label}, then refresh volumes. "
        "Full Disk Access is not required."
    )


def _is_permission_error(exc: OSError) -> bool:
    return isinstance(exc, PermissionError) or exc.errno in {errno.EACCES, errno.EPERM}


def _is_directory_writable(directory: Path) -> bool:
    """Return True if the directory appears writable on a non-read-only filesystem."""
    try:
        if not os.access(directory, os.W_OK | os.X_OK):
            return False
        if hasattr(os, "statvfs") and hasattr(os, "ST_RDONLY"):
            vfs = os.statvfs(directory)
            if vfs.f_flag & os.ST_RDONLY:
                return False
        return True
    except OSError:
        return False


def probe_volume_access(directory: Path) -> VolumeProbeResult:
    """Probe live volume access, distinguishing permission_denied (EACCES/EPERM) from unavailable."""
    try:
        stat_result = os.stat(directory)
    except OSError as exc:
        if _is_permission_error(exc):
            return VolumeProbeResult(
                access_mode="permission_denied",
                mount_verified=False,
                is_writable=False,
                unavailable_reason="Permission denied when accessing this volume.",
                permission_guidance=build_macos_permission_guidance(),
            )
        return VolumeProbeResult(
            access_mode="unavailable",
            mount_verified=False,
            is_writable=False,
            unavailable_reason="Volume is disconnected or mount path does not exist.",
        )

    import stat as stat_module

    if not stat_module.S_ISDIR(stat_result.st_mode):
        return VolumeProbeResult(
            access_mode="unavailable",
            mount_verified=False,
            is_writable=False,
            unavailable_reason="Mount path is not a directory.",
        )

    # Probe directory listing explicitly because stat() can succeed while scandir() returns EPERM on macOS.
    try:
        with os.scandir(directory) as iterator:
            next(iterator, None)
    except OSError as exc:
        if _is_permission_error(exc):
            return VolumeProbeResult(
                access_mode="permission_denied",
                mount_verified=False,
                is_writable=False,
                unavailable_reason="Permission denied when reading this volume.",
                permission_guidance=build_macos_permission_guidance(),
            )
        return VolumeProbeResult(
            access_mode="unavailable",
            mount_verified=False,
            is_writable=False,
            unavailable_reason="Volume is disconnected or unreadable.",
        )

    total_bytes: int | None = None
    used_bytes: int | None = None
    free_bytes: int | None = None
    try:
        usage = shutil.disk_usage(directory)
        total_bytes = int(usage.total)
        free_bytes = int(usage.free)
        used_bytes = max(0, total_bytes - free_bytes)
    except OSError:
        pass

    writable = _is_directory_writable(directory)
    return VolumeProbeResult(
        access_mode="read_write" if writable else "read_only",
        mount_verified=True,
        is_writable=writable,
        unavailable_reason=None,
        permission_guidance=None,
        total_bytes=total_bytes,
        used_bytes=used_bytes,
        free_bytes=free_bytes,
    )


def get_external_mount_parents() -> list[Path]:
    """Return OS-standard parent directories where external/network drives are mounted."""
    if sys.platform == "darwin":
        return [Path("/Volumes")]
    if sys.platform.startswith("linux"):
        return [Path("/media"), Path("/mnt")]
    return []


def _is_inside_process_tempdir(path: Path) -> bool:
    """Allow paths strictly inside the current process's temp directory (e.g. macOS /private/var/folders/.../T)."""
    try:
        temp_root = Path(tempfile.gettempdir()).resolve(strict=False)
        resolved = path.resolve(strict=False)
        if temp_root.as_posix() in {"/", "/var", "/private/var", "/tmp", "/private/tmp"}:
            return False
        return resolved.is_relative_to(temp_root) and resolved != temp_root
    except (OSError, ValueError):
        return False


def is_forbidden_system_path(path: Path) -> bool:
    posix = path.as_posix()
    if posix in {"/", "/Volumes", "/media", "/mnt"}:
        return True
    for prefix in _FORBIDDEN_SYSTEM_PREFIXES:
        if posix == prefix or posix.startswith(prefix + "/"):
            if prefix in {"/var", "/private/var"} and _is_inside_process_tempdir(path):
                return False
            return True
    return False


def is_eligible_external_mount_path(resolved_path: Path) -> bool:
    """Return True when resolved_path is strictly inside an OS external mount parent (not a system volume)."""
    if is_forbidden_system_path(resolved_path):
        return False
    lower_name = resolved_path.name.strip().lower()
    if not lower_name or lower_name.startswith(".") or lower_name in _MACOS_SYSTEM_VOLUME_NAMES:
        return False
    if lower_name.startswith("com.apple.timemachine"):
        return False
    for parent in get_external_mount_parents():
        try:
            parent_resolved = parent.resolve(strict=False)
            if resolved_path.is_relative_to(parent_resolved) and resolved_path != parent_resolved:
                return True
        except OSError:
            continue
    return False


def _canonical_path_str(raw: str | Path) -> str:
    try:
        return os.path.realpath(os.fspath(raw))
    except OSError:
        return os.fspath(raw)


def _slugify_key(raw: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", raw.lower()).strip("-")
    return (cleaned or "external-volume")[:100]


def _classify_volume_type(path: Path) -> str:
    name_lower = path.name.lower()
    if any(token in name_lower for token in ("nas", "smb", "share", "nfs", "afp", "network")):
        return "nas"
    return "external"


def _iter_candidate_mount_paths(mount_parents: list[Path] | None = None) -> list[Path]:
    parents = mount_parents if mount_parents is not None else get_external_mount_parents()
    candidates: list[Path] = []
    seen: set[str] = set()

    for parent in parents:
        try:
            if not parent.exists() or not parent.is_dir():
                continue
            with os.scandir(parent) as iterator:
                for entry in iterator:
                    name = entry.name
                    if not name or name.startswith("."):
                        continue
                    lower_name = name.lower()
                    if lower_name in _MACOS_SYSTEM_VOLUME_NAMES or lower_name.startswith("com.apple.timemachine"):
                        continue
                    entry_path = Path(entry.path)
                    # Skip root symlinks like /Volumes/Macintosh HD -> /
                    try:
                        if entry.is_symlink():
                            target = os.path.realpath(entry.path)
                            if target == "/" or is_forbidden_system_path(Path(target)):
                                continue
                        elif not entry.is_dir(follow_symlinks=False):
                            continue
                    except OSError as exc:
                        if not _is_permission_error(exc):
                            continue

                    canonical = _canonical_path_str(entry_path)
                    if canonical in seen or is_forbidden_system_path(Path(canonical)):
                        continue
                    seen.add(canonical)
                    candidates.append(entry_path)
        except OSError:
            continue

    candidates.sort(key=lambda item: item.name.lower())
    return candidates


def discover_os_volumes(
    db: Session,
    settings: Settings,
    *,
    mount_parents: list[Path] | None = None,
) -> list[DiscoveredStorageVolumeResponse]:
    """Discover eligible OS-mounted volumes without auto-registering or exposing arbitrary paths."""
    existing_volumes = list(db.execute(select(StorageVolume).order_by(StorageVolume.id.asc())).scalars().all())
    existing_by_path: dict[str, StorageVolume] = {}
    for vol in existing_volumes:
        existing_by_path[_canonical_path_str(vol.mount_path)] = vol

    host_app = detect_host_app_hint()
    discovered: list[DiscoveredStorageVolumeResponse] = []
    seen_canonical: set[str] = set()

    # Include configured approved roots only if they are outside internal media root,
    # plus all eligible OS-mounted external volumes.
    win_drive_meta: dict[str, tuple[str, str]] = {}
    if sys.platform == "win32" and mount_parents is None:
        candidate_paths = []
        for d_path, d_name, d_key in _discover_windows_drives():
            candidate_paths.append(d_path)
            win_drive_meta[_canonical_path_str(d_path)] = (d_name, d_key)
    else:
        candidate_paths = _iter_candidate_mount_paths(mount_parents)
    for approved_root in settings.effective_vision_review_media_roots:
        canonical = _canonical_path_str(approved_root)
        if canonical in seen_canonical:
            continue
        if is_eligible_external_mount_path(Path(canonical)):
            candidate_paths.append(approved_root)

    for candidate in candidate_paths:
        canonical = _canonical_path_str(candidate)
        if canonical in seen_canonical:
            continue
        seen_canonical.add(canonical)

        probe = probe_volume_access(Path(canonical))
        existing = existing_by_path.get(canonical)
        win_meta = win_drive_meta.get(canonical)
        fallback_name = win_meta[0] if win_meta else (candidate.name.strip() or canonical)
        display_name = existing.name if existing is not None else fallback_name
        discovered.append(
            DiscoveredStorageVolumeResponse(
                name=display_name[:120],
                mount_path=canonical,
                volume_type=existing.volume_type if existing is not None else _classify_volume_type(candidate),  # type: ignore[arg-type]
                access_mode=probe.access_mode,
                is_writable=probe.is_writable,
                unavailable_reason=probe.unavailable_reason,
                permission_guidance=probe.permission_guidance,
                host_app_hint=host_app if probe.access_mode == "permission_denied" else None,
                total_bytes=probe.total_bytes,
                used_bytes=probe.used_bytes,
                free_bytes=probe.free_bytes,
                already_registered=existing is not None,
                registered_volume_id=existing.id if existing is not None else None,
            )
        )

    return discovered


def register_discovered_volume(
    db: Session,
    settings: Settings,
    payload: StorageVolumeRegisterRequest,
) -> StorageVolume:
    """Explicitly register a discovered mounted volume with canonical path deduplication."""
    raw_mount = payload.mount_path.strip()
    if not raw_mount or "\x00" in raw_mount:
        raise ValidationError("Mount path must not be empty or contain null bytes.")
    candidate = Path(raw_mount)
    if not candidate.is_absolute():
        raise ValidationError("Mount path must be an absolute path.")

    resolved = Path(_canonical_path_str(candidate))
    if is_forbidden_system_path(resolved):
        raise ValidationError("System directories cannot be registered as GameCut storage volumes.")

    game_images_dir = Path(_canonical_path_str(settings.effective_game_images_dir))
    if resolved == game_images_dir or resolved.is_relative_to(game_images_dir):
        raise ValidationError(
            "The game_images directory is reserved for game catalogue artwork and cannot be registered as a video storage volume."
        )

    approved_roots = [Path(_canonical_path_str(r)) for r in settings.effective_vision_review_media_roots]
    is_in_approved = any(resolved == root or resolved.is_relative_to(root) for root in approved_roots)
    if not is_in_approved and not is_eligible_external_mount_path(resolved):
        raise ValidationError(
            "Only eligible mounted external volumes (or configured VISION_REVIEW_MEDIA_ROOTS) "
            "can be registered from discovery."
        )

    probe = probe_volume_access(resolved)
    canonical_str = resolved.as_posix()
    existing_volumes = list(db.execute(select(StorageVolume).order_by(StorageVolume.id.asc())).scalars().all())
    for vol in existing_volumes:
        if _canonical_path_str(vol.mount_path) == canonical_str:
            # Preserve stable volume identity across disconnect/reconnect and re-registration.
            vol.is_online = probe.access_mode in {"read_write", "read_only", "permission_denied"}
            if probe.total_bytes is not None:
                vol.total_bytes = probe.total_bytes
            if probe.free_bytes is not None:
                vol.free_bytes = probe.free_bytes
            if payload.name and payload.name.strip():
                vol.name = payload.name.strip()[:120]
            if payload.notes is not None:
                vol.notes = payload.notes.strip() or None
            db.commit()
            db.refresh(vol)
            invalidate_storage_health_cache()
            return vol

    used_names = {vol.name.lower() for vol in existing_volumes}
    used_keys = {vol.volume_key.lower() for vol in existing_volumes}

    base_name = (payload.name or resolved.name or "External Volume").strip()[:120]
    candidate_name = base_name
    suffix = 2
    while candidate_name.lower() in used_names:
        candidate_name = f"{base_name[:110]} ({suffix})"
        suffix += 1

    base_key = _slugify_key(base_name)
    candidate_key = base_key
    key_suffix = 2
    while candidate_key.lower() in used_keys:
        candidate_key = f"{base_key[:95]}-{key_suffix}"
        key_suffix += 1

    volume = StorageVolume(
        name=candidate_name,
        volume_key=candidate_key,
        mount_path=canonical_str,
        volume_type=_classify_volume_type(resolved),
        is_online=probe.access_mode in {"read_write", "read_only", "permission_denied"},
        is_default=False,
        total_bytes=probe.total_bytes,
        free_bytes=probe.free_bytes,
        notes=(payload.notes.strip() if payload.notes and payload.notes.strip() else None)
        or "Explicitly registered from mounted volume discovery.",
    )
    db.add(volume)
    db.commit()
    db.refresh(volume)
    invalidate_storage_health_cache()
    return volume


APPROVED_FOLDER_KEY_PREFIX = "src-folder-"

_WINDOWS_FORBIDDEN_DIRS = frozenset(
    {
        "windows",
        "program files",
        "program files (x86)",
        "programdata",
        "system volume information",
        "$recycle.bin",
        "recovery",
        "perflogs",
    }
)

_STORAGE_HEALTH_CACHE: dict[str, tuple[float, list[dict[str, object]]]] = {}


def invalidate_storage_health_cache() -> None:
    _STORAGE_HEALTH_CACHE.clear()


def _is_windows_forbidden_path(path: Path) -> bool:
    raw = os.fspath(path)
    if re.match(r"^[A-Za-z]:\\?$", raw):
        return False
    parts = [p.lower() for p in path.parts]
    if len(parts) >= 2 and re.match(r"^[a-z]:\\?$", parts[0]):
        if parts[1] in _WINDOWS_FORBIDDEN_DIRS:
            return True
    return False


def is_forbidden_source_path(path: Path) -> bool:
    """Block OS system directories on POSIX and Windows while allowing user folders & drives."""
    if is_forbidden_system_path(path):
        return True
    if sys.platform == "win32" or re.match(r"^[A-Za-z]:[\\/]", os.fspath(path)):
        return _is_windows_forbidden_path(path)
    return False


def is_user_approved_source_volume(
    volume: StorageVolume | None,
    resolved_root: Path,
    settings: Settings | None = None,
) -> bool:
    """Return True for explicitly approved non-system internal source folders."""
    if volume is None or not volume.volume_key.startswith(APPROVED_FOLDER_KEY_PREFIX):
        return False
    if is_forbidden_source_path(resolved_root):
        return False
    if settings is not None:
        game_images_dir = Path(_canonical_path_str(settings.effective_game_images_dir))
        if resolved_root == game_images_dir or resolved_root.is_relative_to(game_images_dir):
            return False
    return True


def _discover_windows_drives() -> list[tuple[Path, str, str]]:
    """Return (drive_path, display_name, volume_key_hint) for mounted Windows drives via ctypes."""
    if sys.platform != "win32":
        return []
    import ctypes
    import string

    results: list[tuple[Path, str, str]] = []
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    # DRIVE_REMOVABLE=2, DRIVE_FIXED=3, DRIVE_REMOTE=4, DRIVE_CDROM=5
    for letter in string.ascii_uppercase:
        root_str = f"{letter}:\\"
        try:
            drive_type = int(kernel32.GetDriveTypeW(root_str))
        except Exception:
            continue
        if drive_type not in (2, 3, 4, 5):
            continue
        vol_name_buf = ctypes.create_unicode_buffer(261)
        fs_name_buf = ctypes.create_unicode_buffer(261)
        serial = ctypes.c_uint32(0)
        try:
            ok = kernel32.GetVolumeInformationW(
                root_str,
                vol_name_buf,
                ctypes.sizeof(vol_name_buf),
                ctypes.byref(serial),
                None,
                None,
                fs_name_buf,
                ctypes.sizeof(fs_name_buf),
            )
        except Exception:
            ok = False
        label = vol_name_buf.value.strip() if ok else ""
        display = f"{label} ({letter}:)" if label else f"Drive {letter}:"
        key_hint = f"win-vol-{serial.value:08x}" if ok and serial.value else f"win-drive-{letter.lower()}"
        results.append((Path(root_str), display, key_hint))
    return results


def friendly_display_path(path: Path) -> str:
    """Return a concise user-friendly path label (e.g. ~/Desktop/Captures or /Volumes/Drive/Clips)."""
    try:
        home = Path.home().resolve(strict=False)
        resolved = path.resolve(strict=False)
        if resolved == home:
            return "~"
        if resolved.is_relative_to(home):
            return f"~/{resolved.relative_to(home).as_posix()}"
    except (OSError, RuntimeError):
        pass
    posix = path.as_posix()
    parts = [p for p in posix.split("/") if p]
    if len(parts) > 4:
        return "…/" + "/".join(parts[-3:])
    return posix


def _classify_source_folder_type(resolved: Path) -> str:
    if is_eligible_external_mount_path(resolved):
        return _classify_volume_type(resolved)
    posix = resolved.as_posix().lower()
    if any(token in posix for token in ("/volumes/", "/media/", "/mnt/")):
        return _classify_volume_type(resolved)
    return "local"


def approve_source_folder(
    db: Session,
    settings: Settings,
    folder_path: str,
    *,
    name: str | None = None,
    notes: str | None = None,
) -> StorageVolume:
    """Explicitly approve and register a local/internal/external/network folder as a source root."""
    raw = folder_path.strip()
    if not raw or "\x00" in raw:
        raise ValidationError("Folder path must not be empty or contain null bytes.")
    candidate = Path(raw)
    if not candidate.is_absolute():
        raise ValidationError("Folder path must be an absolute path.")

    resolved = Path(_canonical_path_str(candidate))
    if is_forbidden_source_path(resolved):
        raise ValidationError("Operating system directories cannot be approved as recording source folders.")

    game_images_dir = Path(_canonical_path_str(settings.effective_game_images_dir))
    if resolved == game_images_dir or resolved.is_relative_to(game_images_dir):
        raise ValidationError(
            "The game_images directory is reserved for game catalogue artwork and cannot be used for recordings."
        )
    editing_dir = Path(_canonical_path_str(settings.effective_editing_workspace_dir))
    if resolved == editing_dir or resolved.is_relative_to(editing_dir):
        raise ValidationError(
            "The editing workspace directory cannot be approved as a recording source folder."
        )
    thumbs_dir = Path(_canonical_path_str(settings.effective_thumbnails_cache_dir))
    if resolved == thumbs_dir or resolved.is_relative_to(thumbs_dir):
        raise ValidationError(
            "The thumbnail cache directory cannot be approved as a recording source folder."
        )

    probe = probe_volume_access(resolved)
    if probe.access_mode == "permission_denied":
        raise ValidationError(
            probe.permission_guidance or build_macos_permission_guidance()
        )
    if probe.access_mode == "unavailable":
        raise ValidationError(probe.unavailable_reason or "Selected folder does not exist or is unreadable.")

    canonical_str = resolved.as_posix()
    existing_volumes = list(db.execute(select(StorageVolume).order_by(StorageVolume.id.asc())).scalars().all())
    for vol in existing_volumes:
        if _canonical_path_str(vol.mount_path) == canonical_str:
            vol.is_online = True
            if probe.total_bytes is not None:
                vol.total_bytes = probe.total_bytes
            if probe.free_bytes is not None:
                vol.free_bytes = probe.free_bytes
            if name and name.strip():
                vol.name = name.strip()[:120]
            if notes is not None:
                vol.notes = notes.strip() or None
            db.commit()
            db.refresh(vol)
            invalidate_storage_health_cache()
            return vol

    used_names = {vol.name.lower() for vol in existing_volumes}
    used_keys = {vol.volume_key.lower() for vol in existing_volumes}

    base_name = (name.strip() if name and name.strip() else resolved.name or "Source Folder")[:120]
    candidate_name = base_name
    suffix = 2
    while candidate_name.lower() in used_names:
        candidate_name = f"{base_name[:110]} ({suffix})"
        suffix += 1

    # Prefix local approved folders with src-folder- so resolve_storage_root recognises them safely.
    slug = _slugify_key(base_name)
    is_ext = is_eligible_external_mount_path(resolved)
    base_key = slug if is_ext else f"{APPROVED_FOLDER_KEY_PREFIX}{slug}"[:100]
    candidate_key = base_key
    key_suffix = 2
    while candidate_key.lower() in used_keys:
        candidate_key = f"{base_key[:95]}-{key_suffix}"
        key_suffix += 1

    volume = StorageVolume(
        name=candidate_name,
        volume_key=candidate_key,
        mount_path=canonical_str,
        volume_type=_classify_source_folder_type(resolved),
        is_online=True,
        is_default=False,
        total_bytes=probe.total_bytes,
        free_bytes=probe.free_bytes,
        notes=(notes.strip() if notes and notes.strip() else None)
        or "Explicitly approved source folder for zero-copy recording references.",
    )
    db.add(volume)
    db.commit()
    db.refresh(volume)
    invalidate_storage_health_cache()
    return volume


def get_storage_health_summary(
    db: Session,
    settings: Settings,
    *,
    ttl_seconds: float = 10.0,
) -> list[dict[str, object]]:
    """Return cached storage volume status from DB metadata only (zero disk I/O on HDD/SSD/network drives)."""
    import time

    cache_key = f"{id(db.get_bind())}:{settings.app_env}"
    now = time.monotonic()
    cached = _STORAGE_HEALTH_CACHE.get(cache_key)
    if cached is not None and (now - cached[0]) < ttl_seconds:
        return [dict(item) for item in cached[1]]

    volumes = list(db.execute(select(StorageVolume).order_by(StorageVolume.id.asc())).scalars().all())
    entries: list[dict[str, object]] = []
    for vol in volumes:
        if vol.is_online:
            health_status = "connected"
            readable = True
            writable = False
            perm_status = "ok"
            reason = None
        else:
            health_status = "disconnected" if vol.volume_type in {"external", "nas"} else "unavailable"
            readable = False
            writable = False
            perm_status = "unknown"
            reason = (
                "External volume was offline at last check."
                if health_status == "disconnected"
                else "Location was unavailable at last check."
            )

        entries.append(
            {
                "volume_key": vol.volume_key,
                "display_name": vol.name,
                "status": health_status,
                "readable": readable,
                "writable": writable,
                "permission_status": perm_status,
                "availability_reason": reason,
                "free_bytes": vol.free_bytes,
                "total_bytes": vol.total_bytes,
            }
        )

    _STORAGE_HEALTH_CACHE[cache_key] = (now, entries)
    return [dict(item) for item in entries]

