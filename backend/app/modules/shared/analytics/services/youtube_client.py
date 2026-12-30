from __future__ import annotations

import json
import mimetypes
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Protocol

OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"
YOUTUBE_DATA_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"
YOUTUBE_DATA_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos"
YOUTUBE_UPLOAD_VIDEOS_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
YOUTUBE_UPLOAD_THUMBNAILS_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set"
YOUTUBE_ANALYTICS_REPORTS_URL = "https://youtubeanalytics.googleapis.com/v2/reports"

YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES = 256 * 1024
MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024
MAX_VIDEOS_LIST_BATCH_SIZE = 50
MAX_VIDEO_ANALYTICS_BATCH_SIZE = MAX_VIDEOS_LIST_BATCH_SIZE
MAX_VIDEO_TITLE_CHARS = 100
MAX_VIDEO_DESCRIPTION_BYTES = 5000
MAX_VIDEO_TAGS_TOTAL_CHARS = 500

# Verified Google OAuth 2.0 scopes for YouTube Data API v3 & Analytics API:
# - videos.insert requires one of: youtube.upload, youtube.force-ssl, youtube, youtubepartner
# - thumbnails.set requires one of: youtube.upload, youtube.force-ssl, youtube, youtubepartner
# - videos.list (private/status/processingDetails) requires one of: youtube.readonly,
#   youtube.force-ssl, youtube, youtubepartner (youtube.upload alone is NOT sufficient)
# - Analytics reports require: yt-analytics.readonly
YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload"
YOUTUBE_READONLY_SCOPE = "https://www.googleapis.com/auth/youtube.readonly"
YOUTUBE_ANALYTICS_READONLY_SCOPE = "https://www.googleapis.com/auth/yt-analytics.readonly"
YOUTUBE_FORCE_SSL_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl"
YOUTUBE_FULL_SCOPE = "https://www.googleapis.com/auth/youtube"
YOUTUBE_PARTNER_SCOPE = "https://www.googleapis.com/auth/youtubepartner"

UPLOAD_ALLOWED_SCOPES: frozenset[str] = frozenset(
    {
        YOUTUBE_UPLOAD_SCOPE,
        YOUTUBE_FORCE_SSL_SCOPE,
        YOUTUBE_FULL_SCOPE,
        YOUTUBE_PARTNER_SCOPE,
    }
)
THUMBNAIL_ALLOWED_SCOPES: frozenset[str] = UPLOAD_ALLOWED_SCOPES
VIDEO_READ_ALLOWED_SCOPES: frozenset[str] = frozenset(
    {
        YOUTUBE_READONLY_SCOPE,
        YOUTUBE_FORCE_SSL_SCOPE,
        YOUTUBE_FULL_SCOPE,
        YOUTUBE_PARTNER_SCOPE,
    }
)
ANALYTICS_READ_ALLOWED_SCOPES: frozenset[str] = frozenset(
    {
        YOUTUBE_ANALYTICS_READONLY_SCOPE,
    }
)
RECOMMENDED_PUBLISHING_SCOPES: tuple[str, ...] = (
    YOUTUBE_UPLOAD_SCOPE,
    YOUTUBE_READONLY_SCOPE,
    YOUTUBE_ANALYTICS_READONLY_SCOPE,
)

ALLOWED_PRIVACY_STATUSES: frozenset[str] = frozenset({"private", "unlisted", "public"})
ALLOWED_VIDEO_MIME_TYPES: frozenset[str] = frozenset(
    {
        "video/mp4",
        "video/quicktime",
        "video/x-matroska",
        "video/webm",
        "video/x-msvideo",
        "video/mpeg",
    }
)
ALLOWED_THUMBNAIL_MIME_TYPES: frozenset[str] = frozenset({"image/jpeg", "image/png"})

REQUESTED_ANALYTICS_METRICS = (
    "views",
    "estimatedMinutesWatched",
    "averageViewDuration",
    "subscribersGained",
    "subscribersLost",
)

VIDEO_ANALYTICS_METRICS = (
    "views",
    "estimatedMinutesWatched",
    "averageViewDuration",
    "likes",
    "comments",
    "subscribersGained",
    "subscribersLost",
)

VIDEO_ANALYTICS_METRIC_KEYS: tuple[str, ...] = (
    "views",
    "watch_time_minutes",
    "average_view_duration_seconds",
    "likes",
    "comments",
    "subscribers_gained",
    "subscribers_lost",
    "net_subscribers",
)

PrivacyStatus = Literal["private", "unlisted", "public"]

_BEARER_RE = re.compile(r"(?i)(bearer\s+)[^\s,;\"']+")
_GOOGLE_ACCESS_TOKEN_RE = re.compile(r"\bya29\.[A-Za-z0-9._\-]+")
_GOOGLE_REFRESH_TOKEN_RE = re.compile(r"\b1//[A-Za-z0-9._\-]+")
_GOOGLE_CLIENT_SECRET_RE = re.compile(r"\bGOCSPX-[A-Za-z0-9._\-]+")
_RESUMABLE_SESSION_URL_RE = re.compile(
    r"""https?://[^\s"'<>]+""",
    re.IGNORECASE,
)
_SENSITIVE_QUERY_PARAM_RE = re.compile(
    r"(?i)([?&](?:upload_id|access_token|refresh_token|client_secret|id_token|key|signature|token|code)=)[^&\s\"'<>]+"
)
_KEY_VALUE_SECRET_RE = re.compile(
    r"(?i)((?:access[_-]?token|refresh[_-]?token|client[_-]?secret|id[_-]?token|authorization|x-api-key|api[_-]?key|secret|upload_id)\s*[:=]\s*)([^\s,;\"']+)"
)
_RANGE_HEADER_RE = re.compile(r"^\s*bytes=(\d+)-(\d+)\s*$", re.IGNORECASE)
_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,64}$")
_CATEGORY_ID_RE = re.compile(r"^\d{1,4}$")



def _redact_resumable_session_url(match: re.Match[str]) -> str:
    candidate = match.group(0)
    try:
        parsed = urllib.parse.urlsplit(candidate)
        hostname = (parsed.hostname or "").lower()
    except ValueError:
        return candidate

    is_google_host = (
        hostname == "googleapis.com"
        or hostname.endswith(".googleapis.com")
    )
    if is_google_host and parsed.path.startswith("/upload/youtube/"):
        return "[REDACTED_UPLOAD_URL]"
    return candidate


def redact_youtube_secrets(
    text: str,
    *,
    secrets: Sequence[str] = (),
    max_length: int = 1000,
) -> str:
    """Redact OAuth tokens, client secrets, resumable session URLs, and sensitive query params."""
    cleaned = str(text or "")
    for secret in secrets:
        value = (secret or "").strip()
        if value:
            cleaned = cleaned.replace(value, "[REDACTED]")
    cleaned = _RESUMABLE_SESSION_URL_RE.sub(
        _redact_resumable_session_url, cleaned
    )
    cleaned = _SENSITIVE_QUERY_PARAM_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = _BEARER_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = _GOOGLE_ACCESS_TOKEN_RE.sub("[REDACTED]", cleaned)
    cleaned = _GOOGLE_REFRESH_TOKEN_RE.sub("[REDACTED]", cleaned)
    cleaned = _GOOGLE_CLIENT_SECRET_RE.sub("[REDACTED]", cleaned)
    cleaned = _KEY_VALUE_SECRET_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = cleaned.strip()
    if len(cleaned) > max_length:
        return cleaned[: max(0, max_length - 3)] + "..."
    return cleaned


class YouTubeApiError(Exception):
    """Base error raised by the YouTube client with a stable error code and retryability."""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        status_code: int = 502,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


class YouTubeConfigError(YouTubeApiError):
    def __init__(self, message: str, *, code: str = "not_configured") -> None:
        super().__init__(code, message, status_code=503, retryable=False)


class YouTubeAuthError(YouTubeApiError):
    def __init__(self, message: str) -> None:
        super().__init__("auth_expired", message, status_code=401, retryable=False)


class YouTubePermissionError(YouTubeApiError):
    def __init__(
        self,
        message: str,
        *,
        code: str = "permission_denied",
    ) -> None:
        super().__init__(code, message, status_code=403, retryable=False)


class YouTubeMissingScopeError(YouTubePermissionError):
    def __init__(
        self,
        message: str,
        *,
        code: str = "missing_upload_scope",
    ) -> None:
        super().__init__(message, code=code)


class YouTubeQuotaError(YouTubeApiError):
    def __init__(
        self,
        message: str,
        *,
        retryable: bool = False,
    ) -> None:
        super().__init__("quota_exceeded", message, status_code=429, retryable=retryable)


