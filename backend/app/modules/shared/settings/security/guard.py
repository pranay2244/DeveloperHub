"""Central request security guard, Host/Origin validation, and external-bind protection."""

from __future__ import annotations

import ipaddress
import re
from collections.abc import Generator
from contextlib import contextmanager
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from starlette.datastructures import MutableHeaders
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.types import ASGIApp

from app.core.config import Settings
from app.db.session import get_db
from app.modules.shared.settings.models.auth import (
    SESSION_ABSOLUTE_TIMEOUT_SECONDS,
    SettingsSession,
)

from .actor import SettingsActor, require_human_admin_actor
from .exceptions import (
    SettingsAuthRequiredError,
    SettingsInvalidHostError,
    SettingsInvalidOriginError,
    SettingsSecurityError,
    UnsafeExternalBindError,
)
from .service import validate_session, verify_csrf_token

CSRF_HEADER_NAME = "X-CSRF-Token"
MUTATING_METHODS: frozenset[str] = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# Exact (method, path-relative-to-/api/settings) allowlist for unauthenticated endpoints.
# POST /auth/setup and POST /auth/login still enforce Host + Origin/Referer validation.
UNAUTHENTICATED_SETTINGS_ROUTES: frozenset[tuple[str, str]] = frozenset(
    {
        ("GET", "/auth/status"),
        ("POST", "/auth/setup"),
        ("POST", "/auth/login"),
    }
)

_HOST_FORBIDDEN_CHARS = re.compile(r"[\s@/\\?#,\x00-\x1f\x7f]")
_HOSTNAME_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def apply_security_headers(headers: MutableHeaders) -> None:
    """Apply strict security headers to all Settings responses (including errors)."""
    headers["Cache-Control"] = "no-store"
    headers["X-Content-Type-Options"] = "nosniff"
    headers["Referrer-Policy"] = "no-referrer"


def is_loopback_host(host: str) -> bool:
    """Return True only when ``host`` unambiguously represents a loopback bind address."""
    cleaned = (host or "").strip().lower()
    if not cleaned:
        return False
    if cleaned.startswith("[") and cleaned.endswith("]"):
        cleaned = cleaned[1:-1]
    if cleaned == "localhost":
        return True
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        return False
    if addr.is_loopback:
        return True
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        return addr.ipv4_mapped.is_loopback
    return False


def validate_external_bind_safety(settings: Settings) -> None:
    """Refuse startup on non-loopback bind unless passphrase and TLS proxy are configured."""
    if is_loopback_host(settings.host):
        return

    passphrase = settings.settings_admin_passphrase.strip()
    problems: list[str] = []
    if not passphrase:
        problems.append("SETTINGS_ADMIN_PASSPHRASE must be set")
    elif len(passphrase) < settings.settings_min_passphrase_length:
        problems.append(
            f"SETTINGS_ADMIN_PASSPHRASE must be at least {settings.settings_min_passphrase_length} characters"
        )
    if not settings.settings_tls_proxy_enabled:
        problems.append("SETTINGS_TLS_PROXY_ENABLED=true must be configured behind HTTPS/TLS")

    if problems:
        detail = "; ".join(problems)
        raise UnsafeExternalBindError(
            f"Refusing unsafe external bind on HOST={settings.host!r}: {detail}."
        )


def normalize_host_header(raw_host: str | None) -> str | None:
    """Strictly parse and normalize an HTTP ``Host`` header value."""
    if not isinstance(raw_host, str):
        return None
    candidate = raw_host.strip().lower()
    if not candidate or _HOST_FORBIDDEN_CHARS.search(candidate):
        return None

    host_part: str
    port_part: str | None = None

    if candidate.startswith("["):
        close_idx = candidate.find("]")
        if close_idx == -1:
            return None
        ipv6_inner = candidate[1:close_idx]
        try:
            ipaddress.IPv6Address(ipv6_inner)
        except ValueError:
            return None
        remainder = candidate[close_idx + 1 :]
        if remainder:
            if not remainder.startswith(":"):
                return None
            port_part = remainder[1:]
        host_part = f"[{ipv6_inner}]"
    else:
        if candidate.count(":") > 1:
            return None
        if ":" in candidate:
            host_part, port_part = candidate.split(":", 1)
        else:
            host_part = candidate
        if not host_part:
            return None
        try:
            ipaddress.IPv4Address(host_part)
        except ValueError:
            labels = host_part.split(".")
            if len(host_part) > 253 or any(not _HOSTNAME_LABEL_RE.fullmatch(lbl) for lbl in labels):
                return None

    if port_part is not None:
        if not port_part.isdigit():
            return None
        port_num = int(port_part)
        if port_num < 1 or port_num > 65535:
            return None
        return f"{host_part}:{port_num}"
    return host_part


