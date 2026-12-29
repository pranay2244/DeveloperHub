from __future__ import annotations

import email.message
import io
import json
import urllib.error
import urllib.parse
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.core.config import Settings
from app.modules.shared.analytics.services.youtube_client import (
    MAX_THUMBNAIL_BYTES,
    MAX_VIDEOS_LIST_BATCH_SIZE,
    RECOMMENDED_PUBLISHING_SCOPES,
    YOUTUBE_ANALYTICS_REPORTS_URL,
    YOUTUBE_ANALYTICS_READONLY_SCOPE,
    YOUTUBE_DATA_CHANNELS_URL,
    YOUTUBE_DATA_VIDEOS_URL,
    YOUTUBE_READONLY_SCOPE,
    YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES,
    YOUTUBE_UPLOAD_SCOPE,
    YOUTUBE_UPLOAD_THUMBNAILS_URL,
    YOUTUBE_UPLOAD_VIDEOS_URL,
    GoogleYouTubeApiClient,
    OAuthTokenInfo,
    ResumableSession,
    YouTubeAuthError,
    YouTubeConfigError,
    YouTubeMissingScopeError,
    YouTubePermissionError,
    YouTubeQuotaError,
    YouTubeSessionExpiredError,
    YouTubeUpstreamError,
    YouTubeValidationError,
    parse_range_header,
    redact_youtube_secrets,
    validate_resumable_session_url,
    validate_youtube_video_metadata,
)

SAMPLE_SESSION_URL = (
    "https://www.googleapis.com/upload/youtube/v3/videos"
    "?uploadType=resumable&upload_id=SECRET_UPLOAD_ID_ABC123"
)
SAMPLE_VIDEO_ID = "dQw4w9WgXcQ"
SAMPLE_ACCESS_TOKEN = "ya29.a0AfH6SMC_SECRET_ACCESS_TOKEN"
SAMPLE_REFRESH_TOKEN = "1//0gSECRET_REFRESH_TOKEN_XYZ"
SAMPLE_CLIENT_SECRET = "GOCSPX-SECRET_CLIENT_SECRET_123"


class _FakeHttpResponse:
    def __init__(
        self,
        *,
        status: int = 200,
        body: bytes = b"{}",
        headers: dict[str, str] | None = None,
    ) -> None:
        self.status = status
        self._body = body
        self.headers = headers or {}

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> _FakeHttpResponse:
        return self

    def __exit__(self, *_args: object) -> bool:
        return False


def _make_http_error(
    url: str,
    code: int,
    *,
    body: dict[str, Any] | str = "",
    headers: dict[str, str] | None = None,
) -> urllib.error.HTTPError:
    raw = json.dumps(body).encode("utf-8") if isinstance(body, dict) else body.encode("utf-8")
    msg = email.message.Message()
    for key, val in (headers or {}).items():
        msg[key] = val
    return urllib.error.HTTPError(url, code, f"HTTP {code}", msg, io.BytesIO(raw))


def _make_client() -> GoogleYouTubeApiClient:
    return GoogleYouTubeApiClient(
        client_id="test-client-id.apps.googleusercontent.com",
        client_secret=SAMPLE_CLIENT_SECRET,
        timeout_seconds=10.0,
        upload_timeout_seconds=30.0,
    )


def _base_settings(**overrides: Any) -> Settings:
    channels = json.dumps(
        [
            {
                "channel_key": "gamecut-main",
                "service_scope": "gamecut",
                "channel_id": "UC_GAMECUT",
                "label": "GameCut Main",
                "refresh_token": SAMPLE_REFRESH_TOKEN,
            },
            {
                "channel_key": "codeacademy-main",
                "service_scope": "codeacademy",
                "channel_id": "UC_CA",
                "label": "CodeAcademy Main",
                "refresh_token": "",
            },
        ]
    )
    defaults: dict[str, Any] = {
        "youtube_oauth_client_id": "test-client-id",
        "youtube_oauth_client_secret": SAMPLE_CLIENT_SECRET,
        "youtube_channels_json": channels,
    }
    defaults.update(overrides)
    return Settings(**defaults)


# ---------------------------------------------------------------------------
# Configuration & Allowlist
# ---------------------------------------------------------------------------


def test_publishing_config_defaults_and_disabled_by_default() -> None:
    cfg = _base_settings()
    assert cfg.youtube_publishing_enabled is False
    assert cfg.youtube_upload_chunk_bytes == 8 * 1024 * 1024
    assert cfg.youtube_upload_timeout_seconds == 120.0
    assert cfg.allowed_youtube_channel_keys == frozenset()
    err = cfg.youtube_publishing_configuration_error("gamecut-main")
    assert err is not None
    assert "YOUTUBE_PUBLISHING_ENABLED=false" in err


