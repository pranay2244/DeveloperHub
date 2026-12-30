from __future__ import annotations

import json
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import patch

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models.projects import Deliverable, Project
from app.modules.gamecut.models.publishing import YouTubeUpload
from app.modules.shared.analytics.models.youtube import (
    YouTubeChannel,
    YouTubeVideoAnalyticsCache,
    YouTubeVideoDailySnapshot,
)
from app.modules.shared.analytics.services.video_analytics_service import (
    _evaluate_freshness,
    _is_video_published,
    get_video_analytics,
    list_video_analytics,
    list_video_snapshots,
    refresh_video_analytics_batch,
)
from app.modules.shared.analytics.services.youtube_client import (
    GoogleYouTubeApiClient,
    MAX_VIDEO_ANALYTICS_BATCH_SIZE,
    OAuthTokenInfo,
    YOUTUBE_ANALYTICS_READONLY_SCOPE,
    YOUTUBE_READONLY_SCOPE,
    YouTubeApiError,
    YouTubeAuthError,
    YouTubeMissingScopeError,
    YouTubeQuotaError,
    YouTubeUpstreamError,
    YouTubeVideoAnalyticsBatchResult,
    YouTubeVideoAnalyticsResult,
    YouTubeVideoDailyMetric,
    YouTubeVideoDetails,
    _parse_video_analytics_daily_rows,
    _parse_video_analytics_summary_rows,
)
from tests.conftest import make_alembic_config

PREVIOUS_MIGRATION_HEAD = "0009_youtube_uploads"
CURRENT_MIGRATION_HEAD = "0010_youtube_video_analytics"


def _configured_settings(base: Settings, *, ttl_seconds: int = 7200) -> Settings:
    return base.model_copy(
        update={
            "youtube_oauth_client_id": "test-client-id",
            "youtube_oauth_client_secret": "GOCSPX-test-secret-value-12345",
            "youtube_analytics_cache_ttl_seconds": ttl_seconds,
            "youtube_channels_json": json.dumps(
                [
                    {
                        "channel_key": "gamecut-main",
                        "service_scope": "gamecut",
                        "channel_id": "UC_GAMECUT_TEST",
                        "label": "GameCut Main",
                        "refresh_token": "1//test-refresh-secret-gc",
                    },
                    {
                        "channel_key": "codeacademy-main",
                        "service_scope": "codeacademy",
                        "channel_id": "UC_CA_TEST",
                        "label": "CodeAcademy Main",
                        "refresh_token": "1//test-refresh-secret-ca",
                    },
                ]
            ),
        }
    )


def _seed_channel(
    db: Session,
    *,
    channel_key: str = "gamecut-main",
    service_scope: str = "gamecut",
    youtube_channel_id: str = "UC_GAMECUT_TEST",
) -> YouTubeChannel:
    existing = db.execute(
        select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key)
    ).scalar_one_or_none()
    if existing is not None:
        return existing
    ch = YouTubeChannel(
        channel_key=channel_key,
        service_scope=service_scope,
        youtube_channel_id=youtube_channel_id,
        channel_title=f"Title {channel_key}",
    )
    db.add(ch)
    db.flush()
    return ch


def _seed_deliverable(
    db: Session,
    *,
    title: str = "Test Video",
    lifecycle: str = "published",
    external_video_id: str | None = None,
    published_at: datetime | None = None,
) -> Deliverable:
    project = Project(name=f"Project for {title}", slug=f"proj-{title.lower().replace(' ', '-')}")
    db.add(project)
    db.flush()
    deliv = Deliverable(
        project_id=project.id,
        title=title,
        deliverable_type="full_video",
        lifecycle=lifecycle,
        platform="youtube",
        external_video_id=external_video_id,
        external_url=(
            f"https://www.youtube.com/watch?v={external_video_id}" if external_video_id else None
        ),
        published_at=published_at,
    )
    db.add(deliv)
    db.flush()
    return deliv