class YouTubeUpstreamError(YouTubeApiError):
    def __init__(self, message: str, *, code: str = "upstream_error", retryable: bool = True) -> None:
        super().__init__(code, message, status_code=502, retryable=retryable)


class YouTubeValidationError(YouTubeApiError):
    def __init__(self, message: str, *, code: str = "invalid_request") -> None:
        super().__init__(code, message, status_code=422, retryable=False)


class YouTubeSessionExpiredError(YouTubeApiError):
    def __init__(self, message: str) -> None:
        super().__init__("upload_session_expired", message, status_code=410, retryable=False)


class YouTubeNotFoundError(YouTubeApiError):
    def __init__(self, message: str) -> None:
        super().__init__("video_not_found", message, status_code=404, retryable=False)


@dataclass(frozen=True)
class OAuthTokenInfo:
    """Server-side OAuth access token metadata with redacted repr."""

    access_token: str = field(repr=False)
    expires_in: int | None = None
    granted_scopes: frozenset[str] = field(default_factory=frozenset)
    scopes_reported: bool = False


@dataclass(frozen=True)
class YouTubeFetchResult:
    youtube_channel_id: str | None
    channel_title: str | None
    custom_url: str | None
    period_start: str
    period_end: str
    metrics: dict[str, Any]
    daily_series: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class YouTubeVideoMetadata:
    """Validated YouTube snippet + status metadata sent during resumable upload initiation."""

    title: str
    description: str = ""
    tags: tuple[str, ...] = ()
    category_id: str = "20"
    privacy_status: PrivacyStatus = "private"
    self_declared_made_for_kids: bool = False
    publish_at: str | None = None
    default_language: str | None = None

    def to_request_body(self) -> dict[str, Any]:
        snippet: dict[str, Any] = {
            "title": self.title,
            "description": self.description,
            "categoryId": self.category_id,
        }
        if self.tags:
            snippet["tags"] = list(self.tags)
        if self.default_language:
            snippet["defaultLanguage"] = self.default_language

        status_obj: dict[str, Any] = {
            "privacyStatus": self.privacy_status,
            "selfDeclaredMadeForKids": self.self_declared_made_for_kids,
        }
        if self.publish_at:
            status_obj["publishAt"] = self.publish_at

        return {"snippet": snippet, "status": status_obj}


@dataclass(frozen=True)
class ResumableSession:
    """Server-side resumable upload session handle; upload_url is hidden from repr."""

    upload_url: str = field(repr=False)
    total_size_bytes: int
    mime_type: str


@dataclass(frozen=True)
class YouTubeVideoUploadResult:
    video_id: str
    youtube_url: str
    title: str | None = None
    privacy_status: str | None = None
    upload_status: str | None = None
    processing_status: str | None = None


@dataclass(frozen=True)
class ResumableProbeResult:
    status: Literal["incomplete", "completed"]
    bytes_uploaded: int
    video: YouTubeVideoUploadResult | None = None


@dataclass(frozen=True)
class ChunkUploadResult:
    status: Literal["incomplete", "completed"]
    bytes_uploaded: int
    video: YouTubeVideoUploadResult | None = None


@dataclass(frozen=True)
class YouTubeThumbnailResult:
    video_id: str
    uploaded: bool
    default_url: str | None = None


@dataclass(frozen=True)
class YouTubeVideoDetails:
    video_id: str
    youtube_url: str
    title: str | None = None
    description: str | None = None
    privacy_status: str | None = None
    publish_at: str | None = None
    published_at: str | None = None
    upload_status: str | None = None
    rejection_reason: str | None = None
    processing_status: str | None = None
    processing_failure_reason: str | None = None
    processing_parts_processed: int | None = None
    processing_parts_total: int | None = None
    view_count: int | None = None
    like_count: int | None = None
    comment_count: int | None = None


@dataclass(frozen=True)
class YouTubeVideoDailyMetric:
    report_date: str
    views: int | None = None
    watch_time_minutes: float | None = None
    average_view_duration_seconds: float | None = None
    likes: int | None = None
    comments: int | None = None
    subscribers_gained: int | None = None
    subscribers_lost: int | None = None
    unavailable_metrics: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "report_date": self.report_date,
            "views": self.views,
            "watch_time_minutes": self.watch_time_minutes,
            "average_view_duration_seconds": self.average_view_duration_seconds,
            "likes": self.likes,
            "comments": self.comments,
            "subscribers_gained": self.subscribers_gained,
            "subscribers_lost": self.subscribers_lost,
            "unavailable_metrics": list(self.unavailable_metrics),
        }


@dataclass(frozen=True)
class YouTubeVideoAnalyticsResult:
    video_id: str
    period_start: str
    period_end: str
    has_analytics_rows: bool
    metrics: dict[str, Any]
    daily_series: list[YouTubeVideoDailyMetric] = field(default_factory=list)


@dataclass(frozen=True)
class YouTubeVideoAnalyticsBatchResult:
    youtube_channel_id: str | None
    period_start: str
    period_end: str
    requested_video_ids: list[str]
    videos: dict[str, YouTubeVideoAnalyticsResult]
    daily_series_included: bool
    daily_error_code: str | None = None
    daily_error_message: str | None = None


class YouTubeApiClient(Protocol):
    def fetch_channel_analytics(
        self,
        *,
        channel_key: str,
        channel_id: str,
        refresh_token: str,
        period_start: str,
        period_end: str,
    ) -> YouTubeFetchResult: ...


def parse_granted_scopes(raw_scope: Any) -> frozenset[str]:
    if not isinstance(raw_scope, str):
        return frozenset()
    return frozenset(part.strip() for part in raw_scope.split() if part.strip())


def has_upload_scope(granted_scopes: frozenset[str]) -> bool:
    return bool(granted_scopes & UPLOAD_ALLOWED_SCOPES)


def has_thumbnail_scope(granted_scopes: frozenset[str]) -> bool:
    return bool(granted_scopes & THUMBNAIL_ALLOWED_SCOPES)


def has_video_read_scope(granted_scopes: frozenset[str]) -> bool:
    return bool(granted_scopes & VIDEO_READ_ALLOWED_SCOPES)


def has_analytics_read_scope(granted_scopes: frozenset[str]) -> bool:
    return bool(granted_scopes & ANALYTICS_READ_ALLOWED_SCOPES)


def check_token_capabilities(token_info: OAuthTokenInfo) -> dict[str, Any]:
    """Summarize upload/thumbnail/video-read capabilities without exposing tokens."""
    scopes_reported = token_info.scopes_reported
    return {
        "scopes_reported": scopes_reported,
        "granted_scopes": sorted(token_info.granted_scopes),
        "can_upload": has_upload_scope(token_info.granted_scopes) if scopes_reported else None,
        "can_set_thumbnail": (
            has_thumbnail_scope(token_info.granted_scopes) if scopes_reported else None
        ),
        "can_read_videos": (
            has_video_read_scope(token_info.granted_scopes) if scopes_reported else None
        ),
        "can_read_analytics": (
            (YOUTUBE_ANALYTICS_READONLY_SCOPE in token_info.granted_scopes)
            if scopes_reported
            else None
        ),
        "recommended_scopes": list(RECOMMENDED_PUBLISHING_SCOPES),
    }


def _reconsent_guidance(operation: str, accepted_scopes: frozenset[str]) -> str:
    accepted = ", ".join(sorted(accepted_scopes))
    recommended = " ".join(RECOMMENDED_PUBLISHING_SCOPES)
    return (
        f"OAuth refresh token lacks permission for {operation}. "
        f"Accepted scopes: {accepted}. "
        f"Re-consent the channel with offline access requesting: {recommended}."
    )


