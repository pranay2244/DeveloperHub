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

    @property
    def effective_database_url(self) -> str:
        raw = self.database_url.strip()
        if raw:
            return raw
        return f"sqlite:///{DEFAULT_DB_PATH.as_posix()}"

    @property
    def cors_origin_list(self) -> list[str]:
        raw = self.cors_origins.strip()
        if not raw:
            return []
        if raw.startswith("["):
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    return [str(item).strip() for item in parsed if str(item).strip()]
            except json.JSONDecodeError:
                pass
        return [origin.strip() for origin in raw.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    """Return the cached Settings instance for the running process."""
    return Settings()