def _seed_upload(
    db: Session,
    *,
    channel: YouTubeChannel,
    deliverable: Deliverable,
    video_id: str | None,
    status: str = "published",
    privacy_status: str = "public",
    youtube_published_at: datetime | None = None,
    idempotency_key: str | None = None,
) -> YouTubeUpload:
    upload = YouTubeUpload(
        deliverable_id=deliverable.id,
        youtube_channel_id=channel.id,
        source_file_path="/secret/local/media/export.mp4",
        source_sha256="a" * 64,
        source_size_bytes=1024,
        source_mime_type="video/mp4",
        title=deliverable.title[:100],
        description="Test description",
        tags_json=["gaming"],
        category_id="20",
        privacy_status=privacy_status,
        self_declared_made_for_kids=False,
        status=status,
        bytes_uploaded=1024,
        total_bytes=1024,
        progress_pct=100,
        resumable_session_uri="https://www.googleapis.com/upload/youtube/v3/videos?upload_id=SECRET_URI_TOKEN",
        youtube_video_id=video_id,
        youtube_url=f"https://www.youtube.com/watch?v={video_id}" if video_id else None,
        youtube_upload_status="processed" if video_id else None,
        youtube_processing_status="succeeded" if video_id else None,
        youtube_privacy_status=privacy_status if video_id else None,
        youtube_published_at=youtube_published_at,
        idempotency_key=idempotency_key or f"idem-{video_id or status}-{deliverable.id}",
    )
    db.add(upload)
    db.flush()
    return upload


