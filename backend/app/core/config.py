from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve backend root dynamically so no machine-specific paths are hardcoded.
BACKEND_DIR: Path = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH: Path = BACKEND_DIR / "data" / "developerhub.db"


class Settings(BaseSettings):
    """Environment-driven settings for the unified DeveloperHub FastAPI backend."""

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "DeveloperHub API"
    app_env: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api"
    host: str = "127.0.0.1"
    port: int = 8000

    # When empty, resolves dynamically to backend/data/developerhub.db
    database_url: str = ""
    sqlite_busy_timeout_ms: int = Field(default=5000, ge=1000)
    sqlite_wal_enabled: bool = True

    # Accepts comma-separated string or JSON array string (e.g. '["http://localhost:5173"]').
    cors_origins: str = "http://localhost:5173,http://localhost:3000"

    # Vision Review file storage (annotations, immutable revision snapshots, and backups).
    # Leave blank to default dynamically to backend/data/vision_review.
    vision_review_data_dir: str = ""
    # Comma-separated or JSON array of approved media root directories for safe streaming.
    # Leave blank to default dynamically to backend/data/media.
    vision_review_media_roots: str = ""
    # Bounded streaming chunk size (bytes) so large media files are never loaded into memory.
    media_stream_chunk_size: int = Field(default=1024 * 1024, ge=65536, le=8 * 1024 * 1024)
    # Maximum single recording upload size in bytes (default 10 GiB).
    max_recording_upload_bytes: int = Field(default=10 * 1024 * 1024 * 1024, ge=1024)

    @property
    def effective_database_url(self) -> str:
        raw = self.database_url.strip()
        if raw:
            return raw
        return f"sqlite:///{DEFAULT_DB_PATH.as_posix()}"

    @property
    def cors_origin_list(self) -> list[str]:
        return _parse_list_setting(self.cors_origins)

    @property
    def effective_vision_review_data_dir(self) -> Path:
        raw = self.vision_review_data_dir.strip()
        path = Path(raw) if raw else BACKEND_DIR / "data" / "vision_review"
        if not path.is_absolute():
            path = BACKEND_DIR / path
        return path.resolve()

    @property
    def effective_vision_review_media_roots(self) -> list[Path]:
        entries = _parse_list_setting(self.vision_review_media_roots)
        if not entries:
            return [(BACKEND_DIR / "data" / "media").resolve()]
        roots: list[Path] = []
        for entry in entries:
            path = Path(entry)
            if not path.is_absolute():
                path = BACKEND_DIR / path
            roots.append(path.resolve())
        return roots


def _parse_list_setting(raw_value: str) -> list[str]:
    """Parse either a comma-separated string or a JSON array string."""
    raw = raw_value.strip()
    if not raw:
        return []
    if raw.startswith("["):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [str(item).strip() for item in parsed if str(item).strip()]
        except json.JSONDecodeError:
            pass
    return [item.strip() for item in raw.split(",") if item.strip()]


@lru_cache
def get_settings() -> Settings:
    """Return the cached Settings instance for the running process."""
    return Settings()