def validate_youtube_video_metadata(
    *,
    title: str,
    description: str = "",
    tags: Sequence[str] = (),
    category_id: str = "20",
    privacy_status: str = "private",
    self_declared_made_for_kids: bool = False,
    publish_at: str | None = None,
    default_language: str | None = None,
) -> YouTubeVideoMetadata:
    """Validate YouTube Data API v3 snippet and status metadata limits before sending requests."""
    if not isinstance(title, str):
        raise YouTubeValidationError("Video title must be a string.")
    cleaned_title = title.strip()
    if not cleaned_title:
        raise YouTubeValidationError("Video title is required.")
    if len(cleaned_title) > MAX_VIDEO_TITLE_CHARS:
        raise YouTubeValidationError(
            f"Video title ({len(cleaned_title)} chars) exceeds YouTube limit of {MAX_VIDEO_TITLE_CHARS}."
        )
    if "<" in cleaned_title or ">" in cleaned_title:
        raise YouTubeValidationError("Video title cannot contain '<' or '>' characters.")

    if not isinstance(description, str):
        raise YouTubeValidationError("Video description must be a string.")
    cleaned_desc = description.strip()
    if len(cleaned_desc.encode("utf-8")) > MAX_VIDEO_DESCRIPTION_BYTES:
        raise YouTubeValidationError(
            f"Video description exceeds YouTube limit of {MAX_VIDEO_DESCRIPTION_BYTES} UTF-8 bytes."
        )
    if "<" in cleaned_desc or ">" in cleaned_desc:
        raise YouTubeValidationError("Video description cannot contain '<' or '>' characters.")

    cleaned_tags: list[str] = []
    seen_lower: set[str] = set()
    for raw_tag in tags:
        if not isinstance(raw_tag, str):
            raise YouTubeValidationError("All video tags must be strings.")
        tag = raw_tag.strip()
        if not tag:
            continue
        if "<" in tag or ">" in tag:
            raise YouTubeValidationError("Video tags cannot contain '<' or '>' characters.")
        lowered = tag.lower()
        if lowered not in seen_lower:
            cleaned_tags.append(tag)
            seen_lower.add(lowered)

    # YouTube counts combined tag length including commas and quotes around multi-word tags.
    total_tag_chars = 0
    for idx, tag in enumerate(cleaned_tags):
        if idx > 0:
            total_tag_chars += 1
        total_tag_chars += len(tag) + (2 if " " in tag else 0)
    if total_tag_chars > MAX_VIDEO_TAGS_TOTAL_CHARS:
        raise YouTubeValidationError(
            f"Video tags combined length ({total_tag_chars} chars) exceeds YouTube limit of {MAX_VIDEO_TAGS_TOTAL_CHARS}."
        )

    cleaned_cat = str(category_id).strip()
    if not _CATEGORY_ID_RE.match(cleaned_cat):
        raise YouTubeValidationError(
            f"Invalid YouTube category_id '{cleaned_cat}'. Must be a 1-4 digit numeric string."
        )

    cleaned_privacy = str(privacy_status).strip().lower()
    if cleaned_privacy not in ALLOWED_PRIVACY_STATUSES:
        allowed = ", ".join(sorted(ALLOWED_PRIVACY_STATUSES))
        raise YouTubeValidationError(
            f"Invalid privacy_status '{privacy_status}'. Allowed: {allowed}."
        )

    if not isinstance(self_declared_made_for_kids, bool):
        raise YouTubeValidationError("self_declared_made_for_kids must be a boolean.")

    cleaned_publish_at: str | None = None
    if publish_at is not None and str(publish_at).strip():
        raw_pub = str(publish_at).strip()
        try:
            normalized_iso = raw_pub[:-1] + "+00:00" if raw_pub.endswith("Z") else raw_pub
            parsed_dt = datetime.fromisoformat(normalized_iso)
            if parsed_dt.tzinfo is None:
                raise YouTubeValidationError(
                    "publish_at must include timezone information (ISO-8601 UTC recommended)."
                )
        except ValueError as exc:
            raise YouTubeValidationError(f"Invalid publish_at timestamp '{raw_pub}'.") from exc
        if cleaned_privacy != "private":
            raise YouTubeValidationError(
                "Scheduled publishing (publish_at) requires privacy_status='private'."
            )
        cleaned_publish_at = raw_pub

    cleaned_lang: str | None = None
    if default_language is not None and default_language.strip():
        cleaned_lang = default_language.strip()[:16]

    return YouTubeVideoMetadata(
        title=cleaned_title,
        description=cleaned_desc,
        tags=tuple(cleaned_tags),
        category_id=cleaned_cat,
        privacy_status=cleaned_privacy,  # type: ignore[arg-type]
        self_declared_made_for_kids=self_declared_made_for_kids,
        publish_at=cleaned_publish_at,
        default_language=cleaned_lang,
    )


def validate_resumable_session_url(session_url: str) -> str:
    """Allow resumable upload URLs only over HTTPS on Google API hosts."""
    if not isinstance(session_url, str) or not session_url.strip():
        raise YouTubeValidationError("Resumable upload session URL is required.")
    cleaned = session_url.strip()
    parsed = urllib.parse.urlparse(cleaned)
    host = (parsed.hostname or "").lower()
    if parsed.scheme.lower() != "https":
        raise YouTubeValidationError("Resumable upload session URL must use https://.")
    if parsed.username is not None or parsed.password is not None:
        raise YouTubeValidationError("Resumable upload session URL must not contain credentials.")
    if parsed.port not in (None, 443):
        raise YouTubeValidationError("Resumable upload session URL must use the default HTTPS port.")
    if host != "www.googleapis.com" and not host.endswith(".googleapis.com"):
        raise YouTubeValidationError(
            "Resumable upload session URL host is not an approved Google API endpoint."
        )
    if not parsed.path.startswith("/upload/youtube/"):
        raise YouTubeValidationError(
            "Resumable upload session URL path must target /upload/youtube/."
        )
    return cleaned


def validate_video_id(video_id: str) -> str:
    cleaned = str(video_id or "").strip()
    if not _VIDEO_ID_RE.match(cleaned):
        raise YouTubeValidationError(f"Invalid YouTube video ID '{cleaned}'.")
    return cleaned


def parse_range_header(range_header: str | None, *, total_size_bytes: int) -> int:
    """Parse HTTP 308 Range header ('bytes=0-N') into confirmed byte offset (N + 1)."""
    if not range_header or not range_header.strip():
        return 0
    match = _RANGE_HEADER_RE.match(range_header)
    if match is None:
        raise YouTubeUpstreamError(
            f"Unexpected Range header format on HTTP 308 response: '{range_header}'."
        )
    start_byte = int(match.group(1))
    end_byte = int(match.group(2))
    if start_byte != 0 or end_byte < 0 or end_byte >= total_size_bytes:
        raise YouTubeUpstreamError(
            f"Out-of-bounds Range header '{range_header}' for total size {total_size_bytes}."
        )
    return end_byte + 1


def _get_header_ci(headers: Any, target: str) -> str | None:
    if headers is None:
        return None
    if hasattr(headers, "get"):
        val = headers.get(target)
        if isinstance(val, str):
            return val
    if isinstance(headers, Mapping):
        lowered = target.lower()
        for key, val in headers.items():
            if str(key).lower() == lowered and isinstance(val, str):
                return val
    return None


def _classify_http_error(
    status: int,
    body_text: str,
    context: str,
    *,
    secrets: Sequence[str] = (),
    expect_scope_code: str | None = None,
    accepted_scopes: frozenset[str] | None = None,
) -> YouTubeApiError:
    reason = ""
    message = f"{context} failed with HTTP {status}."
    try:
        payload = json.loads(body_text)
        err = payload.get("error")
        if isinstance(err, dict):
            if isinstance(err.get("message"), str) and err["message"].strip():
                message = err["message"].strip()
            errors_list = err.get("errors")
            if isinstance(errors_list, list) and errors_list and isinstance(errors_list[0], dict):
                reason = str(errors_list[0].get("reason", "")).strip()
        elif isinstance(err, str):
            reason = err.strip()
            desc = payload.get("error_description")
            if isinstance(desc, str) and desc.strip():
                message = desc.strip()
    except (json.JSONDecodeError, AttributeError):
        if body_text.strip():
            message = body_text.strip()

    safe_message = redact_youtube_secrets(message, secrets=secrets, max_length=600)

    if reason == "invalid_grant" or status == 401:
        return YouTubeAuthError(f"YouTube OAuth credentials expired or were revoked: {safe_message}")
    if reason in ("quotaExceeded", "dailyLimitExceeded", "uploadLimitExceeded"):
        return YouTubeQuotaError(f"YouTube API quota exceeded: {safe_message}", retryable=False)
    if status == 429 or reason in ("rateLimitExceeded", "userRateLimitExceeded"):
        return YouTubeQuotaError(f"YouTube API rate limit exceeded: {safe_message}", retryable=True)
    if reason in ("insufficientPermissions", "insufficient_scope") or (
        status == 403 and "insufficient" in safe_message.lower() and "scope" in safe_message.lower()
    ):
        if expect_scope_code is not None:
            guidance = (
                f" {_reconsent_guidance(context, accepted_scopes)}"
                if accepted_scopes
                else ""
            )
            return YouTubeMissingScopeError(
                f"YouTube API missing required OAuth scope for {context}: {safe_message}.{guidance}",
                code=expect_scope_code,
            )
        return YouTubePermissionError(f"YouTube API permission denied: {safe_message}")
    if status == 403 or reason in ("forbidden", "accessNotConfigured"):
        return YouTubePermissionError(f"YouTube API permission denied: {safe_message}")
    if status in (400, 422):
        return YouTubeValidationError(f"YouTube API rejected request ({status}): {safe_message}")
    if status == 404:
        return YouTubeNotFoundError(f"YouTube resource not found: {safe_message}")
    return YouTubeUpstreamError(
        f"YouTube API error ({status}): {safe_message}",
        retryable=status >= 500 or status in (408, 425),
    )


