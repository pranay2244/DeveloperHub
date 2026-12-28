from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.shared.analytics.models.youtube import YouTubeChannel
from app.modules.shared.analytics.services.analytics_service import (
    _sync_channel_row,
    get_youtube_analytics_bundle,
    list_channel_snapshots,
)
from app.modules.shared.analytics.services.youtube_client import (
    YouTubeApiError,
    YouTubeAuthError,
    YouTubeFetchResult,
    YouTubePermissionError,
    YouTubeQuotaError,
    _classify_http_error,
)


def _configured_settings(base: Settings, *, ttl_seconds: int = 7200) -> Settings:
    return base.model_copy(
        update={
            "youtube_oauth_client_id": "test-client-id",
            "youtube_oauth_client_secret": "test-client-secret",
            "youtube_analytics_cache_ttl_seconds": ttl_seconds,
            "youtube_channels_json": json.dumps(
                [
                    {
                        "channel_key": "gamecut-main",
                        "service_scope": "gamecut",
                        "channel_id": "UC_GAMECUT_TEST",
                        "label": "GameCut Main",
                        "refresh_token": "test-refresh-gc",
                    },
                    {
                        "channel_key": "codeacademy-main",
                        "service_scope": "codeacademy",
                        "channel_id": "UC_CA_TEST",
                        "label": "CodeAcademy Main",
                        "refresh_token": "test-refresh-ca",
                    },
                ]
            ),
        }
    )


class _FakeYouTubeClient:
    def __init__(self, *, delay_seconds: float = 0.0) -> None:
        self.calls: list[tuple[str, str, str]] = []
        self._lock = threading.Lock()
        self.delay_seconds = delay_seconds
        self.error_to_raise: YouTubeApiError | None = None
        self.views_base = 1000

    def fetch_channel_analytics(
        self,
        *,
        channel_key: str,
        channel_id: str,
        refresh_token: str,
        period_start: str,
        period_end: str,
    ) -> YouTubeFetchResult:
        if self.delay_seconds > 0:
            time.sleep(self.delay_seconds)
        with self._lock:
            self.calls.append((channel_key, period_start, period_end))
            call_num = len(self.calls)
        if self.error_to_raise is not None:
            raise self.error_to_raise
        views = self.views_base + call_num * 100
        return YouTubeFetchResult(
            youtube_channel_id=channel_id,
            channel_title=f"Title {channel_key}",
            custom_url=f"@{channel_key}",
            period_start=period_start,
            period_end=period_end,
            metrics={
                "views": views,
                "watch_time_minutes": 420.5,
                "average_view_duration_seconds": 185.0,
                "subscribers_gained": 25,
                "subscribers_lost": 3,
                "net_subscribers": 22,
                "subscriber_count_total": 1200 + call_num,
                "video_count_total": 45,
                "total_view_count": 50000 + views,
                "unavailable_metrics": [],
            },
            daily_series=[
                {
                    "day": period_end,
                    "views": views,
                    "watch_time_minutes": 420.5,
                    "average_view_duration_seconds": 185.0,
                    "subscribers_gained": 25,
                    "subscribers_lost": 3,
                }
            ],
        )


def test_unconfigured_youtube_analytics_reports_missing_prerequisites(client: TestClient) -> None:
    status_resp = client.get("/api/analytics/youtube/status")
    assert status_resp.status_code == 200
    status_body = status_resp.json()
    assert status_body["configured"] is False
    assert status_body["cache_ttl_seconds"] == 7200
    assert "YOUTUBE_OAUTH_CLIENT_ID" in status_body["missing_prerequisites"]
    assert "YOUTUBE_OAUTH_CLIENT_SECRET" in status_body["missing_prerequisites"]

    bundle_resp = client.get("/api/analytics/youtube?scope=gamecut&period_days=56")
    assert bundle_resp.status_code == 200
    bundle = bundle_resp.json()
    assert bundle["configured"] is False
    assert bundle["cache_status"] == "unavailable"
    assert bundle["is_stale"] is False
    assert bundle["channels"] == []
    assert bundle["error_code"] == "not_configured"

    missing_snaps = client.get("/api/analytics/youtube/channels/nonexistent/snapshots")
    assert missing_snaps.status_code == 404