class _FakeVideoYouTubeClient:
    def __init__(self) -> None:
        self.analytics_calls: list[tuple[str, list[str], str, str, bool]] = []
        self.status_calls: list[list[str]] = []
        self.error_to_raise: YouTubeApiError | None = None
        self.status_error_to_raise: YouTubeApiError | None = None
        self.omit_rows_for: set[str] = set()
        self.omit_metrics_for: dict[str, set[str]] = {}
        self.views_multiplier: int = 1
        self.base_date: str = "2026-12-20"

    def get_videos_status(
        self,
        *,
        video_ids: list[str],
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> list[YouTubeVideoDetails]:
        self.status_calls.append(list(video_ids))
        if self.status_error_to_raise is not None:
            raise self.status_error_to_raise
        return [
            YouTubeVideoDetails(
                video_id=vid,
                youtube_url=f"https://www.youtube.com/watch?v={vid}",
                title=f"Remote Title {vid}",
                privacy_status="public",
                upload_status="processed",
                processing_status="succeeded",
                published_at=f"{self.base_date}T12:00:00Z",
                view_count=500 * self.views_multiplier,
                like_count=42 * self.views_multiplier,
                comment_count=7 * self.views_multiplier,
            )
            for vid in video_ids
        ]

    def fetch_video_analytics_batch(
        self,
        *,
        channel_key: str,
        channel_id: str = "",
        video_ids: list[str],
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        period_start: str,
        period_end: str,
        include_daily: bool = True,
        batch_size: int = MAX_VIDEO_ANALYTICS_BATCH_SIZE,
        timeout_seconds: float | None = None,
    ) -> YouTubeVideoAnalyticsBatchResult:
        self.analytics_calls.append(
            (channel_key, list(video_ids), period_start, period_end, include_daily)
        )
        if self.error_to_raise is not None:
            raise self.error_to_raise

        videos: dict[str, YouTubeVideoAnalyticsResult] = {}
        for vid in video_ids:
            if vid in self.omit_rows_for:
                videos[vid] = YouTubeVideoAnalyticsResult(
                    video_id=vid,
                    period_start=period_start,
                    period_end=period_end,
                    has_analytics_rows=False,
                    metrics={
                        "views": None,
                        "watch_time_minutes": None,
                        "average_view_duration_seconds": None,
                        "likes": None,
                        "comments": None,
                        "subscribers_gained": None,
                        "subscribers_lost": None,
                        "net_subscribers": None,
                        "unavailable_metrics": [
                            "views",
                            "watch_time_minutes",
                            "average_view_duration_seconds",
                            "likes",
                            "comments",
                            "subscribers_gained",
                            "subscribers_lost",
                            "net_subscribers",
                        ],
                    },
                    daily_series=[],
                )
                continue

            omitted = self.omit_metrics_for.get(vid, set())
            metrics: dict[str, Any] = {
                "views": None if "views" in omitted else 1200 * self.views_multiplier,
                "watch_time_minutes": (
                    None if "watch_time_minutes" in omitted else 340.5 * self.views_multiplier
                ),
                "average_view_duration_seconds": (
                    None if "average_view_duration_seconds" in omitted else 195.2
                ),
                "likes": None if "likes" in omitted else 88 * self.views_multiplier,
                "comments": None if "comments" in omitted else 14 * self.views_multiplier,
                "subscribers_gained": None if "subscribers_gained" in omitted else 12,
                "subscribers_lost": None if "subscribers_lost" in omitted else 2,
                "net_subscribers": None
                if ("subscribers_gained" in omitted and "subscribers_lost" in omitted)
                else 10,
            }
            metrics["unavailable_metrics"] = [k for k, v in metrics.items() if v is None]
            daily = (
                [
                    YouTubeVideoDailyMetric(
                        report_date="2026-12-21",
                        views=600 * self.views_multiplier,
                        watch_time_minutes=170.0 * self.views_multiplier,
                        average_view_duration_seconds=190.0,
                        likes=40 * self.views_multiplier,
                        comments=6,
                        subscribers_gained=5,
                        subscribers_lost=1,
                    ),
                    YouTubeVideoDailyMetric(
                        report_date="2026-12-22",
                        views=600 * self.views_multiplier,
                        watch_time_minutes=170.5 * self.views_multiplier,
                        average_view_duration_seconds=200.4,
                        likes=48 * self.views_multiplier,
                        comments=8,
                        subscribers_gained=7,
                        subscribers_lost=1,
                    ),
                ]
                if include_daily
                else []
            )
            videos[vid] = YouTubeVideoAnalyticsResult(
                video_id=vid,
                period_start=period_start,
                period_end=period_end,
                has_analytics_rows=True,
                metrics=metrics,
                daily_series=daily,
            )

        return YouTubeVideoAnalyticsBatchResult(
            youtube_channel_id=channel_id or None,
            period_start=period_start,
            period_end=period_end,
            requested_video_ids=list(video_ids),
            videos=videos,
            daily_series_included=include_daily,
        )


def test_parse_video_analytics_rows_preserves_none_and_handles_missing_videos() -> None:
    payload = {
        "columnHeaders": [
            {"name": "video"},
            {"name": "views"},
            {"name": "estimatedMinutesWatched"},
            {"name": "averageViewDuration"},
            {"name": "likes"},
            {"name": "comments"},
        ],
        "rows": [
            ["vidAAA11111", 250, 99.5, 145.2, 20, None],
        ],
    }
    parsed = _parse_video_analytics_summary_rows(
        payload,
        requested_video_ids=["vidAAA11111", "vidBBB22222"],
    )
    has_a, metrics_a = parsed["vidAAA11111"]
    assert has_a is True
    assert metrics_a["views"] == 250
    assert metrics_a["watch_time_minutes"] == 99.5
    assert metrics_a["likes"] == 20
    # Unreturned / null metrics MUST remain None, never coerced to 0
    assert metrics_a["comments"] is None
    assert metrics_a["subscribers_gained"] is None
    assert metrics_a["subscribers_lost"] is None
    assert metrics_a["net_subscribers"] is None
    assert "comments" in metrics_a["unavailable_metrics"]
    assert "subscribers_gained" in metrics_a["unavailable_metrics"]

    has_b, metrics_b = parsed["vidBBB22222"]
    assert has_b is False
    assert metrics_b["views"] is None
    assert "views" in metrics_b["unavailable_metrics"]

    daily_payload = {
        "columnHeaders": [
            {"name": "day"},
            {"name": "video"},
            {"name": "views"},
            {"name": "estimatedMinutesWatched"},
            {"name": "averageViewDuration"},
            {"name": "likes"},
            {"name": "comments"},
            {"name": "subscribersGained"},
            {"name": "subscribersLost"},
        ],
        "rows": [
            ["2026-12-22", "vidAAA11111", 150, 60.0, 150.0, 12, 3, 2, 0],
            ["2026-12-21", "vidAAA11111", 100, 39.5, 140.0, 8, None, 1, 0],
        ],
    }
    daily = _parse_video_analytics_daily_rows(
        daily_payload,
        requested_video_ids=["vidAAA11111"],
    )
    assert [pt.report_date for pt in daily["vidAAA11111"]] == ["2026-12-21", "2026-12-22"]
    assert daily["vidAAA11111"][0].comments is None


def test_client_batches_video_ids_and_enforces_analytics_scope() -> None:
    client = GoogleYouTubeApiClient(
        client_id="cid",
        client_secret="csec",
        timeout_seconds=10.0,
    )
    # 55 unique video IDs -> must split into 2 batches (50 + 5)
    video_ids = [f"vid{idx:08d}" for idx in range(55)]
    requested_urls: list[str] = []

    def _fake_request(url: str, **_kwargs: Any) -> dict[str, Any]:
        requested_urls.append(url)
        qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
        assert qs["dimensions"] in (["video"], ["day,video"])
        return {"columnHeaders": [{"name": "video"}, {"name": "views"}], "rows": []}

    token_info = OAuthTokenInfo(
        access_token="ya29.fake-access-token",
        granted_scopes=frozenset({YOUTUBE_ANALYTICS_READONLY_SCOPE}),
        scopes_reported=True,
    )
    with patch(
        "app.modules.shared.analytics.services.youtube_client._http_json_request",
        side_effect=_fake_request,
    ):
        batch = client.fetch_video_analytics_batch(
            channel_key="gamecut-main",
            channel_id="UC_TEST",
            video_ids=video_ids,
            token_info=token_info,
            period_start="2026-12-01",
            period_end="2026-12-28",
            include_daily=True,
            batch_size=50,
        )
    assert len(batch.requested_video_ids) == 55
    assert len(requested_urls) == 4  # 2 summary + 2 daily requests

    # Missing yt-analytics.readonly scope must raise YouTubeMissingScopeError
    wrong_scope_token = OAuthTokenInfo(
        access_token="ya29.wrong-scope-token",
        granted_scopes=frozenset({YOUTUBE_READONLY_SCOPE}),
        scopes_reported=True,
    )
    with pytest.raises(YouTubeMissingScopeError) as exc_info:
        client.fetch_video_analytics_batch(
            channel_key="gamecut-main",
            video_ids=["vid00000001"],
            token_info=wrong_scope_token,
            period_start="2026-12-01",
            period_end="2026-12-28",
        )
    assert exc_info.value.code == "missing_analytics_scope"


def test_video_cache_hit_expiry_stale_fallback_refresh_and_snapshot_uniqueness(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    settings = _configured_settings(test_settings, ttl_seconds=7200)
    fake_client = _FakeVideoYouTubeClient()
    now = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)

    with db_session_factory() as db:
        ch = _seed_channel(db)
        deliv = _seed_deliverable(
            db,
            title="Boss Fight Highlight",
            external_video_id="vidCACHE111",
            published_at=datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc),
        )
        _seed_upload(
            db,
            channel=ch,
            deliverable=deliv,
            video_id="vidCACHE111",
            youtube_published_at=datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc),
        )
        db.commit()

        # 1) Cold cache -> fetches live & writes cache + 2 daily snapshots
        res1 = get_video_analytics(
            db,
            settings,
            "vidCACHE111",
            period_days=28,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: now,
        )
        assert res1 is not None
        assert res1.cache_status == "refreshed"
        assert res1.is_stale is False
        assert res1.analytics_available is True
        assert res1.data_status == "available"
        assert res1.deliverable is not None and res1.deliverable.id == deliv.id
        assert res1.metrics is not None and res1.metrics.views == 1200
        assert len(fake_client.analytics_calls) == 1

        # 2) Cache hit within TTL -> zero upstream calls
        now = now + timedelta(minutes=30)
        res2 = get_video_analytics(
            db,
            settings,
            "vidCACHE111",
            period_days=28,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: now,
        )
        assert res2 is not None
        assert res2.cache_status == "fresh"
        assert len(fake_client.analytics_calls) == 1

        # 3) Explicit refresh -> fetches updated numbers and upserts snapshots without duplicating
        now = now + timedelta(minutes=5)
        fake_client.views_multiplier = 2
        res3 = get_video_analytics(
            db,
            settings,
            "vidCACHE111",
            period_days=28,
            force_refresh=True,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: now,
        )
        assert res3 is not None
        assert res3.cache_status == "refreshed"
        assert res3.metrics is not None and res3.metrics.views == 2400
        assert len(fake_client.analytics_calls) == 2

        snaps = list_video_snapshots(db, "vidCACHE111")
        assert snaps is not None
        assert snaps.total == 2  # Upserted cleanly — NO duplicate rows!
        assert snaps.items[0].report_date == "2026-12-21"
        assert snaps.items[0].views == 1200

        # 4) Cache expiry + quota error -> returns stale cache with redacted safe error
        now = now + timedelta(hours=3)
        fake_client.error_to_raise = YouTubeQuotaError(
            "Daily quota exhausted for Bearer ya29.secret_tok GOCSPX-test-secret-value-12345"
        )
        res4 = get_video_analytics(
            db,
            settings,
            "vidCACHE111",
            period_days=28,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: now,
        )
        assert res4 is not None
        assert res4.cache_status == "stale"
        assert res4.is_stale is True
        assert res4.error_code == "quota_exceeded"
        assert res4.metrics is not None and res4.metrics.views == 2400
        assert "ya29." not in (res4.error_message or "")
        assert "GOCSPX-" not in (res4.error_message or "")
        assert "1//test-refresh-secret-gc" not in (res4.error_message or "")


