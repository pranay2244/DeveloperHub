"""Settings admin authentication endpoints (Phase 9.3 scope only)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.session import get_db
from app.modules.shared.settings.models.auth import SettingsSession
from app.modules.shared.settings.security.actor import SettingsActor
from app.modules.shared.settings.security.exceptions import SettingsAuthRequiredError
from app.modules.shared.settings.security.guard import (
    clear_session_cookie,
    get_app_settings,
    require_human_admin,
    require_settings_session,
    set_session_cookie,
)
from app.modules.shared.settings.security.service import (
    get_auth_status,
    login,
    revoke_session,
    rotate_csrf_token,
    setup_admin,
    validate_session,
)

router = APIRouter(prefix="/auth", tags=["settings-auth"])


class PassphraseRequest(BaseModel):
    passphrase: str = Field(..., min_length=1, max_length=512)


class AuthStatusResponse(BaseModel):
    authenticated: bool
    setup_required: bool
    is_claimed: bool
    env_override_active: bool
    min_passphrase_length: int
    idle_timeout_seconds: int
    absolute_timeout_seconds: int
    session_uid: str | None = None
    auth_source: str | None = None
    actor_type: str | None = None
    idle_expires_at: str | None = None
    absolute_expires_at: str | None = None


class AuthSessionCreatedResponse(BaseModel):
    authenticated: bool
    session_uid: str
    auth_source: str
    actor_type: str
    csrf_token: str
    idle_expires_at: str
    absolute_expires_at: str


class CsrfTokenResponse(BaseModel):
    csrf_token: str


class AuthLogoutResponse(BaseModel):
    authenticated: bool
    revocation_reason: str


@router.get("/status", response_model=AuthStatusResponse)
def auth_status(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> AuthStatusResponse:
    """Return safe Settings authentication status without exposing secrets or hashes."""
    raw_cookie = request.cookies.get(settings.settings_session_cookie_name)
    session: SettingsSession | None = None
    actor: SettingsActor | None = None
    if raw_cookie:
        try:
            session, actor = validate_session(db, settings, raw_cookie, touch=False)
        except SettingsAuthRequiredError:
            session = None
            actor = None
    return AuthStatusResponse(**get_auth_status(db, settings, session=session, actor=actor))


@router.post("/setup", response_model=AuthSessionCreatedResponse, status_code=201)
def auth_setup(
    payload: PassphraseRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> AuthSessionCreatedResponse:
    """One-time first-run Settings admin passphrase claim (disabled once claimed or overridden)."""
    client_ip = request.client.host if request.client else None
    bundle = setup_admin(
        db,
        settings,
        payload.passphrase,
        user_agent=request.headers.get("user-agent"),
        client_ip=client_ip,
    )
    set_session_cookie(response, request, settings, bundle.raw_session_token)
    return AuthSessionCreatedResponse(
        authenticated=True,
        session_uid=bundle.session.session_uid,
        auth_source=bundle.actor.auth_source,
        actor_type=bundle.actor.actor_type.value,
        csrf_token=bundle.raw_csrf_token,
        idle_expires_at=bundle.session.idle_expires_at.isoformat(),
        absolute_expires_at=bundle.session.absolute_expires_at.isoformat(),
    )


@router.post("/login", response_model=AuthSessionCreatedResponse)
def auth_login(
    payload: PassphraseRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> AuthSessionCreatedResponse:
    """Verify the Settings admin passphrase and issue an HttpOnly session cookie."""
    client_ip = request.client.host if request.client else None
    bundle = login(
        db,
        settings,
        payload.passphrase,
        user_agent=request.headers.get("user-agent"),
        client_ip=client_ip,
    )
    set_session_cookie(response, request, settings, bundle.raw_session_token)
    return AuthSessionCreatedResponse(
        authenticated=True,
        session_uid=bundle.session.session_uid,
        auth_source=bundle.actor.auth_source,
        actor_type=bundle.actor.actor_type.value,
        csrf_token=bundle.raw_csrf_token,
        idle_expires_at=bundle.session.idle_expires_at.isoformat(),
        absolute_expires_at=bundle.session.absolute_expires_at.isoformat(),
    )


@router.get("/session", response_model=AuthStatusResponse)
def auth_current_session(
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    actor: SettingsActor = Depends(require_human_admin),
    session: SettingsSession = Depends(require_settings_session),
) -> AuthStatusResponse:
    """Return safe metadata for the currently authenticated admin session."""
    return AuthStatusResponse(**get_auth_status(db, settings, session=session, actor=actor))


@router.get("/csrf", response_model=CsrfTokenResponse)
def auth_rotate_csrf(
    db: Session = Depends(get_db),
    _actor: SettingsActor = Depends(require_human_admin),
    session: SettingsSession = Depends(require_settings_session),
) -> CsrfTokenResponse:
    """Mint and return a fresh session-bound CSRF token (persisting only its SHA-256 hash)."""
    return CsrfTokenResponse(csrf_token=rotate_csrf_token(db, session))


@router.post("/logout", response_model=AuthLogoutResponse)
def auth_logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    _actor: SettingsActor = Depends(require_human_admin),
    session: SettingsSession = Depends(require_settings_session),
) -> AuthLogoutResponse:
    """Sign out and revoke the active Settings session."""
    revoke_session(db, session, reason="manual_logout")
    clear_session_cookie(response, request, settings)
    return AuthLogoutResponse(authenticated=False, revocation_reason="manual_logout")


@router.post("/lock", response_model=AuthLogoutResponse)
def auth_lock(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
    _actor: SettingsActor = Depends(require_human_admin),
    session: SettingsSession = Depends(require_settings_session),
) -> AuthLogoutResponse:
    """Manually lock Settings and revoke the active admin session."""
    revoke_session(db, session, reason="manual_lock")
    clear_session_cookie(response, request, settings)
    return AuthLogoutResponse(authenticated=False, revocation_reason="manual_lock")