def test_publishing_chunk_size_must_be_multiple_of_256_kib() -> None:
    with pytest.raises(ValidationError, match="256 KiB"):
        _base_settings(youtube_upload_chunk_bytes=YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES + 1)

    with pytest.raises(ValidationError):
        _base_settings(youtube_upload_chunk_bytes=1024)

    valid = _base_settings(youtube_upload_chunk_bytes=YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES * 2)
    assert valid.youtube_upload_chunk_bytes == 512 * 1024


def test_publishing_allowlist_and_secret_free_errors() -> None:
    cfg = _base_settings(
        youtube_publishing_enabled=True,
        youtube_allowed_channel_keys="gamecut-main",
    )
    assert cfg.is_youtube_channel_allowed_for_publishing("gamecut-main") is True
    assert cfg.is_youtube_channel_allowed_for_publishing("codeacademy-main") is False
    assert cfg.youtube_publishing_configuration_error("gamecut-main") is None

    disallowed_err = cfg.youtube_publishing_configuration_error("codeacademy-main")
    assert disallowed_err is not None
    assert "YOUTUBE_ALLOWED_CHANNEL_KEYS" in disallowed_err
    assert SAMPLE_REFRESH_TOKEN not in disallowed_err
    assert SAMPLE_CLIENT_SECRET not in disallowed_err

    # Even when allowlisted, missing refresh token fails cleanly.
    cfg_no_token = _base_settings(
        youtube_publishing_enabled=True,
        youtube_allowed_channel_keys='["codeacademy-main"]',
    )
    token_err = cfg_no_token.youtube_publishing_configuration_error("codeacademy-main")
    assert token_err is not None
    assert "refresh token" in token_err.lower()

    missing_creds = _base_settings(
        youtube_publishing_enabled=True,
        youtube_oauth_client_secret="",
    )
    creds_err = missing_creds.youtube_publishing_configuration_error("gamecut-main")
    assert creds_err is not None
    assert "YOUTUBE_OAUTH_CLIENT_SECRET" in creds_err

    unknown_err = cfg.youtube_publishing_configuration_error("unknown-channel")
    assert unknown_err is not None
    assert "not configured" in unknown_err.lower()


# ---------------------------------------------------------------------------
# Secret Redaction & Repr Masking
# ---------------------------------------------------------------------------


def test_redact_youtube_secrets_scrubs_tokens_urls_and_query_params() -> None:
    raw = (
        f"Authorization: Bearer {SAMPLE_ACCESS_TOKEN}; "
        f"refresh_token={SAMPLE_REFRESH_TOKEN}; "
        f"client_secret={SAMPLE_CLIENT_SECRET}; "
        f"session={SAMPLE_SESSION_URL}; "
        "other=https://example.com/cb?code=OAUTH_CODE_1&access_token=TOK_2&key=APIKEY_3"
    )
    cleaned = redact_youtube_secrets(raw)
    assert SAMPLE_ACCESS_TOKEN not in cleaned
    assert SAMPLE_REFRESH_TOKEN not in cleaned
    assert SAMPLE_CLIENT_SECRET not in cleaned
    assert "SECRET_UPLOAD_ID_ABC123" not in cleaned
    assert "OAUTH_CODE_1" not in cleaned
    assert "TOK_2" not in cleaned
    assert "APIKEY_3" not in cleaned
    assert "[REDACTED_UPLOAD_URL]" in cleaned
    assert "[REDACTED]" in cleaned

    custom_cleaned = redact_youtube_secrets(
        "failed with my-custom-secret-value",
        secrets=("my-custom-secret-value",),
    )
    assert "my-custom-secret-value" not in custom_cleaned
    assert "[REDACTED]" in custom_cleaned


def test_token_and_session_repr_hide_sensitive_values() -> None:
    info = OAuthTokenInfo(
        access_token=SAMPLE_ACCESS_TOKEN,
        expires_in=3600,
        granted_scopes=frozenset({YOUTUBE_UPLOAD_SCOPE}),
        scopes_reported=True,
    )
    assert SAMPLE_ACCESS_TOKEN not in repr(info)

    session = ResumableSession(
        upload_url=SAMPLE_SESSION_URL,
        total_size_bytes=1024,
        mime_type="video/mp4",
    )
    assert SAMPLE_SESSION_URL not in repr(session)
    assert "SECRET_UPLOAD_ID_ABC123" not in repr(session)


# ---------------------------------------------------------------------------
# Metadata & Session URL Validation
# ---------------------------------------------------------------------------