def _http_json_request(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    timeout: float = 15.0,
    context: str = "YouTube API request",
    secrets: Sequence[str] = (),
    expect_scope_code: str | None = None,
    accepted_scopes: frozenset[str] | None = None,
) -> dict[str, Any]:
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise YouTubeUpstreamError(f"{context} returned an unexpected non-object response.")
            return parsed
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")
        except OSError:
            pass
        raise _classify_http_error(
            exc.code,
            body,
            context,
            secrets=secrets,
            expect_scope_code=expect_scope_code,
            accepted_scopes=accepted_scopes,
        ) from exc
    except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
        safe_exc = redact_youtube_secrets(str(exc), secrets=secrets, max_length=400)
        raise YouTubeUpstreamError(
            f"{context} failed due to a network error: {safe_exc}",
            retryable=True,
        ) from exc
    except json.JSONDecodeError as exc:
        raise YouTubeUpstreamError(f"{context} returned invalid JSON.", retryable=False) from exc


def _to_int_or_none(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return None


def _to_float_or_none(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _build_empty_video_metrics() -> dict[str, Any]:
    return {
        "views": None,
        "watch_time_minutes": None,
        "average_view_duration_seconds": None,
        "likes": None,
        "comments": None,
        "subscribers_gained": None,
        "subscribers_lost": None,
        "net_subscribers": None,
        "unavailable_metrics": list(VIDEO_ANALYTICS_METRIC_KEYS),
    }


def _extract_column_index(payload: dict[str, Any]) -> dict[str, int]:
    col_headers = payload.get("columnHeaders") or []
    col_index: dict[str, int] = {}
    if isinstance(col_headers, list):
        for idx, header in enumerate(col_headers):
            if isinstance(header, dict) and isinstance(header.get("name"), str):
                col_index[header["name"]] = idx
    return col_index


def _extract_video_metric_values(
    row: list[Any],
    col_index: dict[str, int],
) -> tuple[dict[str, Any], list[str]]:
    def _cell(name: str) -> Any:
        i = col_index.get(name)
        if i is None or i >= len(row):
            return None
        return row[i]

    views = _to_int_or_none(_cell("views"))
    watch_raw = _to_float_or_none(_cell("estimatedMinutesWatched"))
    watch_time = round(watch_raw, 2) if watch_raw is not None else None
    avd_raw = _to_float_or_none(_cell("averageViewDuration"))
    avg_duration = round(avd_raw, 2) if avd_raw is not None else None
    likes = _to_int_or_none(_cell("likes"))
    comments = _to_int_or_none(_cell("comments"))
    subs_gained = _to_int_or_none(_cell("subscribersGained"))
    subs_lost = _to_int_or_none(_cell("subscribersLost"))

    net_subs: int | None = None
    if subs_gained is not None or subs_lost is not None:
        net_subs = (subs_gained or 0) - (subs_lost or 0)

    values: dict[str, Any] = {
        "views": views,
        "watch_time_minutes": watch_time,
        "average_view_duration_seconds": avg_duration,
        "likes": likes,
        "comments": comments,
        "subscribers_gained": subs_gained,
        "subscribers_lost": subs_lost,
        "net_subscribers": net_subs,
    }
    unavailable = [k for k in VIDEO_ANALYTICS_METRIC_KEYS if values[k] is None]
    return values, unavailable


def _parse_video_analytics_summary_rows(
    payload: dict[str, Any],
    *,
    requested_video_ids: Sequence[str],
) -> dict[str, tuple[bool, dict[str, Any]]]:
    col_index = _extract_column_index(payload)
    raw_rows = payload.get("rows") or []
    allowed = set(requested_video_ids)
    parsed: dict[str, tuple[bool, dict[str, Any]]] = {}

    if isinstance(raw_rows, list):
        video_idx = col_index.get("video")
        for row in raw_rows:
            if not isinstance(row, list) or video_idx is None or video_idx >= len(row):
                continue
            vid = str(row[video_idx] or "").strip()
            if not vid or vid not in allowed:
                continue
            values, unavailable = _extract_video_metric_values(row, col_index)
            values["unavailable_metrics"] = unavailable
            parsed[vid] = (True, values)

    for vid in requested_video_ids:
        if vid not in parsed:
            parsed[vid] = (False, _build_empty_video_metrics())
    return parsed


def _parse_video_analytics_daily_rows(
    payload: dict[str, Any],
    *,
    requested_video_ids: Sequence[str],
) -> dict[str, list[YouTubeVideoDailyMetric]]:
    col_index = _extract_column_index(payload)
    raw_rows = payload.get("rows") or []
    allowed = set(requested_video_ids)
    by_video: dict[str, dict[str, YouTubeVideoDailyMetric]] = {}

    if isinstance(raw_rows, list):
        day_idx = col_index.get("day")
        video_idx = col_index.get("video")
        for row in raw_rows:
            if (
                not isinstance(row, list)
                or day_idx is None
                or video_idx is None
                or day_idx >= len(row)
                or video_idx >= len(row)
            ):
                continue
            report_date = str(row[day_idx] or "").strip()
            vid = str(row[video_idx] or "").strip()
            if not report_date or len(report_date) != 10 or not vid or vid not in allowed:
                continue
            values, unavailable = _extract_video_metric_values(row, col_index)
            point_unavailable = [k for k in unavailable if k != "net_subscribers"]
            by_video.setdefault(vid, {})[report_date] = YouTubeVideoDailyMetric(
                report_date=report_date,
                views=values["views"],
                watch_time_minutes=values["watch_time_minutes"],
                average_view_duration_seconds=values["average_view_duration_seconds"],
                likes=values["likes"],
                comments=values["comments"],
                subscribers_gained=values["subscribers_gained"],
                subscribers_lost=values["subscribers_lost"],
                unavailable_metrics=point_unavailable,
            )

    return {
        vid: [points[d] for d in sorted(points.keys())]
        for vid, points in by_video.items()
    }


def _chunk_video_ids(video_ids: Sequence[str], batch_size: int) -> list[list[str]]:
    return [
        list(video_ids[idx : idx + batch_size])
        for idx in range(0, len(video_ids), batch_size)
    ]


def _parse_video_upload_result(payload: Any, *, context: str) -> YouTubeVideoUploadResult:
    if not isinstance(payload, dict):
        raise YouTubeUpstreamError(
            f"{context} returned an unexpected non-object completion response.",
            retryable=False,
        )
    raw_id = payload.get("id")
    if not isinstance(raw_id, str) or not raw_id.strip():
        raise YouTubeUpstreamError(
            f"{context} completed without returning a confirmed YouTube video ID.",
            retryable=False,
        )
    video_id = raw_id.strip()
    snippet = payload.get("snippet") if isinstance(payload.get("snippet"), dict) else {}
    status_obj = payload.get("status") if isinstance(payload.get("status"), dict) else {}
    proc = (
        payload.get("processingDetails")
        if isinstance(payload.get("processingDetails"), dict)
        else {}
    )
    return YouTubeVideoUploadResult(
        video_id=video_id,
        youtube_url=f"https://www.youtube.com/watch?v={video_id}",
        title=str(snippet.get("title")).strip() if isinstance(snippet.get("title"), str) else None,
        privacy_status=(
            str(status_obj.get("privacyStatus")).strip()
            if isinstance(status_obj.get("privacyStatus"), str)
            else None
        ),
        upload_status=(
            str(status_obj.get("uploadStatus")).strip()
            if isinstance(status_obj.get("uploadStatus"), str)
            else None
        ),
        processing_status=(
            str(proc.get("processingStatus")).strip()
            if isinstance(proc.get("processingStatus"), str)
            else None
        ),
    )


def _read_bounded_chunk(file_path: Path, *, offset: int, chunk_size_bytes: int, total_size_bytes: int) -> bytes:
    if not file_path.exists() or not file_path.is_file():
        raise YouTubeValidationError("Upload source file does not exist or is not a regular file.")
    actual_size = file_path.stat().st_size
    if actual_size != total_size_bytes:
        raise YouTubeValidationError(
            f"Upload source file size changed (expected {total_size_bytes} bytes, found {actual_size})."
        )
    remaining = total_size_bytes - offset
    if remaining <= 0:
        raise YouTubeValidationError("Upload offset must be less than total_size_bytes.")
    read_len = min(chunk_size_bytes, remaining)
    with file_path.open("rb") as handle:
        handle.seek(offset)
        chunk = handle.read(read_len)
    if not chunk:
        raise YouTubeValidationError("Failed to read upload chunk from source file.")
    return chunk


class GoogleYouTubeApiClient:
    """Real Google OAuth + YouTube Data API v3 + YouTube Analytics API client."""

    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        timeout_seconds: float = 15.0,
        upload_timeout_seconds: float = 120.0,
    ) -> None:
        self._client_id = client_id.strip()
        self._client_secret = client_secret.strip()
        self._timeout = max(1.0, float(timeout_seconds))
        self._upload_timeout = max(1.0, float(upload_timeout_seconds))

    def _base_secrets(self, *extra: str) -> tuple[str, ...]:
        items: list[str] = []
        if self._client_secret:
            items.append(self._client_secret)
        for value in extra:
            cleaned = (value or "").strip()
            if cleaned:
                items.append(cleaned)
        return tuple(items)

    def refresh_access_token(self, refresh_token: str) -> OAuthTokenInfo:
        """Exchange a refresh token for a short-lived access token and capture reported scopes."""
        if not self._client_id or not self._client_secret:
            raise YouTubeConfigError(
                "Missing YOUTUBE_OAUTH_CLIENT_ID or YOUTUBE_OAUTH_CLIENT_SECRET.",
                code="missing_credentials",
            )
        cleaned_refresh = refresh_token.strip()
        if not cleaned_refresh:
            raise YouTubeConfigError(
                "Missing OAuth refresh token for the requested channel.",
                code="missing_credentials",
            )
        form = urllib.parse.urlencode(
            {
                "client_id": self._client_id,
                "client_secret": self._client_secret,
                "refresh_token": cleaned_refresh,
                "grant_type": "refresh_token",
            }
        ).encode("utf-8")
        payload = _http_json_request(
            OAUTH_TOKEN_URL,
            method="POST",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            data=form,
            timeout=self._timeout,
            context="Google OAuth token refresh",
            secrets=self._base_secrets(cleaned_refresh),
        )
        access_token = payload.get("access_token")
        if not isinstance(access_token, str) or not access_token.strip():
            raise YouTubeAuthError("OAuth token refresh did not return an access token.")
        raw_scope = payload.get("scope")
        scopes_reported = isinstance(raw_scope, str) and bool(raw_scope.strip())
        expires_in = _to_int_or_none(payload.get("expires_in"))
        return OAuthTokenInfo(
            access_token=access_token.strip(),
            expires_in=expires_in,
            granted_scopes=parse_granted_scopes(raw_scope),
            scopes_reported=scopes_reported,
        )

    def _exchange_refresh_token(self, refresh_token: str) -> str:
        """Backward-compatible wrapper returning only the access token string."""
        return self.refresh_access_token(refresh_token).access_token

    def _resolve_token(
        self,
        *,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        require_upload: bool = False,
        require_video_read: bool = False,
        require_analytics_read: bool = False,
        operation: str = "YouTube request",
    ) -> tuple[str, tuple[str, ...]]:
        resolved_info = token_info
        if resolved_info is None and access_token is not None and access_token.strip():
            resolved_info = OAuthTokenInfo(
                access_token=access_token.strip(),
                scopes_reported=False,
            )
        if resolved_info is None:
            if refresh_token is None or not refresh_token.strip():
                raise YouTubeConfigError(
                    "Missing OAuth credentials for the requested channel.",
                    code="missing_credentials",
                )
            resolved_info = self.refresh_access_token(refresh_token)

        if require_upload and resolved_info.scopes_reported and not has_upload_scope(resolved_info.granted_scopes):
            raise YouTubeMissingScopeError(
                _reconsent_guidance(operation, UPLOAD_ALLOWED_SCOPES),
                code="missing_upload_scope",
            )
        if (
            require_video_read
            and resolved_info.scopes_reported
            and not has_video_read_scope(resolved_info.granted_scopes)
        ):
            raise YouTubeMissingScopeError(
                _reconsent_guidance(operation, VIDEO_READ_ALLOWED_SCOPES),
                code="missing_video_read_scope",
            )
        if (
            require_analytics_read
            and resolved_info.scopes_reported
            and not has_analytics_read_scope(resolved_info.granted_scopes)
        ):
            raise YouTubeMissingScopeError(
                _reconsent_guidance(operation, ANALYTICS_READ_ALLOWED_SCOPES),
                code="missing_analytics_scope",
            )

        secrets = self._base_secrets(refresh_token or "", resolved_info.access_token)
        return resolved_info.access_token, secrets

    def inspect_token_capabilities(self, refresh_token: str) -> dict[str, Any]:
        """Refresh token and report granted YouTube capabilities without exposing token values."""
        info = self.refresh_access_token(refresh_token)
        return check_token_capabilities(info)

    def fetch_channel_analytics(
        self,
        *,
        channel_key: str,
        channel_id: str,
        refresh_token: str,
        period_start: str,
        period_end: str,
    ) -> YouTubeFetchResult:
        access_token = self._exchange_refresh_token(refresh_token)
        secrets = self._base_secrets(refresh_token, access_token)
        auth_headers = {
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
        }

        channel_params: dict[str, str] = {"part": "snippet,statistics"}
        if channel_id.strip():
            channel_params["id"] = channel_id.strip()
        else:
            channel_params["mine"] = "true"
        channel_url = f"{YOUTUBE_DATA_CHANNELS_URL}?{urllib.parse.urlencode(channel_params)}"
        channel_payload = _http_json_request(
            channel_url,
            headers=auth_headers,
            timeout=self._timeout,
            context=f"YouTube Data API channels lookup ({channel_key})",
            secrets=secrets,
        )

        items = channel_payload.get("items") or []
        channel_item = items[0] if isinstance(items, list) and items else None
        if not isinstance(channel_item, dict):
            raise YouTubeUpstreamError(
                f"YouTube Data API returned no channel record for '{channel_key}'."
            )

        snippet = channel_item.get("snippet") if isinstance(channel_item.get("snippet"), dict) else {}
        statistics = (
            channel_item.get("statistics") if isinstance(channel_item.get("statistics"), dict) else {}
        )
        resolved_channel_id = str(channel_item.get("id") or channel_id or "").strip() or None
        channel_title = str(snippet.get("title") or "").strip() or None
        custom_url = str(snippet.get("customUrl") or "").strip() or None

        report_params = urllib.parse.urlencode(
            {
                "ids": f"channel=={resolved_channel_id}" if resolved_channel_id else "channel==MINE",
                "startDate": period_start,
                "endDate": period_end,
                "metrics": ",".join(REQUESTED_ANALYTICS_METRICS),
                "dimensions": "day",
                "sort": "day",
            }
        )
        report_url = f"{YOUTUBE_ANALYTICS_REPORTS_URL}?{report_params}"
        report_payload = _http_json_request(
            report_url,
            headers=auth_headers,
            timeout=self._timeout,
            context=f"YouTube Analytics API report ({channel_key})",
            secrets=secrets,
        )

        col_headers = report_payload.get("columnHeaders") or []
        col_index: dict[str, int] = {}
        if isinstance(col_headers, list):
            for idx, header in enumerate(col_headers):
                if isinstance(header, dict) and isinstance(header.get("name"), str):
                    col_index[header["name"]] = idx

        raw_rows = report_payload.get("rows") or []
        daily_series: list[dict[str, Any]] = []
        views_sum: int | None = None
        watch_time_sum: float | None = None
        subs_gained_sum: int | None = None
        subs_lost_sum: int | None = None
        weighted_duration_num = 0.0
        weighted_duration_den = 0.0
        duration_fallback_vals: list[float] = []

        if isinstance(raw_rows, list):
            for row in raw_rows:
                if not isinstance(row, list):
                    continue
                day_idx = col_index.get("day")
                day_val = str(row[day_idx]) if day_idx is not None and day_idx < len(row) else ""
                if not day_val:
                    continue

                def _cell(name: str) -> Any:
                    i = col_index.get(name)
                    if i is None or i >= len(row):
                        return None
                    return row[i]

                row_views = _to_int_or_none(_cell("views"))
                row_watch = _to_float_or_none(_cell("estimatedMinutesWatched"))
                row_avd = _to_float_or_none(_cell("averageViewDuration"))
                row_gained = _to_int_or_none(_cell("subscribersGained"))
                row_lost = _to_int_or_none(_cell("subscribersLost"))

                if row_views is not None:
                    views_sum = (views_sum or 0) + row_views
                if row_watch is not None:
                    watch_time_sum = (watch_time_sum or 0.0) + row_watch
                if row_gained is not None:
                    subs_gained_sum = (subs_gained_sum or 0) + row_gained
                if row_lost is not None:
                    subs_lost_sum = (subs_lost_sum or 0) + row_lost
                if row_avd is not None:
                    if row_views is not None and row_views > 0:
                        weighted_duration_num += row_avd * row_views
                        weighted_duration_den += row_views
                    else:
                        duration_fallback_vals.append(row_avd)

                daily_series.append(
                    {
                        "day": day_val,
                        "views": row_views,
                        "watch_time_minutes": round(row_watch, 2) if row_watch is not None else None,
                        "average_view_duration_seconds": (
                            round(row_avd, 2) if row_avd is not None else None
                        ),
                        "subscribers_gained": row_gained,
                        "subscribers_lost": row_lost,
                    }
                )

        avg_view_duration: float | None = None
        if weighted_duration_den > 0:
            avg_view_duration = round(weighted_duration_num / weighted_duration_den, 2)
        elif duration_fallback_vals:
            avg_view_duration = round(
                sum(duration_fallback_vals) / len(duration_fallback_vals), 2
            )

        net_subscribers: int | None = None
        if subs_gained_sum is not None or subs_lost_sum is not None:
            net_subscribers = (subs_gained_sum or 0) - (subs_lost_sum or 0)

        hidden_subs = bool(statistics.get("hiddenSubscriberCount"))
        subscriber_count_total = (
            None if hidden_subs else _to_int_or_none(statistics.get("subscriberCount"))
        )
        video_count_total = _to_int_or_none(statistics.get("videoCount"))
        total_view_count = _to_int_or_none(statistics.get("viewCount"))

        unavailable_metrics: list[str] = []
        if views_sum is None:
            unavailable_metrics.append("views")
        if watch_time_sum is None:
            unavailable_metrics.append("watch_time_minutes")
        if avg_view_duration is None:
            unavailable_metrics.append("average_view_duration_seconds")
        if subs_gained_sum is None:
            unavailable_metrics.append("subscribers_gained")
        if subs_lost_sum is None:
            unavailable_metrics.append("subscribers_lost")
        if subscriber_count_total is None:
            unavailable_metrics.append("subscriber_count_total")
        if video_count_total is None:
            unavailable_metrics.append("video_count_total")
        if total_view_count is None:
            unavailable_metrics.append("total_view_count")

        metrics: dict[str, Any] = {
            "views": views_sum,
            "watch_time_minutes": round(watch_time_sum, 2) if watch_time_sum is not None else None,
            "average_view_duration_seconds": avg_view_duration,
            "subscribers_gained": subs_gained_sum,
            "subscribers_lost": subs_lost_sum,
            "net_subscribers": net_subscribers,
            "subscriber_count_total": subscriber_count_total,
            "video_count_total": video_count_total,
            "total_view_count": total_view_count,
            "unavailable_metrics": unavailable_metrics,
        }

        return YouTubeFetchResult(
            youtube_channel_id=resolved_channel_id,
            channel_title=channel_title,
            custom_url=custom_url,
            period_start=period_start,
            period_end=period_end,
            metrics=metrics,
            daily_series=daily_series,
        )

    def initiate_resumable_upload(
        self,
        *,
        metadata: YouTubeVideoMetadata,
        content_length: int,
        mime_type: str,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> ResumableSession:
        """Initiate a YouTube resumable upload session and return its server-side session URI."""
        if isinstance(content_length, bool) or not isinstance(content_length, int) or content_length <= 0:
            raise YouTubeValidationError("content_length must be a positive integer byte count.")
        cleaned_mime = str(mime_type or "").split(";")[0].strip().lower()
        if cleaned_mime not in ALLOWED_VIDEO_MIME_TYPES:
            allowed = ", ".join(sorted(ALLOWED_VIDEO_MIME_TYPES))
            raise YouTubeValidationError(
                f"Unsupported video MIME type '{cleaned_mime}'. Allowed: {allowed}."
            )

        resolved_token, secrets = self._resolve_token(
            refresh_token=refresh_token,
            access_token=access_token,
            token_info=token_info,
            require_upload=True,
            operation="videos.insert",
        )
        timeout = max(1.0, float(timeout_seconds)) if timeout_seconds is not None else self._upload_timeout
        url = f"{YOUTUBE_UPLOAD_VIDEOS_URL}?{urllib.parse.urlencode({'uploadType': 'resumable', 'part': 'snippet,status'})}"
        body = json.dumps(metadata.to_request_body()).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Authorization": f"Bearer {resolved_token}",
                "Content-Type": "application/json; charset=UTF-8",
                "Accept": "application/json",
                "X-Upload-Content-Length": str(content_length),
                "X-Upload-Content-Type": cleaned_mime,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                location = _get_header_ci(getattr(resp, "headers", None), "Location")
                if not location:
                    raise YouTubeUpstreamError(
                        "YouTube resumable upload initiation did not return a Location session header.",
                        retryable=False,
                    )
                safe_location = validate_resumable_session_url(location)
                return ResumableSession(
                    upload_url=safe_location,
                    total_size_bytes=content_length,
                    mime_type=cleaned_mime,
                )
        except urllib.error.HTTPError as exc:
            error_body = ""
            try:
                error_body = exc.read().decode("utf-8", errors="replace")
            except OSError:
                pass
            raise _classify_http_error(
                exc.code,
                error_body,
                "YouTube videos.insert initiation",
                secrets=secrets,
                expect_scope_code="missing_upload_scope",
                accepted_scopes=UPLOAD_ALLOWED_SCOPES,
            ) from exc
        except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
            safe_exc = redact_youtube_secrets(str(exc), secrets=secrets, max_length=400)
            raise YouTubeUpstreamError(
                f"YouTube resumable upload initiation failed due to a network error: {safe_exc}",
                retryable=True,
            ) from exc

    def probe_resumable_upload(
        self,
        *,
        session_url: str,
        total_size_bytes: int,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> ResumableProbeResult:
        """Query YouTube for the confirmed uploaded byte offset or completed video resource."""
        safe_url = validate_resumable_session_url(session_url)
        if isinstance(total_size_bytes, bool) or not isinstance(total_size_bytes, int) or total_size_bytes <= 0:
            raise YouTubeValidationError("total_size_bytes must be a positive integer.")

        resolved_token, base_secrets = self._resolve_token(
            refresh_token=refresh_token,
            access_token=access_token,
            token_info=token_info,
            require_upload=True,
            operation="resumable upload probe",
        )
        secrets = (*base_secrets, safe_url)
        timeout = max(1.0, float(timeout_seconds)) if timeout_seconds is not None else self._upload_timeout

        req = urllib.request.Request(
            safe_url,
            data=b"",
            headers={
                "Authorization": f"Bearer {resolved_token}",
                "Content-Length": "0",
                "Content-Range": f"bytes */{total_size_bytes}",
            },
            method="PUT",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status_code = int(getattr(resp, "status", 200))
                if status_code == 308:
                    offset = parse_range_header(
                        _get_header_ci(getattr(resp, "headers", None), "Range"),
                        total_size_bytes=total_size_bytes,
                    )
                    return ResumableProbeResult(status="incomplete", bytes_uploaded=offset)
                raw = resp.read().decode("utf-8")
                payload = json.loads(raw)
                video = _parse_video_upload_result(payload, context="YouTube resumable upload probe")
                return ResumableProbeResult(
                    status="completed",
                    bytes_uploaded=total_size_bytes,
                    video=video,
                )
        except urllib.error.HTTPError as exc:
            if exc.code == 308:
                offset = parse_range_header(
                    _get_header_ci(getattr(exc, "headers", None), "Range"),
                    total_size_bytes=total_size_bytes,
                )
                return ResumableProbeResult(status="incomplete", bytes_uploaded=offset)
            if exc.code in (404, 410):
                raise YouTubeSessionExpiredError(
                    "YouTube resumable upload session expired or is no longer available."
                ) from exc
            error_body = ""
            try:
                error_body = exc.read().decode("utf-8", errors="replace")
            except OSError:
                pass
            raise _classify_http_error(
                exc.code,
                error_body,
                "YouTube resumable upload probe",
                secrets=secrets,
                expect_scope_code="missing_upload_scope",
                accepted_scopes=UPLOAD_ALLOWED_SCOPES,
            ) from exc
        except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
            safe_exc = redact_youtube_secrets(str(exc), secrets=secrets, max_length=400)
            raise YouTubeUpstreamError(
                f"YouTube resumable upload probe failed due to a network error: {safe_exc}",
                retryable=True,
            ) from exc
        except json.JSONDecodeError as exc:
            raise YouTubeUpstreamError(
                "YouTube resumable upload probe returned invalid JSON.",
                retryable=False,
            ) from exc

    def upload_resumable_chunk(
        self,
        *,
        session_url: str,
        file_path: Path,
        offset: int,
        total_size_bytes: int,
        chunk_size_bytes: int,
        mime_type: str,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> ChunkUploadResult:
        """Read and upload one bounded chunk from disk without loading the full video into memory."""
        safe_url = validate_resumable_session_url(session_url)
        if isinstance(total_size_bytes, bool) or not isinstance(total_size_bytes, int) or total_size_bytes <= 0:
            raise YouTubeValidationError("total_size_bytes must be a positive integer.")
        if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0 or offset >= total_size_bytes:
            raise YouTubeValidationError("offset must be between 0 and total_size_bytes - 1.")
        if (
            isinstance(chunk_size_bytes, bool)
            or not isinstance(chunk_size_bytes, int)
            or chunk_size_bytes < YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES
            or chunk_size_bytes % YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES != 0
        ):
            raise YouTubeValidationError(
                f"chunk_size_bytes must be a multiple of {YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES} bytes (256 KiB)."
            )
        cleaned_mime = str(mime_type or "").split(";")[0].strip().lower()
        if cleaned_mime not in ALLOWED_VIDEO_MIME_TYPES:
            allowed = ", ".join(sorted(ALLOWED_VIDEO_MIME_TYPES))
            raise YouTubeValidationError(
                f"Unsupported video MIME type '{cleaned_mime}'. Allowed: {allowed}."
            )

        chunk = _read_bounded_chunk(
            file_path,
            offset=offset,
            chunk_size_bytes=chunk_size_bytes,
            total_size_bytes=total_size_bytes,
        )
        end_byte = offset + len(chunk) - 1
        is_final_chunk = end_byte == total_size_bytes - 1
        if not is_final_chunk and len(chunk) % YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES != 0:
            raise YouTubeValidationError(
                "Non-final upload chunk length must be a multiple of 256 KiB."
            )

        resolved_token, base_secrets = self._resolve_token(
            refresh_token=refresh_token,
            access_token=access_token,
            token_info=token_info,
            require_upload=True,
            operation="resumable upload chunk",
        )
        secrets = (*base_secrets, safe_url)
        timeout = max(1.0, float(timeout_seconds)) if timeout_seconds is not None else self._upload_timeout

        req = urllib.request.Request(
            safe_url,
            data=chunk,
            headers={
                "Authorization": f"Bearer {resolved_token}",
                "Content-Type": cleaned_mime,
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {offset}-{end_byte}/{total_size_bytes}",
            },
            method="PUT",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status_code = int(getattr(resp, "status", 200))
                if status_code == 308:
                    confirmed = parse_range_header(
                        _get_header_ci(getattr(resp, "headers", None), "Range"),
                        total_size_bytes=total_size_bytes,
                    )
                    return ChunkUploadResult(status="incomplete", bytes_uploaded=confirmed)
                raw = resp.read().decode("utf-8")
                payload = json.loads(raw)
                video = _parse_video_upload_result(payload, context="YouTube resumable upload completion")
                return ChunkUploadResult(
                    status="completed",
                    bytes_uploaded=total_size_bytes,
                    video=video,
                )
        except urllib.error.HTTPError as exc:
            if exc.code == 308:
                confirmed = parse_range_header(
                    _get_header_ci(getattr(exc, "headers", None), "Range"),
                    total_size_bytes=total_size_bytes,
                )
                return ChunkUploadResult(status="incomplete", bytes_uploaded=confirmed)
            if exc.code in (404, 410):
                raise YouTubeSessionExpiredError(
                    "YouTube resumable upload session expired or is no longer available."
                ) from exc
            error_body = ""
            try:
                error_body = exc.read().decode("utf-8", errors="replace")
            except OSError:
                pass
            raise _classify_http_error(
                exc.code,
                error_body,
                "YouTube resumable upload chunk",
                secrets=secrets,
                expect_scope_code="missing_upload_scope",
                accepted_scopes=UPLOAD_ALLOWED_SCOPES,
            ) from exc
        except (urllib.error.URLError, TimeoutError, socket.timeout, OSError) as exc:
            safe_exc = redact_youtube_secrets(str(exc), secrets=secrets, max_length=400)
            raise YouTubeUpstreamError(
                f"YouTube resumable upload chunk failed due to a network error: {safe_exc}",
                retryable=True,
            ) from exc
        except json.JSONDecodeError as exc:
            raise YouTubeUpstreamError(
                "YouTube resumable upload completion returned invalid JSON.",
                retryable=False,
            ) from exc

    def set_video_thumbnail(
        self,
        *,
        video_id: str,
        file_path: Path,
        mime_type: str | None = None,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> YouTubeThumbnailResult:
        """Upload a custom JPEG/PNG thumbnail (<= 2 MiB) for an owned YouTube video."""
        cleaned_video_id = validate_video_id(video_id)
        if not file_path.exists() or not file_path.is_file():
            raise YouTubeValidationError("Thumbnail file does not exist or is not a regular file.")
        file_size = file_path.stat().st_size
        if file_size <= 0:
            raise YouTubeValidationError("Thumbnail file is empty.")
        if file_size > MAX_THUMBNAIL_BYTES:
            raise YouTubeValidationError(
                f"Thumbnail file ({file_size} bytes) exceeds YouTube limit of {MAX_THUMBNAIL_BYTES} bytes (2 MiB)."
            )

        resolved_mime = (mime_type or mimetypes.guess_type(file_path.name)[0] or "").split(";")[0].strip().lower()
        if resolved_mime not in ALLOWED_THUMBNAIL_MIME_TYPES:
            allowed = ", ".join(sorted(ALLOWED_THUMBNAIL_MIME_TYPES))
            raise YouTubeValidationError(
                f"Unsupported thumbnail MIME type '{resolved_mime}'. Allowed: {allowed}."
            )

        resolved_token, secrets = self._resolve_token(
            refresh_token=refresh_token,
            access_token=access_token,
            token_info=token_info,
            require_upload=True,
            operation="thumbnails.set",
        )
        timeout = max(1.0, float(timeout_seconds)) if timeout_seconds is not None else self._upload_timeout
        image_bytes = file_path.read_bytes()
        url = f"{YOUTUBE_UPLOAD_THUMBNAILS_URL}?{urllib.parse.urlencode({'videoId': cleaned_video_id, 'uploadType': 'media'})}"
        payload = _http_json_request(
            url,
            method="POST",
            headers={
                "Authorization": f"Bearer {resolved_token}",
                "Content-Type": resolved_mime,
                "Content-Length": str(len(image_bytes)),
                "Accept": "application/json",
            },
            data=image_bytes,
            timeout=timeout,
            context=f"YouTube thumbnails.set ({cleaned_video_id})",
            secrets=secrets,
            expect_scope_code="missing_upload_scope",
            accepted_scopes=THUMBNAIL_ALLOWED_SCOPES,
        )
        default_url: str | None = None
        items = payload.get("items")
        if isinstance(items, list) and items and isinstance(items[0], dict):
            default_obj = items[0].get("default")
            if isinstance(default_obj, dict) and isinstance(default_obj.get("url"), str):
                default_url = default_obj["url"].strip() or None
        return YouTubeThumbnailResult(
            video_id=cleaned_video_id,
            uploaded=True,
            default_url=default_url,
        )

    def get_videos_status(
        self,
        *,
        video_ids: Sequence[str],
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> list[YouTubeVideoDetails]:
        """Batch-fetch metadata, processing status, and statistics via videos.list (max 50 IDs)."""
        deduped: list[str] = []
        seen: set[str] = set()
        for raw in video_ids:
            vid = validate_video_id(raw)
            if vid not in seen:
                deduped.append(vid)
                seen.add(vid)
        if not deduped:
            raise YouTubeValidationError("At least one YouTube video ID is required.")
        if len(deduped) > MAX_VIDEOS_LIST_BATCH_SIZE:
            raise YouTubeValidationError(
                f"videos.list supports at most {MAX_VIDEOS_LIST_BATCH_SIZE} video IDs per request."
            )

        resolved_token, secrets = self._resolve_token(
            refresh_token=refresh_token,
            access_token=access_token,
            token_info=token_info,
            require_video_read=True,
            operation="videos.list",
        )
        timeout = max(1.0, float(timeout_seconds)) if timeout_seconds is not None else self._timeout
        params = urllib.parse.urlencode(
            {
                "part": "snippet,status,processingDetails,statistics",
                "id": ",".join(deduped),
            }
        )
        payload = _http_json_request(
            f"{YOUTUBE_DATA_VIDEOS_URL}?{params}",
            headers={
                "Authorization": f"Bearer {resolved_token}",
                "Accept": "application/json",
            },
            timeout=timeout,
            context="YouTube Data API videos.list",
            secrets=secrets,
            expect_scope_code="missing_video_read_scope",
            accepted_scopes=VIDEO_READ_ALLOWED_SCOPES,
        )

        results: list[YouTubeVideoDetails] = []
        items = payload.get("items") or []
        if not isinstance(items, list):
            raise YouTubeUpstreamError("YouTube videos.list returned unexpected non-list items.")
        for item in items:
            if not isinstance(item, dict):
                continue
            vid = str(item.get("id") or "").strip()
            if not vid:
                continue
            snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
            status_obj = item.get("status") if isinstance(item.get("status"), dict) else {}
            proc = (
                item.get("processingDetails")
                if isinstance(item.get("processingDetails"), dict)
                else {}
            )
            progress = (
                proc.get("processingProgress")
                if isinstance(proc.get("processingProgress"), dict)
                else {}
            )
            stats = item.get("statistics") if isinstance(item.get("statistics"), dict) else {}

            results.append(
                YouTubeVideoDetails(
                    video_id=vid,
                    youtube_url=f"https://www.youtube.com/watch?v={vid}",
                    title=str(snippet.get("title")).strip() if isinstance(snippet.get("title"), str) else None,
                    description=(
                        str(snippet.get("description"))
                        if isinstance(snippet.get("description"), str)
                        else None
                    ),
                    privacy_status=(
                        str(status_obj.get("privacyStatus")).strip()
                        if isinstance(status_obj.get("privacyStatus"), str)
                        else None
                    ),
                    publish_at=(
                        str(status_obj.get("publishAt")).strip()
                        if isinstance(status_obj.get("publishAt"), str)
                        else None
                    ),
                    published_at=(
                        str(snippet.get("publishedAt")).strip()
                        if isinstance(snippet.get("publishedAt"), str)
                        else None
                    ),
                    upload_status=(
                        str(status_obj.get("uploadStatus")).strip()
                        if isinstance(status_obj.get("uploadStatus"), str)
                        else None
                    ),
                    rejection_reason=(
                        str(status_obj.get("rejectionReason")).strip()
                        if isinstance(status_obj.get("rejectionReason"), str)
                        else None
                    ),
                    processing_status=(
                        str(proc.get("processingStatus")).strip()
                        if isinstance(proc.get("processingStatus"), str)
                        else None
                    ),
                    processing_failure_reason=(
                        str(proc.get("processingFailureReason")).strip()
                        if isinstance(proc.get("processingFailureReason"), str)
                        else None
                    ),
                    processing_parts_processed=_to_int_or_none(progress.get("partsProcessed")),
                    processing_parts_total=_to_int_or_none(progress.get("partsTotal")),
                    view_count=_to_int_or_none(stats.get("viewCount")),
                    like_count=_to_int_or_none(stats.get("likeCount")),
                    comment_count=_to_int_or_none(stats.get("commentCount")),
                )
            )
        return results

    def fetch_video_analytics_batch(
        self,
        *,
        channel_key: str,
        channel_id: str = "",
        video_ids: Sequence[str],
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        period_start: str,
        period_end: str,
        include_daily: bool = True,
        batch_size: int = MAX_VIDEO_ANALYTICS_BATCH_SIZE,
        timeout_seconds: float | None = None,
    ) -> YouTubeVideoAnalyticsBatchResult:
        """Fetch per-video Analytics API v2 metrics (and optional daily trend) in bounded batches."""
        deduped: list[str] = []
        seen: set[str] = set()
        for raw in video_ids:
            vid = validate_video_id(raw)
            if vid not in seen:
                deduped.append(vid)
                seen.add(vid)
        if not deduped:
            raise YouTubeValidationError("At least one YouTube video ID is required.")
        if batch_size < 1 or batch_size > MAX_VIDEO_ANALYTICS_BATCH_SIZE:
            raise YouTubeValidationError(
                f"Video analytics batch size must be between 1 and {MAX_VIDEO_ANALYTICS_BATCH_SIZE}."
            )

        resolved_token, secrets = self._resolve_token(
            refresh_token=refresh_token,
            access_token=access_token,
            token_info=token_info,
            require_analytics_read=True,
            operation="YouTube Analytics video report",
        )
        timeout = max(1.0, float(timeout_seconds)) if timeout_seconds is not None else self._timeout
        auth_headers = {
            "Authorization": f"Bearer {resolved_token}",
            "Accept": "application/json",
        }
        resolved_channel_id = channel_id.strip() or None
        ids_param = f"channel=={resolved_channel_id}" if resolved_channel_id else "channel==MINE"

        videos_out: dict[str, YouTubeVideoAnalyticsResult] = {}
        daily_error_code: str | None = None
        daily_error_message: str | None = None
        daily_series_included = False

        for chunk in _chunk_video_ids(deduped, batch_size):
            filter_expr = f"video=={','.join(chunk)}"
            summary_params = urllib.parse.urlencode(
                {
                    "ids": ids_param,
                    "startDate": period_start,
                    "endDate": period_end,
                    "metrics": ",".join(VIDEO_ANALYTICS_METRICS),
                    "dimensions": "video",
                    "filters": filter_expr,
                }
            )
            summary_payload = _http_json_request(
                f"{YOUTUBE_ANALYTICS_REPORTS_URL}?{summary_params}",
                headers=auth_headers,
                timeout=timeout,
                context=f"YouTube Analytics API video report ({channel_key})",
                secrets=secrets,
                expect_scope_code="missing_analytics_scope",
                accepted_scopes=ANALYTICS_READ_ALLOWED_SCOPES,
            )
            summary_map = _parse_video_analytics_summary_rows(
                summary_payload,
                requested_video_ids=chunk,
            )

            daily_map: dict[str, list[YouTubeVideoDailyMetric]] = {}
            if include_daily:
                daily_params = urllib.parse.urlencode(
                    {
                        "ids": ids_param,
                        "startDate": period_start,
                        "endDate": period_end,
                        "metrics": ",".join(VIDEO_ANALYTICS_METRICS),
                        "dimensions": "day,video",
                        "filters": filter_expr,
                        "sort": "day",
                    }
                )
                try:
                    daily_payload = _http_json_request(
                        f"{YOUTUBE_ANALYTICS_REPORTS_URL}?{daily_params}",
                        headers=auth_headers,
                        timeout=timeout,
                        context=f"YouTube Analytics API daily video report ({channel_key})",
                        secrets=secrets,
                        expect_scope_code="missing_analytics_scope",
                        accepted_scopes=ANALYTICS_READ_ALLOWED_SCOPES,
                    )
                    daily_map = _parse_video_analytics_daily_rows(
                        daily_payload,
                        requested_video_ids=chunk,
                    )
                    daily_series_included = True
                except (
                    YouTubeAuthError,
                    YouTubeMissingScopeError,
                    YouTubeQuotaError,
                    YouTubePermissionError,
                ):
                    raise
                except YouTubeApiError as exc:
                    daily_error_code = exc.code
                    daily_error_message = redact_youtube_secrets(
                        exc.message,
                        secrets=secrets,
                        max_length=600,
                    )

            for vid in chunk:
                has_rows, metrics = summary_map.get(vid, (False, _build_empty_video_metrics()))
                daily_points = daily_map.get(vid, [])
                videos_out[vid] = YouTubeVideoAnalyticsResult(
                    video_id=vid,
                    period_start=period_start,
                    period_end=period_end,
                    has_analytics_rows=has_rows,
                    metrics=metrics,
                    daily_series=daily_points,
                )

        return YouTubeVideoAnalyticsBatchResult(
            youtube_channel_id=resolved_channel_id,
            period_start=period_start,
            period_end=period_end,
            requested_video_ids=deduped,
            videos=videos_out,
            daily_series_included=daily_series_included,
            daily_error_code=daily_error_code,
            daily_error_message=daily_error_message,
        )