def test_reporting_delay_and_partial_unavailable_metrics() -> None:
    now = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)
    recent_pub = now - timedelta(hours=18)

    avail, status, delay_likely, note = _evaluate_freshness(
        has_analytics_rows=False,
        metrics=None,
        is_published=True,
        published_at=recent_pub,
        now=now,
    )
    assert avail is False
    assert status == "delayed"
    assert delay_likely is True
    assert note is not None and "24–72" in note

    avail2, status2, delay_likely2, _note2 = _evaluate_freshness(
        has_analytics_rows=True,
        metrics={"views": 50, "watch_time_minutes": None, "likes": 3, "comments": None},
        is_published=True,
        published_at=now - timedelta(days=10),
        now=now,
    )
    assert avail2 is True
    assert status2 == "partial"
    assert delay_likely2 is False


def test_multi_channel_dedup_pagination_filters_and_secret_exclusion(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    settings = _configured_settings(test_settings, ttl_seconds=7200)
    fake_client = _FakeVideoYouTubeClient()
    now = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)

    with db_session_factory() as db:
        ch_gc = _seed_channel(
            db,
            channel_key="gamecut-main",
            service_scope="gamecut",
            youtube_channel_id="UC_GAMECUT_TEST",
        )
        ch_ca = _seed_channel(
            db,
            channel_key="codeacademy-main",
            service_scope="codeacademy",
            youtube_channel_id="UC_CA_TEST",
        )
        d1 = _seed_deliverable(
            db,
            title="GC Video 1",
            external_video_id="vidGC111111",
            published_at=datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc),
        )
        _seed_upload(
            db,
            channel=ch_gc,
            deliverable=d1,
            video_id="vidGC111111",
            youtube_published_at=datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc),
        )
        d2 = _seed_deliverable(
            db,
            title="GC Video 2",
            external_video_id="vidGC222222",
            published_at=datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc),
        )
        _seed_upload(
            db,
            channel=ch_gc,
            deliverable=d2,
            video_id="vidGC222222",
            youtube_published_at=datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc),
        )
        # In-flight uploading job (no confirmed video ID) must NEVER appear
        d_inflight = _seed_deliverable(db, title="Inflight Upload", lifecycle="ready_to_upload")
        _seed_upload(db, channel=ch_gc, deliverable=d_inflight, video_id=None, status="uploading")

        # Separate channel upload
        d_ca = _seed_deliverable(
            db,
            title="CA Lesson 1",
            external_video_id="vidCA111111",
            published_at=datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc),
        )
        _seed_upload(
            db,
            channel=ch_ca,
            deliverable=d_ca,
            video_id="vidCA111111",
            youtube_published_at=datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc),
        )
        db.commit()

        # Paginated list across all channels (3 confirmed videos, deduped against deliverable ext IDs)
        page = list_video_analytics(
            db,
            settings,
            limit=2,
            offset=0,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: now,
        )
        assert page.total == 3
        assert len(page.items) == 2

        # Filter by channel_key
        ca_page = list_video_analytics(
            db,
            settings,
            channel_key="codeacademy-main",
            client_factory=lambda _s: fake_client,
            now_fn=lambda: now,
        )
        assert ca_page.total == 1
        assert ca_page.items[0].video_id == "vidCA111111"
        assert ca_page.items[0].channel.channel_key == "codeacademy-main"

        # Secret/path exclusion check on serialized JSON
        serialized = ca_page.model_dump_json()
        assert "1//test-refresh-secret-ca" not in serialized
        assert "GOCSPX-test-secret-value-12345" not in serialized
        assert "SECRET_URI_TOKEN" not in serialized
        assert "/secret/local/media/export.mp4" not in serialized

        # Batch refresh returns summary counts
        fake_client.views_multiplier = 3
        batch_res = refresh_video_analytics_batch(
            db,
            settings,
            channel_key="gamecut-main",
            client_factory=lambda _s: fake_client,
            now_fn=lambda: now,
        )
        assert batch_res.requested_count == 2
        assert batch_res.refreshed_count == 2
        assert batch_res.stale_count == 0
        assert batch_res.unavailable_count == 0


