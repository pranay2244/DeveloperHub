from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from werkzeug.utils import secure_filename

from app.modules.gamecut.services.exceptions import CorruptedAnnotationError, ValidationError

CANDIDATE_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")

_locks_guard = threading.Lock()
_candidate_locks: dict[str, threading.Lock] = {}


def get_candidate_lock(candidate_key: str) -> threading.Lock:
    """Return a process-local lock for a candidate; requires a single backend worker process."""
    with _locks_guard:
        lock = _candidate_locks.get(candidate_key)
        if lock is None:
            lock = threading.Lock()
            _candidate_locks[candidate_key] = lock
        return lock


def validate_candidate_key(candidate_key: str) -> str:
    """Reject empty or traversal-like candidate keys before touching the filesystem."""
    cleaned = candidate_key.strip()
    if ".." in cleaned or not CANDIDATE_KEY_RE.fullmatch(cleaned):
        raise ValidationError(
            "Invalid candidate_key. Use 1-80 alphanumeric, '.', '_', or '-' characters."
        )
    return cleaned


def compute_sha256(data: bytes) -> str:
    """Return lowercase hexadecimal SHA-256 digest of raw bytes."""
    return hashlib.sha256(data).hexdigest()


def canonical_json_bytes(payload: dict[str, Any]) -> bytes:
    """Serialize a dictionary deterministically to UTF-8 JSON bytes."""
    return (json.dumps(payload, sort_keys=True, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def resolve_within_dir(base_dir: Path, rel_path: str) -> Path:
    """Resolve a relative path and verify it stays strictly within base_dir."""
    if "\x00" in rel_path or "\\" in rel_path:
        raise ValidationError("Invalid path characters.")
    candidate = Path(rel_path)
    if candidate.is_absolute() or ".." in candidate.parts:
        raise ValidationError("Path traversal or absolute paths are not allowed.")
    resolved_base = base_dir.resolve()
    resolved_target = (resolved_base / candidate).resolve(strict=False)
    if not resolved_target.is_relative_to(resolved_base) or resolved_target == resolved_base:
        raise ValidationError("Resolved path escapes approved directory.")
    return resolved_target


def atomic_write_bytes(target_path: Path, data: bytes) -> None:
    """Atomically write bytes via temp file + fsync + os.replace with cleanup on failure."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=target_path.parent,
            prefix=f".{target_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            tmp_path = Path(handle.name)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, target_path)
        tmp_path = None
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass


def read_annotation_file(target_path: Path) -> tuple[dict[str, Any], str] | None:
    """Read and validate an annotation JSON file, returning (payload, sha256) or None."""
    if not target_path.exists():
        return None
    if not target_path.is_file():
        raise CorruptedAnnotationError("Annotation target path is not a regular file.")
    raw = target_path.read_bytes()
    sha256 = compute_sha256(raw)
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise CorruptedAnnotationError(
            "Stored annotation file is corrupted or unreadable JSON; refusing to overwrite."
        ) from exc
    if not isinstance(parsed, dict):
        raise CorruptedAnnotationError(
            "Stored annotation file must contain a JSON object; refusing to overwrite."
        )
    return parsed, sha256


def annotation_rel_path(candidate_key: str) -> str:
    safe_key = secure_filename(validate_candidate_key(candidate_key))
    if not safe_key:
        raise ValidationError("Invalid candidate key for filesystem storage.")
    return f"annotations/{safe_key}.json"


def create_backup_bytes(
    data_dir: Path,
    candidate_key: str,
    previous_bytes: bytes,
    previous_sha256: str,
) -> str:
    """Persist an atomic backup copy of the previous annotation file before replacement."""
    safe_key = secure_filename(validate_candidate_key(candidate_key))
    if not safe_key:
        raise ValidationError("Invalid candidate key for filesystem storage.")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    nonce = uuid.uuid4().hex[:6]
    rel = f"backups/{safe_key}/{stamp}_{previous_sha256[:8]}_{nonce}.json"
    target = resolve_within_dir(data_dir, rel)
    atomic_write_bytes(target, previous_bytes)
    return rel


def write_revision_snapshot(
    data_dir: Path,
    candidate_key: str,
    revision_number: int,
    data: bytes,
    sha256: str,
) -> str:
    """Persist an immutable snapshot file for a specific revision number."""
    safe_key = secure_filename(validate_candidate_key(candidate_key))
    if not safe_key:
        raise ValidationError("Invalid candidate key for filesystem storage.")
    rel = f"revisions/{safe_key}/r{revision_number:04d}_{sha256[:8]}.json"
    target = resolve_within_dir(data_dir, rel)
    atomic_write_bytes(target, data)
    return rel


def restore_previous_file(target_path: Path, previous_bytes: bytes | None) -> None:
    """Restore previous file state after a failed database commit (best-effort rollback)."""
    if previous_bytes is None:
        try:
            target_path.unlink(missing_ok=True)
        except OSError:
            pass
    else:
        atomic_write_bytes(target_path, previous_bytes)
