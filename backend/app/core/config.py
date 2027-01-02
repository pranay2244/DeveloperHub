from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve backend root dynamically so no machine-specific paths are hardcoded.
BACKEND_DIR: Path = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH: Path = BACKEND_DIR / "data" / "studiodeck.db"


class Settings(BaseSettings):
    """Environment-driven settings for the unified StudioDeck FastAPI backend."""

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "StudioDeck API"
    app_env: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api"
    host: str = "127.0.0.1"
    port: int = 8000

    # When empty, resolves dynamically to backend/data/studiodeck.db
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
    # Maximum single game cover image upload or remote download size in bytes (default 5 MiB).
    max_game_image_upload_bytes: int = Field(default=5 * 1024 * 1024, ge=1024, le=50 * 1024 * 1024)
    # Optional persistent directory for managed game cover images.
    # Leave blank to default dynamically to <primary_media_root>/game_images (backend/data/media/game_images).
    game_images_storage_dir: str = ""
    # Dedicated workspace for on-demand editing staging (never populated during recording registration).
    # Leave blank to default dynamically to backend/data/editing_workspace.
    editing_workspace_dir: str = ""
    # Dedicated cache for lazily generated recording preview thumbnails.
    # Never shares storage with game_images, media, or editing_workspace.
    thumbnails_cache_dir: str = ""
    # Optimised catalogue rendition maximum width/height in pixels (aspect ratio preserved).
    game_image_max_dimension: int = Field(default=800, ge=64, le=4096)
    # WebP encoding quality for optimised game images.
    game_image_webp_quality: int = Field(default=82, ge=30, le=100)
    # Maximum decoded source pixel count to guard against decompression-bomb images.
    game_image_max_source_pixels: int = Field(default=40_000_000, ge=100_000, le=100_000_000)
    # Timeouts and redirect limit for SSRF-safe backend image retrieval from external URLs.
    game_image_fetch_connect_timeout_seconds: float = Field(default=5.0, ge=0.5, le=30.0)
    game_image_fetch_timeout_seconds: float = Field(default=10.0, ge=1.0, le=60.0)
    game_image_fetch_max_redirects: int = Field(default=3, ge=0, le=10)

    # Server-side YouTube Data API v3 & YouTube Analytics API integration (optional).
    # Leave blank when OAuth credentials are not configured; never expose secrets to clients.
    youtube_oauth_client_id: str = ""
    youtube_oauth_client_secret: str = ""
    youtube_api_timeout_seconds: float = Field(default=15.0, ge=1.0, le=120.0)
    # Cache TTL for channel analytics (default 2 hours = 7200 seconds).
    youtube_analytics_cache_ttl_seconds: int = Field(default=7200, ge=60)
    # JSON array of channel configurations:
    # [{"channel_key":"gamecut-main","service_scope":"gamecut","channel_id":"UC...","label":"GameCut","refresh_token":"..."}]
    youtube_channels_json: str = ""
    # Publishing kill switch (disabled by default; separate from read-only Analytics).
    youtube_publishing_enabled: bool = False
    # Resumable upload chunk size in bytes (default 8 MiB; must be a multiple of 256 KiB).
    youtube_upload_chunk_bytes: int = Field(
        default=8 * 1024 * 1024,
        ge=256 * 1024,
        le=128 * 1024 * 1024,
    )
    # Per-request timeout for YouTube upload initiation/chunk/thumbnail requests (seconds).
    youtube_upload_timeout_seconds: float = Field(default=120.0, ge=5.0, le=3600.0)
    # Optional comma-separated or JSON array allowlist of channel_key values allowed to publish.
    # Leave blank to allow any channel configured in YOUTUBE_CHANNELS_JSON when publishing is enabled.
    youtube_allowed_channel_keys: str = ""

    @field_validator("youtube_upload_chunk_bytes")
    @classmethod
    def _validate_youtube_chunk_bytes(cls, value: int) -> int:
        granularity = 256 * 1024
        if value % granularity != 0:
            raise ValueError(
                f"YOUTUBE_UPLOAD_CHUNK_BYTES ({value}) must be an exact multiple of {granularity} bytes (256 KiB)."
            )
        return value

    # Embedded GameCut queue worker. When enabled, one managed thread runs inside
    # this FastAPI process and shares its database engine; no second server is started.
    # Leave disabled when deploying a separate worker service or multiple API replicas.
    gamecut_worker_enabled: bool = False
    worker_id: str = ""
    # Idle queue polling only; long-running jobs execute uninterrupted between passes.
    worker_poll_interval_seconds: float = Field(default=5.0, ge=0.1, le=300.0)
    worker_batch_size: int = Field(default=5, ge=1, le=100)
    worker_stale_job_timeout_seconds: float = Field(default=600.0, ge=1.0)
    worker_command_timeout_seconds: float = Field(default=120.0, ge=1.0, le=3600.0)

    # Server-side AI assistance settings (Ollama default; disabled until explicitly configured).
    # Never expose AI_API_KEY or internal provider configuration to browser clients.
    ai_enabled: bool = False
    ai_provider: str = "ollama"
    ai_base_url: str = "http://127.0.0.1:11434"
    ai_model: str = ""
    ai_api_key: str = ""
    ai_request_timeout_seconds: float = Field(default=60.0, ge=1.0, le=600.0)
    ai_max_input_chars: int = Field(default=24000, ge=500, le=200000)
    ai_max_output_tokens: int = Field(default=2048, ge=64, le=16384)
    ai_max_cost_per_job_usd: float = Field(default=0.0, ge=0.0)
    ai_max_proposed_edits: int = Field(default=25, ge=1, le=50)

    # Credential vault master key configuration (infrastructure-only; never stored in SQLite).
    # Leave blank if vault-backed integrations are unused; non-vault features stay operational.
    # Generate with: python -c "import os, base64; print(base64.urlsafe_b64encode(os.urandom(32)).rstrip(b'=').decode())"
    vault_master_key: str = ""
    vault_active_key_id: str = ""
    # Optional JSON object mapping key_id -> base64url-encoded 32-byte key for key rotation:
    # {"k1": "<base64url-32-bytes>", "k2": "<base64url-32-bytes>"}
    vault_master_keys_json: str = ""

    # Settings Centre admin authentication & request security guard configuration.
    # Leave blank in local development to use the one-time first-run setup flow.
    # When set, SETTINGS_ADMIN_PASSPHRASE overrides any passphrase hash stored in SQLite.
    settings_admin_passphrase: str = ""
    # Comma-separated or JSON array of exact allowed Host header values (host:port or host).
    settings_allowed_hosts: str = ""
    # Comma-separated or JSON array of exact allowed browser Origins for Settings mutations.
    settings_allowed_origins: str = ""
    settings_session_cookie_name: str = "studiodeck_settings_session"
    # Set true when HTTPS is terminated by a trusted reverse proxy in front of the backend.
    settings_tls_proxy_enabled: bool = False
    settings_min_passphrase_length: int = Field(default=12, ge=8, le=128)
    settings_lockout_max_attempts: int = Field(default=5, ge=1, le=50)
    settings_lockout_seconds: int = Field(default=300, ge=10, le=86400)

    @property
    def effective_ai_provider(self) -> str:
        return self.ai_provider.strip().lower()

    def ai_configuration_error(self) -> str | None:
        """Return a safe configuration error message when AI is disabled or misconfigured."""
        if not self.ai_enabled:
            return "AI assistance is disabled (AI_ENABLED=false)."
        provider = self.effective_ai_provider
        if provider != "ollama":
            return f"Unsupported AI provider '{provider or '(empty)'}'. Supported providers: ollama."
        base_url = self.ai_base_url.strip()
        if not base_url:
            return "AI_BASE_URL must be configured."
        from urllib.parse import urlparse

        parsed = urlparse(base_url)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
            return "AI_BASE_URL must be a valid http:// or https:// URL."
        if not self.ai_model.strip():
            return "AI_MODEL must be explicitly configured."
        return None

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
    def effective_settings_allowed_hosts(self) -> frozenset[str]:
        configured = _parse_list_setting(self.settings_allowed_hosts)
        if configured:
            return frozenset(entry.strip().lower() for entry in configured if entry.strip())
        normalized_host = self.host.strip().lower()
        hosts: set[str] = set()
        if normalized_host:
            host_fmt = f"[{normalized_host}]" if ":" in normalized_host and not normalized_host.startswith("[") else normalized_host
            hosts.add(f"{host_fmt}:{self.port}")
            if self.port in (80, 443):
                hosts.add(host_fmt)
        if self.app_env in ("development", "test"):
            hosts.add(f"127.0.0.1:{self.port}")
            hosts.add(f"localhost:{self.port}")
        if self.app_env == "test":
            hosts.add("testserver")
        return frozenset(hosts)

    @property
    def effective_settings_allowed_origins(self) -> frozenset[str]:
        configured = _parse_list_setting(self.settings_allowed_origins)
        if configured:
            return frozenset(entry.strip().rstrip("/").lower() for entry in configured if entry.strip())
        origins = {
            origin.strip().rstrip("/").lower()
            for origin in self.cors_origin_list
            if origin.strip()
        }
        if self.app_env == "test":
            origins.add("http://testserver")
        return frozenset(origins)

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

    @property
    def effective_game_images_dir(self) -> Path:
        raw = self.game_images_storage_dir.strip()
        if raw:
            path = Path(raw)
            if not path.is_absolute():
                path = BACKEND_DIR / path
            return path.resolve(strict=False)
        roots = self.effective_vision_review_media_roots
        primary_root = roots[0] if roots else (BACKEND_DIR / "data" / "media").resolve()
        return (primary_root / "game_images").resolve(strict=False)

    @property
    def effective_editing_workspace_dir(self) -> Path:
        raw = self.editing_workspace_dir.strip()
        path = Path(raw) if raw else BACKEND_DIR / "data" / "editing_workspace"
        if not path.is_absolute():
            path = BACKEND_DIR / path
        return path.resolve(strict=False)

    @property
    def effective_thumbnails_cache_dir(self) -> Path:
        raw = self.thumbnails_cache_dir.strip()
        path = Path(raw) if raw else BACKEND_DIR / "data" / "thumbnails"
        if not path.is_absolute():
            path = BACKEND_DIR / path
        return path.resolve(strict=False)

    @property
    def youtube_credentials_configured(self) -> bool:
        return bool(self.youtube_oauth_client_id.strip() and self.youtube_oauth_client_secret.strip())

    @property
    def parsed_youtube_channels(self) -> list[dict[str, str]]:
        raw = self.youtube_channels_json.strip()
        if not raw:
            return []
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return []
        if not isinstance(parsed, list):
            return []
        valid: list[dict[str, str]] = []
        for entry in parsed:
            if not isinstance(entry, dict):
                continue
            channel_key = str(entry.get("channel_key", "")).strip()
            if not channel_key:
                continue
            scope = str(entry.get("service_scope", "shared")).strip().lower()
            if scope not in ("gamecut", "codeacademy", "shared"):
                scope = "shared"
            valid.append(
                {
                    "channel_key": channel_key,
                    "service_scope": scope,
                    "channel_id": str(entry.get("channel_id", "")).strip(),
                    "label": str(entry.get("label", "")).strip() or channel_key,
                    "refresh_token": str(entry.get("refresh_token", "")).strip(),
                }
            )
        return valid

    @property
    def allowed_youtube_channel_keys(self) -> frozenset[str]:
        return frozenset(_parse_list_setting(self.youtube_allowed_channel_keys))

    def is_youtube_channel_allowed_for_publishing(self, channel_key: str) -> bool:
        cleaned = channel_key.strip()
        if not cleaned:
            return False
        allowlist = self.allowed_youtube_channel_keys
        if allowlist and cleaned not in allowlist:
            return False
        return any(c["channel_key"] == cleaned for c in self.parsed_youtube_channels)

    def youtube_publishing_configuration_error(self, channel_key: str | None = None) -> str | None:
        """Return a safe error message when YouTube publishing cannot run (never exposes secrets)."""
        if not self.youtube_publishing_enabled:
            return "YouTube publishing is disabled (YOUTUBE_PUBLISHING_ENABLED=false)."
        if not self.youtube_credentials_configured:
            return "Missing YOUTUBE_OAUTH_CLIENT_ID or YOUTUBE_OAUTH_CLIENT_SECRET."
        channels = self.parsed_youtube_channels
        if not channels:
            return "No YouTube channels are configured in YOUTUBE_CHANNELS_JSON."
        if channel_key is not None:
            cleaned = channel_key.strip()
            if not cleaned:
                return "Target YouTube channel_key is required."
            cfg = next((c for c in channels if c["channel_key"] == cleaned), None)
            if cfg is None:
                return f"YouTube channel '{cleaned}' is not configured in YOUTUBE_CHANNELS_JSON."
            allowlist = self.allowed_youtube_channel_keys
            if allowlist and cleaned not in allowlist:
                return (
                    f"YouTube channel '{cleaned}' is not permitted by YOUTUBE_ALLOWED_CHANNEL_KEYS."
                )
            if not cfg.get("refresh_token"):
                return f"No OAuth refresh token is configured for channel '{cleaned}'."
        return None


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