def test_video_analytics_api_routes_and_auth_error_handling(
    client: TestClient,
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    # Override app settings with configured channels
    settings = _configured_settings(test_settings, ttl_seconds=7200)
    client.app.state.settings = settings  # type: ignore[attr-defined]

    with db_session_factory() as db:
        ch = _seed_channel(db)
        deliv = _seed_deliverable(
            db,
            title="API Video",
            external_video_id="vidAPI11111",
            published_at=datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc),
        )
        _seed_upload(
            db,
            channel=ch,
            deliverable=deliv,
            video_id="vidAPI11111",
            youtube_published_at=datetime(2026, 12, 20, 10, 0, 0, tzinfo=timezone.utc),
        )
        db.commit()

    # Unknown video -> 404
    missing = client.get("/api/analytics/youtube/videos/vidMISSING99")
    assert missing.status_code == 404

    # Auth error from upstream -> unavailable with redacted message
    fake_client = _FakeVideoYouTubeClient()
    fake_client.error_to_raise = YouTubeAuthError("Token revoked 1//test-refresh-secret-gc")
    with patch(
        "app.modules.shared.analytics.services.video_analytics_service._build_client",
        return_value=fake_client,
    ):
        resp = client.get("/api/analytics/youtube/videos/vidAPI11111")
    assert resp.status_code == 200
    body = resp.json()
    assert body["cache_status"] == "unavailable"
    assert body["error_code"] == "auth_expired"
    assert "1//test-refresh-secret-gc" not in (body["error_message"] or "")

    # Invalid date filter -> 422
    bad_range = client.get(
        "/api/analytics/youtube/videos?published_after=2026-12-30&published_before=2026-12-01"
    )
    assert bad_range.status_code == 422