def test_validate_youtube_video_metadata_accepts_valid_and_rejects_invalid() -> None:
    meta = validate_youtube_video_metadata(
        title="  Boss Fight Highlights  ",
        description="Full run commentary.",
        tags=["gaming", "Gaming", "boss fight", ""],
        category_id="20",
        privacy_status="private",
        self_declared_made_for_kids=False,
        publish_at="2026-12-31T18:00:00Z",
        default_language="en",
    )
    body = meta.to_request_body()
    assert body["snippet"]["title"] == "Boss Fight Highlights"
    assert body["snippet"]["tags"] == ["gaming", "boss fight"]
    assert body["status"]["privacyStatus"] == "private"
    assert body["status"]["selfDeclaredMadeForKids"] is False
    assert body["status"]["publishAt"] == "2026-12-31T18:00:00Z"

    with pytest.raises(YouTubeValidationError, match="required"):
        validate_youtube_video_metadata(title="   ")

    with pytest.raises(YouTubeValidationError, match="100"):
        validate_youtube_video_metadata(title="x" * 101)

    with pytest.raises(YouTubeValidationError, match="<"):
        validate_youtube_video_metadata(title="bad <tag>")

    with pytest.raises(YouTubeValidationError, match="5000"):
        validate_youtube_video_metadata(title="ok", description="é" * 2600)

    # Combined tags with quotes around multi-word tags exceed 500 chars.
    with pytest.raises(YouTubeValidationError, match="500"):
        validate_youtube_video_metadata(
            title="ok",
            tags=[f"two word{i}" for i in range(50)],
        )

    with pytest.raises(YouTubeValidationError, match="category_id"):
        validate_youtube_video_metadata(title="ok", category_id="gaming")

    with pytest.raises(YouTubeValidationError, match="privacy_status"):
        validate_youtube_video_metadata(title="ok", privacy_status="draft")

    with pytest.raises(YouTubeValidationError, match="privacy_status='private'"):
        validate_youtube_video_metadata(
            title="ok",
            privacy_status="public",
            publish_at="2026-12-31T18:00:00Z",
        )

    with pytest.raises(YouTubeValidationError, match="timezone"):
        validate_youtube_video_metadata(
            title="ok",
            privacy_status="private",
            publish_at="2026-12-31T18:00:00",
        )


def test_validate_resumable_session_url_security() -> None:
    assert validate_resumable_session_url(SAMPLE_SESSION_URL) == SAMPLE_SESSION_URL

    for bad_url in (
        "",
        "http://www.googleapis.com/upload/youtube/v3/videos?upload_id=1",
        "https://evil.example.com/upload/youtube/v3/videos?upload_id=1",
        "https://www.googleapis.com/youtube/v3/videos?id=1",
    ):
        with pytest.raises(YouTubeValidationError):
            validate_resumable_session_url(bad_url)


# ---------------------------------------------------------------------------
# OAuth Scope & Capability Checks
# ---------------------------------------------------------------------------