def validate_host_header(request: Request, settings: Settings) -> str:
    """Enforce exact Host header allowlist matching (no wildcards, no suffix matches)."""
    host_headers = request.headers.getlist("host")
    if len(host_headers) != 1:
        raise SettingsInvalidHostError("A single valid Host header is required.")
    normalized = normalize_host_header(host_headers[0])
    if normalized is None:
        raise SettingsInvalidHostError("Malformed Host header.")
    if normalized not in settings.effective_settings_allowed_hosts:
        raise SettingsInvalidHostError("Request Host is not allowed for Settings access.")
    return normalized


def normalize_origin(raw_origin: str | None) -> str | None:
    """Strictly parse and normalize an HTTP ``Origin`` header (``scheme://host[:port]``)."""
    if not isinstance(raw_origin, str):
        return None
    candidate = raw_origin.strip()
    if not candidate or candidate.lower() == "null":
        return None
    if any(ch.isspace() for ch in candidate) or "*" in candidate:
        return None
    parsed = urlparse(candidate)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return None
    if not parsed.netloc or parsed.username is not None or parsed.password is not None:
        return None
    if parsed.path not in ("", "/") or parsed.params or parsed.query or parsed.fragment:
        return None
    normalized_host = normalize_host_header(parsed.netloc)
    if normalized_host is None:
        return None
    return f"{scheme}://{normalized_host}"


def extract_origin_from_referer(raw_referer: str | None) -> str | None:
    """Extract and normalize ``scheme://host[:port]`` from a full ``Referer`` URL."""
    if not isinstance(raw_referer, str):
        return None
    candidate = raw_referer.strip()
    if not candidate or any(ch.isspace() for ch in candidate):
        return None
    parsed = urlparse(candidate)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return None
    if not parsed.netloc or parsed.username is not None or parsed.password is not None:
        return None
    normalized_host = normalize_host_header(parsed.netloc)
    if normalized_host is None:
        return None
    return f"{scheme}://{normalized_host}"


def validate_origin_or_referer(request: Request, settings: Settings) -> str:
    """Validate Origin (or Referer when Origin is absent) on mutating Settings requests."""
    allowed_origins = settings.effective_settings_allowed_origins

    origin_headers = request.headers.getlist("origin")
    if origin_headers:
        if len(origin_headers) != 1:
            raise SettingsInvalidOriginError("Multiple Origin headers are not permitted.")
        normalized_origin = normalize_origin(origin_headers[0])
        if normalized_origin is None or normalized_origin not in allowed_origins:
            raise SettingsInvalidOriginError("Request Origin is not allowed for Settings mutations.")
        return normalized_origin

    referer_headers = request.headers.getlist("referer")
    if referer_headers:
        if len(referer_headers) != 1:
            raise SettingsInvalidOriginError("Multiple Referer headers are not permitted.")
        derived_origin = extract_origin_from_referer(referer_headers[0])
        if derived_origin is None or derived_origin not in allowed_origins:
            raise SettingsInvalidOriginError(
                "Request Referer is not allowed for Settings mutations."
            )
        return derived_origin

    raise SettingsInvalidOriginError(
        "Missing Origin or Referer header for state-changing Settings request."
    )


def should_use_secure_cookie(request: Request, settings: Settings) -> bool:
    """Set the cookie Secure flag when HTTPS is active or a TLS proxy is configured."""
    if request.url.scheme.lower() == "https":
        return True
    if settings.settings_tls_proxy_enabled:
        return True
    return False


def settings_cookie_path(settings: Settings) -> str:
    return f"{settings.api_prefix.rstrip('/')}/settings"