def test_alembic_0010_upgrade_downgrade_and_constraints(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(cfg, CURRENT_MIGRATION_HEAD)

    with db_session_factory() as db:
        inspector = inspect(db.bind)
        tables = set(inspector.get_table_names())
        assert "analytics_youtube_video_cache" in tables
        assert "analytics_youtube_video_snapshots" in tables

        ch = _seed_channel(db)
        now = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)
        snap1 = YouTubeVideoDailySnapshot(
            channel_id=ch.id,
            video_id="vidUNIQ1111",
            report_date="2026-12-20",
            views=100,
            metrics_json={"views": 100},
            fetched_at=now,
        )
        db.add(snap1)
        db.commit()

        # Unique constraint on (channel_id, video_id, report_date)
        snap_dup = YouTubeVideoDailySnapshot(
            channel_id=ch.id,
            video_id="vidUNIQ1111",
            report_date="2026-12-20",
            views=200,
            metrics_json={"views": 200},
            fetched_at=now,
        )
        db.add(snap_dup)
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        cache1 = YouTubeVideoAnalyticsCache(
            channel_id=ch.id,
            video_id="vidUNIQ1111",
            period_days=28,
            period_start="2026-12-01",
            period_end="2026-12-28",
            source="youtube_api",
            analytics_available=True,
            data_status="available",
            metrics_json={"views": 100},
            status_json={},
            fetched_at=now,
        )
        db.add(cache1)
        db.commit()

        # Unique constraint on (channel_id, video_id, period_days)
        cache_dup = YouTubeVideoAnalyticsCache(
            channel_id=ch.id,
            video_id="vidUNIQ1111",
            period_days=28,
            period_start="2026-12-01",
            period_end="2026-12-28",
            source="youtube_api",
            analytics_available=True,
            data_status="available",
            metrics_json={"views": 200},
            status_json={},
            fetched_at=now,
        )
        db.add(cache_dup)
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

    command.downgrade(cfg, PREVIOUS_MIGRATION_HEAD)
    with db_session_factory() as db:
        inspector = inspect(db.bind)
        tables_after = set(inspector.get_table_names())
        assert "analytics_youtube_video_cache" not in tables_after
        assert "analytics_youtube_video_snapshots" not in tables_after
        assert "analytics_youtube_channels" in tables_after

    command.upgrade(cfg, CURRENT_MIGRATION_HEAD)
    with db_session_factory() as db:
        inspector = inspect(db.bind)
        tables_reup = set(inspector.get_table_names())
        assert "analytics_youtube_video_cache" in tables_reup
        assert "analytics_youtube_video_snapshots" in tables_reup


