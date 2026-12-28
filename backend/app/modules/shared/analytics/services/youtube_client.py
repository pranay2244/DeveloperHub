from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Protocol

OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"
YOUTUBE_DATA_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"
YOUTUBE_ANALYTICS_REPORTS_URL = "https://youtubeanalytics.googleapis.com/v2/reports"

REQUESTED_ANALYTICS_METRICS = (
    "views",
    "estimatedMinutesWatched",
    "averageViewDuration",
    "subscribersGained",
    "subscribersLost",
)


class YouTubeApiError(Exception):
    """Base error raised by the YouTube Analytics client with a stable error code."""

    def __init__(self, code: str, message: str, *, status_code: int = 502) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class YouTubeConfigError(YouTubeApiError):
    def __init__(self, message: str, *, code: str = "not_configured") -> None:
        super().__init__(code, message, status_code=503)


class YouTubeAuthError(YouTubeApiError):
    def __init__(self, message: str) -> None:
        super().__init__("auth_expired", message, status_code=401)


class YouTubePermissionError(YouTubeApiError):
    def __init__(self, message: str) -> None:
        super().__init__("permission_denied", message, status_code=403)


class YouTubeQuotaError(YouTubeApiError):
    def __init__(self, message: str) -> None:
        super().__init__("quota_exceeded", message, status_code=429)


class YouTubeUpstreamError(YouTubeApiError):
    def __init__(self, message: str) -> None:
        super().__init__("upstream_error", message, status_code=502)


@dataclass(frozen=True)
class YouTubeFetchResult:
    youtube_channel_id: str | None
    channel_title: str | None
    custom_url: str | None
    period_start: str
    period_end: str
    metrics: dict[str, Any]
    daily_series: list[dict[str, Any]] = field(default_factory=list)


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


def _classify_http_error(status: int, body_text: str, context: str) -> YouTubeApiError:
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
        pass

    if reason == "invalid_grant" or status == 401:
        return YouTubeAuthError(f"YouTube OAuth credentials expired or were revoked: {message}")
    if status == 429 or reason in (
        "quotaExceeded",
        "dailyLimitExceeded",
        "rateLimitExceeded",
        "userRateLimitExceeded",
    ):
        return YouTubeQuotaError(f"YouTube API quota exceeded: {message}")
    if status == 403 or reason in ("insufficientPermissions", "forbidden", "accessNotConfigured"):
        return YouTubePermissionError(f"YouTube API permission denied: {message}")
    return YouTubeUpstreamError(f"YouTube API error ({status}): {message}")


def _http_json_request(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    timeout: float = 15.0,
    context: str = "YouTube API request",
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
        raise _classify_http_error(exc.code, body, context) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise YouTubeUpstreamError(f"{context} failed due to a network error: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise YouTubeUpstreamError(f"{context} returned invalid JSON.") from exc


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


class GoogleYouTubeApiClient:
    """Real Google OAuth + YouTube Data API v3 + YouTube Analytics API client."""

    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        timeout_seconds: float = 15.0,
    ) -> None:
        self._client_id = client_id.strip()
        self._client_secret = client_secret.strip()
        self._timeout = timeout_seconds

    def _exchange_refresh_token(self, refresh_token: str) -> str:
        if not self._client_id or not self._client_secret:
            raise YouTubeConfigError(
                "Missing YOUTUBE_OAUTH_CLIENT_ID or YOUTUBE_OAUTH_CLIENT_SECRET.",
                code="missing_credentials",
            )
        if not refresh_token.strip():
            raise YouTubeConfigError(
                "Missing OAuth refresh token for the requested channel.",
                code="missing_credentials",
            )
        form = urllib.parse.urlencode(
            {
                "client_id": self._client_id,
                "client_secret": self._client_secret,
                "refresh_token": refresh_token.strip(),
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
        )
        access_token = payload.get("access_token")
        if not isinstance(access_token, str) or not access_token.strip():
            raise YouTubeAuthError("OAuth token refresh did not return an access token.")
        return access_token.strip()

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