def test_cache_hit_expiry_force_refresh_stale_fallback_and_snapshots(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    settings = _configured_settings(test_settings, ttl_seconds=7200)
    fake_client = _FakeYouTubeClient()
    current_time = datetime(2026, 12, 28, 10, 0, 0, tzinfo=timezone.utc)

    with db_session_factory() as db:
        # 1) Cold cache -> fetches fresh data, persists cache & snapshot #1
        res1 = get_youtube_analytics_bundle(
            db,
            settings,
            scope="gamecut",
            period_days=56,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: current_time,
        )
        assert res1.cache_status == "refreshed"
        assert res1.is_stale is False
        assert len(fake_client.calls) == 1
        first_views = res1.channels[0].metrics.views  # type: ignore[union-attr]

        # 2) Cache hit (< 2 hours old) -> zero API calls, returns "fresh"
        current_time = current_time + timedelta(minutes=45)
        res2 = get_youtube_analytics_bundle(
            db,
            settings,
            scope="gamecut",
            period_days=56,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: current_time,
        )
        assert res2.cache_status == "fresh"
        assert res2.is_stale is False
        assert len(fake_client.calls) == 1
        assert res2.channels[0].metrics.views == first_views  # type: ignore[union-attr]

        # 3) Forced manual refresh -> calls API even when cache is fresh, appends snapshot #2
        current_time = current_time + timedelta(minutes=5)
        res3 = get_youtube_analytics_bundle(
            db,
            settings,
            scope="gamecut",
            period_days=56,
            force_refresh=True,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: current_time,
        )
        assert res3.cache_status == "refreshed"
        assert len(fake_client.calls) == 2
        second_views = res3.channels[0].metrics.views  # type: ignore[union-attr]
        assert second_views != first_views

        # 4) Cache expiry (>= 2 hours old) -> calls API, appends snapshot #3
        current_time = current_time + timedelta(hours=2, seconds=1)
        res4 = get_youtube_analytics_bundle(
            db,
            settings,
            scope="gamecut",
            period_days=56,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: current_time,
        )
        assert res4.cache_status == "refreshed"
        assert len(fake_client.calls) == 3
        third_views = res4.channels[0].metrics.views  # type: ignore[union-attr]

        # 5) Quota failure on expired cache -> returns stale cache clearly marked stale
        current_time = current_time + timedelta(hours=3)
        fake_client.error_to_raise = YouTubeQuotaError("Daily quota exhausted.")
        res5 = get_youtube_analytics_bundle(
            db,
            settings,
            scope="gamecut",
            period_days=56,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: current_time,
        )
        assert res5.cache_status == "stale"
        assert res5.is_stale is True
        assert res5.error_code == "quota_exceeded"
        assert res5.channels[0].is_stale is True
        assert res5.channels[0].metrics.views == third_views  # type: ignore[union-attr]

        # Only 3 successful fetches persisted as historical snapshots (failure never appends)
        page = list_channel_snapshots(db, "gamecut-main")
        assert page is not None
        assert page.total == 3
        assert page.items[0].views == third_views
        assert page.items[1].views == second_views
        assert page.items[2].views == first_views


def test_concurrent_requests_coalesce_to_single_upstream_fetch(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    """Cold-start concurrent requests must create one channel row and perform one fetch."""
    settings = _configured_settings(test_settings, ttl_seconds=7200)
    fake_client = _FakeYouTubeClient(delay_seconds=0.1)
    fixed_now = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)
    barrier = threading.Barrier(2)

    def _run_fetch() -> tuple[str, int | None]:
        with db_session_factory() as db:
            barrier.wait(timeout=5)
            bundle = get_youtube_analytics_bundle(
                db,
                settings,
                scope="gamecut",
                period_days=28,
                client_factory=lambda _s: fake_client,
                now_fn=lambda: fixed_now,
            )
            views = bundle.channels[0].metrics.views if bundle.channels[0].metrics else None
            return bundle.cache_status, views

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_run_fetch)
        f2 = pool.submit(_run_fetch)
        results = [f1.result(), f2.result()]

    statuses = {status for status, _views in results}
    views_values = {views for _status, views in results}
    assert len(fake_client.calls) == 1
    assert statuses <= {"refreshed", "fresh"}
    assert len(views_values) == 1 and None not in views_values

    with db_session_factory() as db:
        channels = list(
            db.execute(
                select(YouTubeChannel).where(YouTubeChannel.channel_key == "gamecut-main")
            )
            .scalars()
            .all()
        )
        assert len(channels) == 1
        page = list_channel_snapshots(db, "gamecut-main")
        assert page is not None and page.total == 1