def test_api_refresh_snapshots_date_filter_and_error_variants(
    client: TestClient,
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    settings = _configured_settings(test_settings, ttl_seconds=7200)
    client.app.state.settings = settings  # type: ignore[attr-defined]

    with db_session_factory() as db:
        ch = _seed_channel(db)
        d_pub_old = _seed_deliverable(
            db,
            title="Published Old",
            lifecycle="published",
            external_video_id="vidOLD11111",
            published_at=datetime(2026, 12, 10, 10, 0, 0, tzinfo=timezone.utc),
        )
        _seed_upload(
            db,
            channel=ch,
            deliverable=d_pub_old,
            video_id="vidOLD11111",
            status="published",
            privacy_status="public",
            youtube_published_at=datetime(2026, 12, 10, 10, 0, 0, tzinfo=timezone.utc),
        )
        d_pub_new = _seed_deliverable(
            db,
            title="Published New",
            lifecycle="published",
            external_video_id="vidNEW22222",
            published_at=datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc),
        )
        _seed_upload(
            db,
            channel=ch,
            deliverable=d_pub_new,
            video_id="vidNEW22222",
            status="published",
            privacy_status="public",
            youtube_published_at=datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc),
        )
        # Confirmed upload transfer that is STILL private (must NOT be treated as published)
        d_priv = _seed_deliverable(
            db,
            title="Private Uploaded Only",
            lifecycle="ready_to_upload",
            external_video_id="vidPRV33333",
        )
        _seed_upload(
            db,
            channel=ch,
            deliverable=d_priv,
            video_id="vidPRV33333",
            status="uploaded",
            privacy_status="private",
            youtube_published_at=None,
        )
        db.commit()

    fake_client = _FakeVideoYouTubeClient()
    with patch(
        "app.modules.shared.analytics.services.video_analytics_service._build_client",
        return_value=fake_client,
    ):
        # published_only=true excludes private uploaded-only record
        pub_resp = client.get("/api/analytics/youtube/videos?published_only=true")
        assert pub_resp.status_code == 200
        pub_body = pub_resp.json()
        assert pub_body["total"] == 2
        assert {it["video_id"] for it in pub_body["items"]} == {"vidOLD11111", "vidNEW22222"}

        # Date range filter returns only vidNEW22222
        filtered_resp = client.get(
            "/api/analytics/youtube/videos?published_after=2026-12-15&published_before=2026-12-28"
        )
        assert filtered_resp.status_code == 200
        filtered_body = filtered_resp.json()
        assert filtered_body["total"] == 1
        assert filtered_body["items"][0]["video_id"] == "vidNEW22222"

        # Single-video POST refresh updates metrics and writes daily snapshots
        fake_client.views_multiplier = 2
        refresh_one = client.post(
            "/api/analytics/youtube/videos/vidNEW22222/refresh",
            json={"period_days": 28, "include_daily": True},
        )
        assert refresh_one.status_code == 200
        assert refresh_one.json()["cache_status"] == "refreshed"
        assert refresh_one.json()["metrics"]["views"] == 2400

        # Batch POST refresh works and avoids leaking secrets/paths
        fake_client.views_multiplier = 3
        refresh_batch = client.post(
            "/api/analytics/youtube/videos/refresh",
            json={
                "video_ids": ["vidOLD11111", "vidNEW22222"],
                "channel_key": "gamecut-main",
                "period_days": 28,
            },
        )
        assert refresh_batch.status_code == 200
        batch_body = refresh_batch.json()
        assert batch_body["requested_count"] == 2
        assert batch_body["refreshed_count"] == 2
        raw_json = refresh_batch.text
        assert "1//test-refresh-secret-gc" not in raw_json
        assert "GOCSPX-test-secret-value-12345" not in raw_json
        assert "SECRET_URI_TOKEN" not in raw_json
        assert "/secret/local/media/export.mp4" not in raw_json

        # Daily snapshots retrieval with date bounds & invalid range check
        snaps_resp = client.get(
            "/api/analytics/youtube/videos/vidNEW22222/snapshots"
            "?start_date=2026-12-22&end_date=2026-12-22"
        )
        assert snaps_resp.status_code == 200
        snaps_body = snaps_resp.json()
        assert snaps_body["total"] == 1
        assert snaps_body["items"][0]["report_date"] == "2026-12-22"
        assert snaps_body["items"][0]["views"] == 1800

        bad_snap_range = client.get(
            "/api/analytics/youtube/videos/vidNEW22222/snapshots"
            "?start_date=2026-12-30&end_date=2026-12-01"
        )
        assert bad_snap_range.status_code == 422

        # Missing analytics scope returns stale cache with redacted safe error
        fake_client.error_to_raise = YouTubeMissingScopeError(
            "Missing yt-analytics.readonly for Bearer ya29.secret_scope_tok",
            code="missing_analytics_scope",
        )
        scope_err = client.post(
            "/api/analytics/youtube/videos/vidNEW22222/refresh",
            json={"period_days": 28},
        )
        assert scope_err.status_code == 200
        scope_body = scope_err.json()
        assert scope_body["cache_status"] == "stale"
        assert scope_body["is_stale"] is True
        assert scope_body["error_code"] == "missing_analytics_scope"
        assert "ya29.secret_scope_tok" not in (scope_body["error_message"] or "")

        # Generic upstream API error preserves stale cache with safe error text
        fake_client.error_to_raise = YouTubeUpstreamError(
            "Upstream 503 with GOCSPX-test-secret-value-12345",
            retryable=True,
        )
        upstream_err = client.post(
            "/api/analytics/youtube/videos/vidOLD11111/refresh",
            json={"period_days": 28},
        )
        assert upstream_err.status_code == 200
        upstream_body = upstream_err.json()
        assert upstream_body["cache_status"] == "stale"
        assert upstream_body["is_stale"] is True
        assert "GOCSPX-" not in (upstream_body["error_message"] or "")