def set_session_cookie(
    response: Response,
    request: Request,
    settings: Settings,
    raw_session_token: str,
) -> None:
    """Attach the HttpOnly, SameSite=Lax session cookie scoped to /api/settings."""
    response.set_cookie(
        key=settings.settings_session_cookie_name,
        value=raw_session_token,
        max_age=SESSION_ABSOLUTE_TIMEOUT_SECONDS,
        path=settings_cookie_path(settings),
        httponly=True,
        samesite="lax",
        secure=should_use_secure_cookie(request, settings),
    )


def clear_session_cookie(
    response: Response,
    request: Request,
    settings: Settings,
) -> None:
    """Expire the Settings session cookie using matching path and security attributes."""
    response.delete_cookie(
        key=settings.settings_session_cookie_name,
        path=settings_cookie_path(settings),
        httponly=True,
        samesite="lax",
        secure=should_use_secure_cookie(request, settings),
    )


def _settings_error_response(exc: SettingsSecurityError) -> JSONResponse:
    response = JSONResponse(
        status_code=exc.status_code,
        content={
            "detail": exc.message,
            "code": exc.code,
        },
    )
    apply_security_headers(response.headers)
    return response


@contextmanager
def _open_request_db(app: FastAPI) -> Generator[Session, None, None]:
    """Open a DB session respecting FastAPI dependency overrides (for isolated tests)."""
    db_dep = app.dependency_overrides.get(get_db, get_db)
    db_gen = db_dep()
    db = next(db_gen)
    try:
        yield db
    finally:
        try:
            next(db_gen)
        except StopIteration:
            pass


def _settings_relative_path(path: str, settings: Settings) -> str | None:
    prefix = f"{settings.api_prefix.rstrip('/')}/settings"
    if path == prefix:
        return "/"
    if path.startswith(f"{prefix}/"):
        return path[len(prefix) :]
    return None


class SettingsSecurityMiddleware(BaseHTTPMiddleware):
    """Enforce Host, Origin/Referer, session auth, CSRF, and headers on /api/settings/*."""

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        super().__init__(app)
        self._settings = settings

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        rel_path = _settings_relative_path(request.url.path, self._settings)
        if rel_path is None:
            return await call_next(request)

        # Allow CORS preflight requests through so CORSMiddleware responds cleanly.
        if request.method == "OPTIONS":
            response = await call_next(request)
            apply_security_headers(response.headers)
            return response

        try:
            validate_host_header(request, self._settings)

            if request.method in MUTATING_METHODS:
                validate_origin_or_referer(request, self._settings)

            is_public_route = (request.method, rel_path) in UNAUTHENTICATED_SETTINGS_ROUTES
            if not is_public_route:
                raw_cookie = request.cookies.get(self._settings.settings_session_cookie_name)
                fastapi_app: FastAPI = request.app
                with _open_request_db(fastapi_app) as db:
                    session, actor = validate_session(db, self._settings, raw_cookie, touch=True)
                    if request.method in MUTATING_METHODS:
                        verify_csrf_token(session, request.headers.get(CSRF_HEADER_NAME))
                    session_id = session.id
                    session_uid = session.session_uid
                request.state.settings_session_id = session_id
                request.state.settings_session_uid = session_uid
                request.state.settings_actor = actor
        except SettingsSecurityError as exc:
            return _settings_error_response(exc)

        response = await call_next(request)
        apply_security_headers(response.headers)
        return response


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def require_settings_actor(request: Request) -> SettingsActor:
    """Reusable FastAPI dependency returning the authenticated SettingsActor."""
    actor: SettingsActor | None = getattr(request.state, "settings_actor", None)
    if actor is None:
        raise SettingsAuthRequiredError("Authentication required for Settings access.")
    return actor


def require_human_admin(
    actor: SettingsActor = Depends(require_settings_actor),
) -> SettingsActor:
    """Reusable dependency enforcing human-admin authorization on sensitive mutations."""
    return require_human_admin_actor(actor)


def require_settings_session(
    request: Request,
    db: Session = Depends(get_db),
    actor: SettingsActor = Depends(require_settings_actor),
) -> SettingsSession:
    """Load the active SettingsSession inside the current request DB session."""
    if actor.session_id is None:
        raise SettingsAuthRequiredError("Authentication required for Settings access.")
    session = db.get(SettingsSession, actor.session_id)
    if session is None or session.revoked_at is not None:
        raise SettingsAuthRequiredError("Invalid or revoked Settings session.")
    return session