def test_concurrent_refresh_of_existing_expired_channel_coalesces(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    """Concurrent refreshes of an already-existing expired channel must perform one fetch."""
    settings = _configured_settings(test_settings, ttl_seconds=7200)
    fake_client = _FakeYouTubeClient(delay_seconds=0.1)
    initial_now = datetime(2026, 12, 28, 10, 0, 0, tzinfo=timezone.utc)

    with db_session_factory() as db:
        seed = get_youtube_analytics_bundle(
            db,
            settings,
            scope="gamecut",
            period_days=28,
            client_factory=lambda _s: fake_client,
            now_fn=lambda: initial_now,
        )
        assert seed.cache_status == "refreshed"
        assert len(fake_client.calls) == 1

    expired_now = initial_now + timedelta(hours=3)
    barrier = threading.Barrier(2)

    def _run_refresh() -> tuple[str, int | None]:
        with db_session_factory() as db:
            barrier.wait(timeout=5)
            bundle = get_youtube_analytics_bundle(
                db,
                settings,
                scope="gamecut",
                period_days=28,
                client_factory=lambda _s: fake_client,
                now_fn=lambda: expired_now,
            )
            views = bundle.channels[0].metrics.views if bundle.channels[0].metrics else None
            return bundle.cache_status, views

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_run_refresh)
        f2 = pool.submit(_run_refresh)
        results = [f1.result(), f2.result()]

    assert len(fake_client.calls) == 2
    assert {status for status, _views in results} <= {"refreshed", "fresh"}
    assert len({views for _status, views in results}) == 1
    with db_session_factory() as db:
        page = list_channel_snapshots(db, "gamecut-main")
        assert page is not None and page.total == 2


def test_sync_channel_row_does_not_swallow_unrelated_integrity_error(
    db_session_factory: sessionmaker[Session],
) -> None:
    """A duplicate youtube_channel_id under a different channel_key must still raise."""
    with db_session_factory() as db:
        _sync_channel_row(
            db,
            {
                "channel_key": "existing-ch",
                "service_scope": "gamecut",
                "channel_id": "UC_SHARED_UNIQUE",
                "label": "Existing Channel",
            },
        )
        with pytest.raises(IntegrityError):
            _sync_channel_row(
                db,
                {
                    "channel_key": "conflicting-ch",
                    "service_scope": "codeacademy",
                    "channel_id": "UC_SHARED_UNIQUE",
                    "label": "Conflicting Channel",
                },
            )


def test_http_error_classification() -> None:
    auth_err = _classify_http_error(
        400, json.dumps({"error": "invalid_grant", "error_description": "Token expired"}), "OAuth"
    )
    assert isinstance(auth_err, YouTubeAuthError)
    assert auth_err.code == "auth_expired"

    quota_err = _classify_http_error(
        403,
        json.dumps({"error": {"message": "Quota exceeded", "errors": [{"reason": "quotaExceeded"}]}}),
        "Reports",
    )
    assert isinstance(quota_err, YouTubeQuotaError)
    assert quota_err.code == "quota_exceeded"

    perm_err = _classify_http_error(
        403,
        json.dumps(
            {
                "error": {
                    "message": "Insufficient permission",
                    "errors": [{"reason": "insufficientPermissions"}],
                }
            }
        ),
        "Reports",
    )
    assert isinstance(perm_err, YouTubePermissionError)
    assert perm_err.code == "permission_denied"