def test_is_video_published_remote_privacy_precedence() -> None:
    from types import SimpleNamespace

    pub_deliv = SimpleNamespace(lifecycle="published")
    draft_deliv = SimpleNamespace(lifecycle="ready_to_upload")
    pub_upload = SimpleNamespace(status="published", youtube_privacy_status="public")
    priv_upload = SimpleNamespace(status="published", youtube_privacy_status="private")
    unlisted_upload = SimpleNamespace(status="published", youtube_privacy_status="unlisted")
    unknown_priv_upload = SimpleNamespace(status="published", youtube_privacy_status=None)

    # Deliverable lifecycle published + explicit remote privacy private/unlisted => False
    assert (
        _is_video_published(upload=pub_upload, deliverable=pub_deliv, privacy_status="private")
        is False
    )
    assert (
        _is_video_published(upload=pub_upload, deliverable=pub_deliv, privacy_status="unlisted")
        is False
    )
    assert (
        _is_video_published(upload=None, deliverable=pub_deliv, privacy_status="private") is False
    )
    assert (
        _is_video_published(upload=None, deliverable=pub_deliv, privacy_status="unlisted") is False
    )

    # Deliverable lifecycle published + remote privacy public => True
    assert (
        _is_video_published(upload=priv_upload, deliverable=pub_deliv, privacy_status="public")
        is True
    )
    assert _is_video_published(upload=None, deliverable=pub_deliv, privacy_status="public") is True

    # Remote privacy on upload record overrides local Deliverable lifecycle when privacy_status omitted
    assert _is_video_published(upload=priv_upload, deliverable=pub_deliv) is False
    assert _is_video_published(upload=unlisted_upload, deliverable=pub_deliv) is False

    # Confirmed public upload => True even if local Deliverable lifecycle is not yet 'published'
    assert _is_video_published(upload=pub_upload, deliverable=draft_deliv) is True

    # Unknown remote privacy + confirmed published Deliverable/upload => preserves fallback
    assert (
        _is_video_published(upload=unknown_priv_upload, deliverable=pub_deliv, privacy_status=None)
        is True
    )
    assert _is_video_published(upload=None, deliverable=pub_deliv, privacy_status=None) is True
    assert _is_video_published(upload=None, deliverable=draft_deliv, privacy_status=None) is False
    assert _is_video_published(upload=priv_upload, deliverable=pub_deliv, privacy_status="  ") is False