def test_refresh_access_token_and_inspect_capabilities(monkeypatch: pytest.MonkeyPatch) -> None:
    captured_data: list[str] = []

    def _fake_urlopen(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        captured_data.append((req.data or b"").decode("utf-8"))
        return _FakeHttpResponse(
            body=json.dumps(
                {
                    "access_token": SAMPLE_ACCESS_TOKEN,
                    "expires_in": 3599,
                    "scope": f"{YOUTUBE_UPLOAD_SCOPE} {YOUTUBE_READONLY_SCOPE} {YOUTUBE_ANALYTICS_READONLY_SCOPE}",
                }
            ).encode("utf-8")
        )

    monkeypatch.setattr("urllib.request.urlopen", _fake_urlopen)
    client = _make_client()

    token = client.refresh_access_token(SAMPLE_REFRESH_TOKEN)
    assert token.access_token == SAMPLE_ACCESS_TOKEN
    assert token.expires_in == 3599
    assert token.scopes_reported is True
    assert "grant_type=refresh_token" in captured_data[0]

    caps = client.inspect_token_capabilities(SAMPLE_REFRESH_TOKEN)
    assert caps["can_upload"] is True
    assert caps["can_set_thumbnail"] is True
    assert caps["can_read_videos"] is True
    assert caps["can_read_analytics"] is True
    assert caps["recommended_scopes"] == list(RECOMMENDED_PUBLISHING_SCOPES)
    assert SAMPLE_ACCESS_TOKEN not in json.dumps(caps)


def test_refresh_access_token_without_reported_scope(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fake_urlopen(_req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        return _FakeHttpResponse(
            body=json.dumps({"access_token": SAMPLE_ACCESS_TOKEN, "expires_in": 3600}).encode("utf-8")
        )

    monkeypatch.setattr("urllib.request.urlopen", _fake_urlopen)
    caps = _make_client().inspect_token_capabilities(SAMPLE_REFRESH_TOKEN)
    assert caps["scopes_reported"] is False
    assert caps["can_upload"] is None
    assert caps["can_read_videos"] is None


def test_scope_enforcement_distinguishes_missing_scope_from_auth_and_permission(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    client = _make_client()
    meta = validate_youtube_video_metadata(title="Test Video")

    # Read-only token attempting upload -> missing_upload_scope (no HTTP call)
    readonly_info = OAuthTokenInfo(
        access_token=SAMPLE_ACCESS_TOKEN,
        granted_scopes=frozenset({YOUTUBE_READONLY_SCOPE, YOUTUBE_ANALYTICS_READONLY_SCOPE}),
        scopes_reported=True,
    )
    with pytest.raises(YouTubeMissingScopeError) as exc_upload:
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="video/mp4",
            token_info=readonly_info,
        )
    assert exc_upload.value.code == "missing_upload_scope"
    assert SAMPLE_ACCESS_TOKEN not in str(exc_upload.value)

    thumb = tmp_path / "thumb.jpg"
    thumb.write_bytes(b"\xff\xd8\xff\xe0" + b"0" * 16)
    with pytest.raises(YouTubeMissingScopeError) as exc_thumb:
        client.set_video_thumbnail(
            video_id=SAMPLE_VIDEO_ID,
            file_path=thumb,
            token_info=readonly_info,
        )
    assert exc_thumb.value.code == "missing_upload_scope"

    # Upload-only token attempting videos.list -> missing_video_read_scope
    upload_only_info = OAuthTokenInfo(
        access_token=SAMPLE_ACCESS_TOKEN,
        granted_scopes=frozenset({YOUTUBE_UPLOAD_SCOPE}),
        scopes_reported=True,
    )
    with pytest.raises(YouTubeMissingScopeError) as exc_read:
        client.get_videos_status(video_ids=[SAMPLE_VIDEO_ID], token_info=upload_only_info)
    assert exc_read.value.code == "missing_video_read_scope"

    # Expired/revoked refresh token -> auth_expired
    def _fake_invalid_grant(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        raise _make_http_error(
            req.full_url,
            400,
            body={"error": "invalid_grant", "error_description": f"Bad token {SAMPLE_REFRESH_TOKEN}"},
        )

    monkeypatch.setattr("urllib.request.urlopen", _fake_invalid_grant)
    with pytest.raises(YouTubeAuthError) as exc_auth:
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="video/mp4",
            refresh_token=SAMPLE_REFRESH_TOKEN,
        )
    assert exc_auth.value.code == "auth_expired"
    assert SAMPLE_REFRESH_TOKEN not in str(exc_auth.value)

    # Generic 403 forbidden -> permission_denied (not missing_upload_scope)
    def _fake_forbidden(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        raise _make_http_error(
            req.full_url,
            403,
            body={
                "error": {
                    "message": f"Channel suspended for {SAMPLE_ACCESS_TOKEN}",
                    "errors": [{"reason": "forbidden"}],
                }
            },
        )

    monkeypatch.setattr("urllib.request.urlopen", _fake_forbidden)
    with pytest.raises(YouTubePermissionError) as exc_perm:
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert not isinstance(exc_perm.value, YouTubeMissingScopeError)
    assert exc_perm.value.code == "permission_denied"
    assert SAMPLE_ACCESS_TOKEN not in str(exc_perm.value)

    # Missing client credentials -> YouTubeConfigError
    empty_client = GoogleYouTubeApiClient(client_id="", client_secret="")
    with pytest.raises(YouTubeConfigError):
        empty_client.refresh_access_token(SAMPLE_REFRESH_TOKEN)


# ---------------------------------------------------------------------------
# Resumable Upload Initiate / Probe / Chunk
# ---------------------------------------------------------------------------


def test_initiate_resumable_upload_headers_body_and_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    requests: list[Any] = []

    def _fake_ok(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        requests.append(req)
        return _FakeHttpResponse(status=200, body=b"", headers={"Location": SAMPLE_SESSION_URL})

    monkeypatch.setattr("urllib.request.urlopen", _fake_ok)
    client = _make_client()
    meta = validate_youtube_video_metadata(title="Devlog #4", description="Update", tags=["dev"])
    session = client.initiate_resumable_upload(
        metadata=meta,
        content_length=524288,
        mime_type="video/mp4",
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert session.upload_url == SAMPLE_SESSION_URL
    assert session.total_size_bytes == 524288
    assert session.mime_type == "video/mp4"

    req = requests[0]
    assert req.full_url.startswith(YOUTUBE_UPLOAD_VIDEOS_URL)
    assert req.get_method() == "POST"
    assert req.get_header("Authorization") == f"Bearer {SAMPLE_ACCESS_TOKEN}"
    assert req.get_header("X-upload-content-length") == "524288"
    assert req.get_header("X-upload-content-type") == "video/mp4"
    sent_body = json.loads(req.data.decode("utf-8"))
    assert sent_body["snippet"]["title"] == "Devlog #4"
    assert sent_body["status"]["privacyStatus"] == "private"
    assert sent_body["status"]["selfDeclaredMadeForKids"] is False

    with pytest.raises(YouTubeValidationError):
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=0,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    with pytest.raises(YouTubeValidationError):
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="application/pdf",
            access_token=SAMPLE_ACCESS_TOKEN,
        )

    # Missing Location header fails closed
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda _req, timeout=0: _FakeHttpResponse(status=200, body=b"", headers={}),
    )
    with pytest.raises(YouTubeUpstreamError) as missing_loc:
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert missing_loc.value.retryable is False

    # 403 insufficientPermissions -> YouTubeMissingScopeError
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(
                req.full_url,
                403,
                body={
                    "error": {
                        "message": "Insufficient Permission",
                        "errors": [{"reason": "insufficientPermissions"}],
                    }
                },
            )
        ),
    )
    with pytest.raises(YouTubeMissingScopeError) as scope_err:
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert scope_err.value.code == "missing_upload_scope"

    # 500 server error -> retryable YouTubeUpstreamError
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(req.full_url, 500, body="Backend error")
        ),
    )
    with pytest.raises(YouTubeUpstreamError) as server_err:
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert server_err.value.retryable is True

    # quotaExceeded -> non-retryable YouTubeQuotaError
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(
                req.full_url,
                403,
                body={"error": {"message": "Quota exceeded", "errors": [{"reason": "quotaExceeded"}]}},
            )
        ),
    )
    with pytest.raises(YouTubeQuotaError) as quota_err:
        client.initiate_resumable_upload(
            metadata=meta,
            content_length=1024,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert quota_err.value.retryable is False


def test_probe_resumable_upload_incomplete_completed_and_expired(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = _make_client()
    total = 512 * 1024

    # HTTP 308 with Range header -> offset N + 1
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(req.full_url, 308, headers={"Range": "bytes=0-262143"})
        ),
    )
    res_partial = client.probe_resumable_upload(
        session_url=SAMPLE_SESSION_URL,
        total_size_bytes=total,
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert res_partial.status == "incomplete"
    assert res_partial.bytes_uploaded == 262144
    assert res_partial.video is None

    # HTTP 308 without Range header -> offset 0
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(_make_http_error(req.full_url, 308)),
    )
    res_zero = client.probe_resumable_upload(
        session_url=SAMPLE_SESSION_URL,
        total_size_bytes=total,
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert res_zero.status == "incomplete"
    assert res_zero.bytes_uploaded == 0

    # HTTP 200 completed -> confirmed video ID
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda _req, timeout=0: _FakeHttpResponse(
            status=200,
            body=json.dumps(
                {
                    "id": SAMPLE_VIDEO_ID,
                    "snippet": {"title": "Devlog #4"},
                    "status": {"privacyStatus": "private", "uploadStatus": "uploaded"},
                }
            ).encode("utf-8"),
        ),
    )
    res_done = client.probe_resumable_upload(
        session_url=SAMPLE_SESSION_URL,
        total_size_bytes=total,
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert res_done.status == "completed"
    assert res_done.bytes_uploaded == total
    assert res_done.video is not None
    assert res_done.video.video_id == SAMPLE_VIDEO_ID

    # HTTP 404 / 410 -> YouTubeSessionExpiredError
    for code in (404, 410):
        monkeypatch.setattr(
            "urllib.request.urlopen",
            lambda req, timeout=0, status_code=code: (_ for _ in ()).throw(
                _make_http_error(req.full_url, status_code, body="Gone")
            ),
        )
        with pytest.raises(YouTubeSessionExpiredError):
            client.probe_resumable_upload(
                session_url=SAMPLE_SESSION_URL,
                total_size_bytes=total,
                access_token=SAMPLE_ACCESS_TOKEN,
            )


def test_parse_range_header_validation() -> None:
    assert parse_range_header(None, total_size_bytes=1024) == 0
    assert parse_range_header("bytes=0-255", total_size_bytes=1024) == 256
    with pytest.raises(YouTubeUpstreamError):
        parse_range_header("bytes=10-255", total_size_bytes=1024)
    with pytest.raises(YouTubeUpstreamError):
        parse_range_header("bytes=0-1024", total_size_bytes=1024)


def test_upload_resumable_chunk_bounded_streaming_and_errors(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    chunk_size = YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES
    total_size = chunk_size + 1234
    video_file = tmp_path / "render.mp4"
    payload_bytes = b"A" * chunk_size + b"B" * 1234
    video_file.write_bytes(payload_bytes)

    sent_headers: list[dict[str, str]] = []
    sent_lengths: list[int] = []
    sent_bodies: list[bytes] = []

    def _fake_upload(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        data = req.data or b""
        sent_lengths.append(len(data))
        sent_bodies.append(data)
        sent_headers.append(
            {
                "content_range": req.get_header("Content-range") or "",
                "content_length": req.get_header("Content-length") or "",
            }
        )
        if len(sent_lengths) == 1:
            raise _make_http_error(
                req.full_url,
                308,
                headers={"Range": f"bytes=0-{chunk_size - 1}"},
            )
        return _FakeHttpResponse(
            status=201,
            body=json.dumps(
                {
                    "id": SAMPLE_VIDEO_ID,
                    "snippet": {"title": "Final Render"},
                    "status": {"privacyStatus": "private", "uploadStatus": "uploaded"},
                    "processingDetails": {"processingStatus": "processing"},
                }
            ).encode("utf-8"),
        )

    monkeypatch.setattr("urllib.request.urlopen", _fake_upload)
    client = _make_client()

    first = client.upload_resumable_chunk(
        session_url=SAMPLE_SESSION_URL,
        file_path=video_file,
        offset=0,
        total_size_bytes=total_size,
        chunk_size_bytes=chunk_size,
        mime_type="video/mp4",
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert first.status == "incomplete"
    assert first.bytes_uploaded == chunk_size
    assert sent_lengths[0] == chunk_size
    assert sent_headers[0]["content_range"] == f"bytes 0-{chunk_size - 1}/{total_size}"

    second = client.upload_resumable_chunk(
        session_url=SAMPLE_SESSION_URL,
        file_path=video_file,
        offset=first.bytes_uploaded,
        total_size_bytes=total_size,
        chunk_size_bytes=chunk_size,
        mime_type="video/mp4",
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert second.status == "completed"
    assert second.bytes_uploaded == total_size
    assert second.video is not None
    assert second.video.video_id == SAMPLE_VIDEO_ID
    assert sent_lengths[1] == 1234
    assert sent_bodies[0] + sent_bodies[1] == payload_bytes
    assert sent_headers[1]["content_range"] == f"bytes {chunk_size}-{total_size - 1}/{total_size}"

    # Completion response without video ID must fail closed
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda _req, timeout=0: _FakeHttpResponse(status=200, body=b"{}"),
    )
    with pytest.raises(YouTubeUpstreamError) as no_id_err:
        client.upload_resumable_chunk(
            session_url=SAMPLE_SESSION_URL,
            file_path=video_file,
            offset=chunk_size,
            total_size_bytes=total_size,
            chunk_size_bytes=chunk_size,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert no_id_err.value.retryable is False

    # 410 expired session
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(_make_http_error(req.full_url, 410, body="Expired")),
    )
    with pytest.raises(YouTubeSessionExpiredError):
        client.upload_resumable_chunk(
            session_url=SAMPLE_SESSION_URL,
            file_path=video_file,
            offset=0,
            total_size_bytes=total_size,
            chunk_size_bytes=chunk_size,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )

    # 429 rateLimitExceeded -> retryable YouTubeQuotaError
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(
                req.full_url,
                429,
                body={"error": {"message": "Slow down", "errors": [{"reason": "rateLimitExceeded"}]}},
            )
        ),
    )
    with pytest.raises(YouTubeQuotaError) as rate_err:
        client.upload_resumable_chunk(
            session_url=SAMPLE_SESSION_URL,
            file_path=video_file,
            offset=0,
            total_size_bytes=total_size,
            chunk_size_bytes=chunk_size,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert rate_err.value.retryable is True

    # uploadLimitExceeded -> non-retryable YouTubeQuotaError
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(
                req.full_url,
                400,
                body={"error": {"message": "Limit hit", "errors": [{"reason": "uploadLimitExceeded"}]}},
            )
        ),
    )
    with pytest.raises(YouTubeQuotaError) as limit_err:
        client.upload_resumable_chunk(
            session_url=SAMPLE_SESSION_URL,
            file_path=video_file,
            offset=0,
            total_size_bytes=total_size,
            chunk_size_bytes=chunk_size,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    assert limit_err.value.retryable is False

    # Invalid chunk alignment & changed file size rejected before network call
    with pytest.raises(YouTubeValidationError, match="256 KiB"):
        client.upload_resumable_chunk(
            session_url=SAMPLE_SESSION_URL,
            file_path=video_file,
            offset=0,
            total_size_bytes=total_size,
            chunk_size_bytes=1000,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )
    with pytest.raises(YouTubeValidationError, match="size changed"):
        client.upload_resumable_chunk(
            session_url=SAMPLE_SESSION_URL,
            file_path=video_file,
            offset=0,
            total_size_bytes=total_size + 100,
            chunk_size_bytes=chunk_size,
            mime_type="video/mp4",
            access_token=SAMPLE_ACCESS_TOKEN,
        )


# ---------------------------------------------------------------------------
# Thumbnails & videos.list
# ---------------------------------------------------------------------------


def test_set_video_thumbnail_success_validation_and_errors(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    client = _make_client()
    thumb = tmp_path / "cover.png"
    thumb.write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 64)

    def _fake_ok(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        assert req.full_url.startswith(YOUTUBE_UPLOAD_THUMBNAILS_URL)
        assert f"videoId={SAMPLE_VIDEO_ID}" in req.full_url
        assert req.get_header("Content-type") == "image/png"
        return _FakeHttpResponse(
            status=200,
            body=json.dumps({"items": [{"default": {"url": "https://i.ytimg.com/vi/x/default.jpg"}}]}).encode(
                "utf-8"
            ),
        )

    monkeypatch.setattr("urllib.request.urlopen", _fake_ok)
    res = client.set_video_thumbnail(
        video_id=SAMPLE_VIDEO_ID,
        file_path=thumb,
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert res.uploaded is True
    assert res.video_id == SAMPLE_VIDEO_ID
    assert res.default_url == "https://i.ytimg.com/vi/x/default.jpg"

    # Oversized (> 2 MiB), unsupported MIME, missing file, bad video ID
    big = tmp_path / "big.jpg"
    big.write_bytes(b"0" * (MAX_THUMBNAIL_BYTES + 1))
    with pytest.raises(YouTubeValidationError, match="2 MiB"):
        client.set_video_thumbnail(video_id=SAMPLE_VIDEO_ID, file_path=big, access_token=SAMPLE_ACCESS_TOKEN)

    webp = tmp_path / "cover.webp"
    webp.write_bytes(b"RIFF" + b"0" * 20)
    with pytest.raises(YouTubeValidationError, match="MIME"):
        client.set_video_thumbnail(video_id=SAMPLE_VIDEO_ID, file_path=webp, access_token=SAMPLE_ACCESS_TOKEN)

    with pytest.raises(YouTubeValidationError, match="exist"):
        client.set_video_thumbnail(
            video_id=SAMPLE_VIDEO_ID,
            file_path=tmp_path / "missing.jpg",
            access_token=SAMPLE_ACCESS_TOKEN,
        )

    with pytest.raises(YouTubeValidationError, match="video ID"):
        client.set_video_thumbnail(video_id="bad", file_path=thumb, access_token=SAMPLE_ACCESS_TOKEN)

    # 403 insufficientPermissions -> YouTubeMissingScopeError
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(
                req.full_url,
                403,
                body={
                    "error": {
                        "message": "Insufficient Permission",
                        "errors": [{"reason": "insufficientPermissions"}],
                    }
                },
            )
        ),
    )
    with pytest.raises(YouTubeMissingScopeError) as scope_err:
        client.set_video_thumbnail(video_id=SAMPLE_VIDEO_ID, file_path=thumb, access_token=SAMPLE_ACCESS_TOKEN)
    assert scope_err.value.code == "missing_upload_scope"

    # 503 transient failure -> retryable YouTubeUpstreamError
    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(_make_http_error(req.full_url, 503, body="Unavailable")),
    )
    with pytest.raises(YouTubeUpstreamError) as retry_err:
        client.set_video_thumbnail(video_id=SAMPLE_VIDEO_ID, file_path=thumb, access_token=SAMPLE_ACCESS_TOKEN)
    assert retry_err.value.retryable is True


def test_get_videos_status_parsing_limits_and_scope_error(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _make_client()

    def _fake_list(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        assert req.full_url.startswith(YOUTUBE_DATA_VIDEOS_URL)
        query = urllib.parse.parse_qs(urllib.parse.urlparse(req.full_url).query)
        assert query["part"] == ["snippet,status,processingDetails,statistics"]
        assert query["id"] == [SAMPLE_VIDEO_ID]
        return _FakeHttpResponse(
            status=200,
            body=json.dumps(
                {
                    "items": [
                        {
                            "id": SAMPLE_VIDEO_ID,
                            "snippet": {
                                "title": "Published Episode",
                                "description": "Notes",
                                "publishedAt": "2026-12-28T12:00:00Z",
                            },
                            "status": {
                                "privacyStatus": "public",
                                "uploadStatus": "processed",
                            },
                            "processingDetails": {
                                "processingStatus": "succeeded",
                                "processingProgress": {"partsProcessed": 100, "partsTotal": 100},
                            },
                            "statistics": {
                                "viewCount": "1420",
                                "likeCount": "95",
                                "commentCount": "12",
                            },
                        }
                    ]
                }
            ).encode("utf-8"),
        )

    monkeypatch.setattr("urllib.request.urlopen", _fake_list)
    details = client.get_videos_status(
        video_ids=[SAMPLE_VIDEO_ID, SAMPLE_VIDEO_ID],
        access_token=SAMPLE_ACCESS_TOKEN,
    )
    assert len(details) == 1
    item = details[0]
    assert item.video_id == SAMPLE_VIDEO_ID
    assert item.privacy_status == "public"
    assert item.upload_status == "processed"
    assert item.processing_status == "succeeded"
    assert item.processing_parts_processed == 100
    assert item.processing_parts_total == 100
    assert item.view_count == 1420
    assert item.like_count == 95
    assert item.comment_count == 12

    with pytest.raises(YouTubeValidationError, match="At least one"):
        client.get_videos_status(video_ids=[], access_token=SAMPLE_ACCESS_TOKEN)

    too_many = [f"vid_{i:04d}" for i in range(MAX_VIDEOS_LIST_BATCH_SIZE + 1)]
    with pytest.raises(YouTubeValidationError, match=str(MAX_VIDEOS_LIST_BATCH_SIZE)):
        client.get_videos_status(video_ids=too_many, access_token=SAMPLE_ACCESS_TOKEN)

    monkeypatch.setattr(
        "urllib.request.urlopen",
        lambda req, timeout=0: (_ for _ in ()).throw(
            _make_http_error(
                req.full_url,
                403,
                body={
                    "error": {
                        "message": "Insufficient Permission",
                        "errors": [{"reason": "insufficientPermissions"}],
                    }
                },
            )
        ),
    )
    with pytest.raises(YouTubeMissingScopeError) as read_scope_err:
        client.get_videos_status(video_ids=[SAMPLE_VIDEO_ID], access_token=SAMPLE_ACCESS_TOKEN)
    assert read_scope_err.value.code == "missing_video_read_scope"


# ---------------------------------------------------------------------------
# Existing Channel Analytics Regression Check
# ---------------------------------------------------------------------------


def test_fetch_channel_analytics_remains_backward_compatible(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _fake_urlopen(req: Any, timeout: float = 0) -> _FakeHttpResponse:  # noqa: ARG001
        if "oauth2.googleapis.com/token" in req.full_url:
            return _FakeHttpResponse(
                body=json.dumps({"access_token": SAMPLE_ACCESS_TOKEN, "expires_in": 3600}).encode("utf-8")
            )
        if req.full_url.startswith(YOUTUBE_DATA_CHANNELS_URL):
            return _FakeHttpResponse(
                body=json.dumps(
                    {
                        "items": [
                            {
                                "id": "UC_GAMECUT",
                                "snippet": {"title": "GameCut", "customUrl": "@gamecut"},
                                "statistics": {
                                    "subscriberCount": "1500",
                                    "videoCount": "42",
                                    "viewCount": "80000",
                                },
                            }
                        ]
                    }
                ).encode("utf-8")
            )
        if req.full_url.startswith(YOUTUBE_ANALYTICS_REPORTS_URL):
            return _FakeHttpResponse(
                body=json.dumps(
                    {
                        "columnHeaders": [
                            {"name": "day"},
                            {"name": "views"},
                            {"name": "estimatedMinutesWatched"},
                            {"name": "averageViewDuration"},
                            {"name": "subscribersGained"},
                            {"name": "subscribersLost"},
                        ],
                        "rows": [["2026-12-28", 200, 600.0, 180.0, 5, 1]],
                    }
                ).encode("utf-8")
            )
        raise AssertionError(f"Unexpected URL: {req.full_url}")

    monkeypatch.setattr("urllib.request.urlopen", _fake_urlopen)
    result = _make_client().fetch_channel_analytics(
        channel_key="gamecut-main",
        channel_id="UC_GAMECUT",
        refresh_token=SAMPLE_REFRESH_TOKEN,
        period_start="2026-12-01",
        period_end="2026-12-28",
    )
    assert result.youtube_channel_id == "UC_GAMECUT"
    assert result.channel_title == "GameCut"
    assert result.metrics["views"] == 200
    assert result.metrics["net_subscribers"] == 4
    assert result.metrics["subscriber_count_total"] == 1500
    assert len(result.daily_series) == 1
