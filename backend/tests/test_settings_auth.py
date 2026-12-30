"""Focused tests for Phase 9.3 Settings authentication and request security guard."""

from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.session import get_db
from app.main import create_app
from app.modules.shared.settings.models.auth import (
    SESSION_ABSOLUTE_TIMEOUT_SECONDS,
    SESSION_IDLE_TIMEOUT_SECONDS,
    SettingsAuthConfig,
    SettingsSession,
)
from app.modules.shared.settings.security import (
    CSRF_HEADER_NAME,
    ActorType,
    SettingsActor,
    SettingsActorForbiddenError,
    SettingsAuthRequiredError,
    UnsafeExternalBindError,
    hash_passphrase,
    require_human_admin,
    require_human_admin_actor,
    sha256_hex,
    validate_external_bind_safety,
    validate_session,
    verify_passphrase,
)

ORIGIN_HEADER = {"Origin": "http://testserver"}
STRONG_PASSPHRASE = "Correct-Horse-Battery-Staple-42!"
ENV_PASSPHRASE = "Env-Override-Passphrase-99!"


def _make_test_app(
    settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> tuple[TestClient, object]:
    application = create_app(settings)

    def _override_get_db() -> Generator[Session, None, None]:
        db = db_session_factory()
        try:
            yield db
        finally:
            db.close()

    application.dependency_overrides[get_db] = _override_get_db

    # Register a dummy protected Settings mutation route to verify default-deny enforcement.
    @application.post(f"{settings.api_prefix}/settings/protected-probe")
    def _protected_probe(
        actor: SettingsActor = Depends(require_human_admin),
    ) -> dict[str, str]:
        return {"actor_type": actor.actor_type.value, "auth_source": actor.auth_source}

    return TestClient(application), application


def _settings_with(base: Settings, **overrides: object) -> Settings:
    return base.model_copy(update=overrides)


def _assert_security_headers(response) -> None:
    assert response.headers.get("cache-control") == "no-store"
    assert response.headers.get("x-content-type-options") == "nosniff"
    assert response.headers.get("referrer-policy") == "no-referrer"


def test_passphrase_scrypt_hash_and_verify() -> None:
    encoded, alg = hash_passphrase(STRONG_PASSPHRASE)
    assert alg == "scrypt"
    assert encoded.startswith("scrypt$")
    assert STRONG_PASSPHRASE not in encoded
    assert verify_passphrase(STRONG_PASSPHRASE, encoded) is True
    assert verify_passphrase("wrong-passphrase", encoded) is False
    assert verify_passphrase(STRONG_PASSPHRASE, "malformed-hash") is False

    # Same passphrase hashes with distinct random salts.
    encoded_2, _ = hash_passphrase(STRONG_PASSPHRASE)
    assert encoded != encoded_2


def test_first_run_setup_duplicate_prevention_login_cookie_flags_and_logout(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    test_client, _ = _make_test_app(test_settings, db_session_factory)
    with test_client:
        # Safe unauthenticated status shows setup required.
        status_resp = test_client.get("/api/settings/auth/status")
        assert status_resp.status_code == 200
        _assert_security_headers(status_resp)
        assert status_resp.json()["authenticated"] is False
        assert status_resp.json()["setup_required"] is True
        assert status_resp.json()["is_claimed"] is False

        # Login before setup fails closed.
        pre_login = test_client.post(
            "/api/settings/auth/login",
            json={"passphrase": STRONG_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert pre_login.status_code == 403
        _assert_security_headers(pre_login)

        # Weak passphrase rejected on setup.
        weak_setup = test_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": "short"},
            headers=ORIGIN_HEADER,
        )
        assert weak_setup.status_code == 400
        _assert_security_headers(weak_setup)

        # First-run setup succeeds and issues HttpOnly, SameSite=Lax cookie scoped to /api/settings.
        setup_resp = test_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": STRONG_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert setup_resp.status_code == 201
        _assert_security_headers(setup_resp)
        body = setup_resp.json()
        assert body["authenticated"] is True
        assert body["auth_source"] == "db_passphrase"
        assert body["actor_type"] == "human_admin"
        csrf_token = body["csrf_token"]
        assert csrf_token
        # Raw session token must never appear in the JSON body.
        raw_cookie = setup_resp.cookies.get(test_settings.settings_session_cookie_name)
        assert raw_cookie
        assert raw_cookie not in setup_resp.text

        set_cookie_hdr = setup_resp.headers.get("set-cookie", "").lower()
        assert "httponly" in set_cookie_hdr
        assert "samesite=lax" in set_cookie_hdr
        assert "path=/api/settings" in set_cookie_hdr

        # Verify DB stores only SHA-256 hash of session token and scrypt hash of passphrase.
        with db_session_factory() as db:
            cfg = db.get(SettingsAuthConfig, 1)
            assert cfg is not None
            assert cfg.is_claimed is True
            assert cfg.password_hash is not None
            assert STRONG_PASSPHRASE not in cfg.password_hash
            assert cfg.hash_algorithm == "scrypt"

            sess = db.scalar(select(SettingsSession))
            assert sess is not None
            assert sess.token_hash == sha256_hex(raw_cookie)
            assert raw_cookie not in sess.token_hash
            assert sess.csrf_token_hash == sha256_hex(csrf_token)

        # Duplicate setup is permanently blocked.
        dup_setup = test_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": "Another-Long-Passphrase-99!"},
            headers=ORIGIN_HEADER,
        )
        assert dup_setup.status_code == 409
        _assert_security_headers(dup_setup)

        # Authenticated session endpoint works.
        sess_resp = test_client.get("/api/settings/auth/session")
        assert sess_resp.status_code == 200
        _assert_security_headers(sess_resp)
        assert sess_resp.json()["authenticated"] is True

        # Protected mutation fails without CSRF token, fails with wrong CSRF token, succeeds with valid CSRF.
        no_csrf = test_client.post("/api/settings/protected-probe", headers=ORIGIN_HEADER)
        assert no_csrf.status_code == 403
        _assert_security_headers(no_csrf)

        bad_csrf = test_client.post(
            "/api/settings/protected-probe",
            headers={**ORIGIN_HEADER, CSRF_HEADER_NAME: "wrong-csrf-token"},
        )
        assert bad_csrf.status_code == 403
        _assert_security_headers(bad_csrf)

        ok_probe = test_client.post(
            "/api/settings/protected-probe",
            headers={**ORIGIN_HEADER, CSRF_HEADER_NAME: csrf_token},
        )
        assert ok_probe.status_code == 200
        assert ok_probe.json()["actor_type"] == "human_admin"

        # CSRF rotation invalidates old token and enables new token.
        rotated_resp = test_client.get("/api/settings/auth/csrf")
        assert rotated_resp.status_code == 200
        new_csrf = rotated_resp.json()["csrf_token"]
        assert new_csrf != csrf_token
        old_csrf_attempt = test_client.post(
            "/api/settings/protected-probe",
            headers={**ORIGIN_HEADER, CSRF_HEADER_NAME: csrf_token},
        )
        assert old_csrf_attempt.status_code == 403

        # Manual logout revokes session server-side and clears cookie.
        logout_resp = test_client.post(
            "/api/settings/auth/logout",
            headers={**ORIGIN_HEADER, CSRF_HEADER_NAME: new_csrf},
        )
        assert logout_resp.status_code == 200
        _assert_security_headers(logout_resp)
        assert logout_resp.json()["revocation_reason"] == "manual_logout"

        # Replaying the revoked raw session cookie is rejected with 401.
        test_client.cookies.set(
            test_settings.settings_session_cookie_name,
            raw_cookie,
            domain="testserver",
            path="/api/settings",
        )
        replay = test_client.get("/api/settings/auth/session")
        assert replay.status_code == 401
        _assert_security_headers(replay)

        # Wrong passphrase rejected; correct passphrase succeeds.
        bad_login = test_client.post(
            "/api/settings/auth/login",
            json={"passphrase": "incorrect-passphrase-attempt"},
            headers=ORIGIN_HEADER,
        )
        assert bad_login.status_code == 401
        _assert_security_headers(bad_login)

        good_login = test_client.post(
            "/api/settings/auth/login",
            json={"passphrase": STRONG_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert good_login.status_code == 200
        login_csrf = good_login.json()["csrf_token"]

        # Manual lock revokes session with manual_lock reason.
        lock_resp = test_client.post(
            "/api/settings/auth/lock",
            headers={**ORIGIN_HEADER, CSRF_HEADER_NAME: login_csrf},
        )
        assert lock_resp.status_code == 200
        assert lock_resp.json()["revocation_reason"] == "manual_lock"


def test_env_passphrase_override_takes_precedence_over_db_hash(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    # Seed claimed DB passphrase first.
    plain_client, _ = _make_test_app(test_settings, db_session_factory)
    with plain_client:
        resp = plain_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": STRONG_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert resp.status_code == 201

    # Now restart app with SETTINGS_ADMIN_PASSPHRASE env override.
    override_settings = _settings_with(test_settings, settings_admin_passphrase=ENV_PASSPHRASE)
    override_client, _ = _make_test_app(override_settings, db_session_factory)
    with override_client:
        st = override_client.get("/api/settings/auth/status").json()
        assert st["env_override_active"] is True
        assert st["setup_required"] is False

        # Setup blocked when env override is configured.
        blocked_setup = override_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": "Another-Long-Passphrase-99!"},
            headers=ORIGIN_HEADER,
        )
        assert blocked_setup.status_code == 409

        # Old DB passphrase MUST be rejected while env override is active.
        db_pw_attempt = override_client.post(
            "/api/settings/auth/login",
            json={"passphrase": STRONG_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert db_pw_attempt.status_code == 401

        # Env override passphrase succeeds.
        env_login = override_client.post(
            "/api/settings/auth/login",
            json={"passphrase": ENV_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert env_login.status_code == 200
        assert env_login.json()["auth_source"] == "env_override"


def test_login_lockout_after_repeated_failures(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    strict = _settings_with(
        test_settings,
        settings_lockout_max_attempts=3,
        settings_lockout_seconds=300,
    )
    test_client, _ = _make_test_app(strict, db_session_factory)
    with test_client:
        assert (
            test_client.post(
                "/api/settings/auth/setup",
                json={"passphrase": STRONG_PASSPHRASE},
                headers=ORIGIN_HEADER,
            ).status_code
            == 201
        )
        for _ in range(3):
            r = test_client.post(
                "/api/settings/auth/login",
                json={"passphrase": "wrong-attempt-password"},
                headers=ORIGIN_HEADER,
            )
            assert r.status_code == 401

        locked = test_client.post(
            "/api/settings/auth/login",
            json={"passphrase": STRONG_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert locked.status_code == 429
        _assert_security_headers(locked)


def test_session_idle_and_absolute_timeouts(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    assert SESSION_IDLE_TIMEOUT_SECONDS == 7200
    assert SESSION_ABSOLUTE_TIMEOUT_SECONDS == 43200

    base_time = datetime(2026, 12, 30, 10, 0, 0, tzinfo=timezone.utc)
    from app.modules.shared.settings.security.service import setup_admin

    with db_session_factory() as db:
        bundle = setup_admin(db, test_settings, STRONG_PASSPHRASE, now=base_time)
        raw_token = bundle.raw_session_token

        # Activity at +1h50m succeeds and slides idle expiry forward.
        sess, actor = validate_session(
            db,
            test_settings,
            raw_token,
            now=base_time + timedelta(hours=1, minutes=50),
        )
        assert actor.is_human_admin is True
        expected_idle = base_time + timedelta(hours=3, minutes=50)
        assert sess.idle_expires_at.replace(tzinfo=timezone.utc) == expected_idle

        # Past idle expiry (+4h without activity since +1h50m) fails and revokes with idle_timeout.
        with pytest.raises(SettingsAuthRequiredError):
            validate_session(
                db,
                test_settings,
                raw_token,
                now=base_time + timedelta(hours=4),
            )
        db.refresh(sess)
        assert sess.revoked_at is not None
        assert sess.revocation_reason == "idle_timeout"

        # Separate session kept alive still hits the 12-hour absolute ceiling.
        from app.modules.shared.settings.security.service import login

        b2 = login(db, test_settings, STRONG_PASSPHRASE, now=base_time)
        # Keep extending every hour until hour 11.
        for hour in range(1, 12):
            validate_session(db, test_settings, b2.raw_session_token, now=base_time + timedelta(hours=hour))

        # At hour 12, absolute timeout MUST reject even though idle timer was recently refreshed.
        with pytest.raises(SettingsAuthRequiredError):
            validate_session(
                db,
                test_settings,
                b2.raw_session_token,
                now=base_time + timedelta(hours=12),
            )
        s2 = db.get(SettingsSession, b2.session.id)
        assert s2 is not None
        assert s2.revocation_reason == "absolute_timeout"


def test_secure_cookie_flag_when_tls_proxy_enabled(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    tls_settings = _settings_with(test_settings, settings_tls_proxy_enabled=True)
    test_client, _ = _make_test_app(tls_settings, db_session_factory)
    with test_client:
        resp = test_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": STRONG_PASSPHRASE},
            headers=ORIGIN_HEADER,
        )
        assert resp.status_code == 201
        set_cookie_hdr = resp.headers.get("set-cookie", "").lower()
        assert "secure" in set_cookie_hdr
        assert "httponly" in set_cookie_hdr
        assert "samesite=lax" in set_cookie_hdr


def test_host_allowlist_and_localhost_non_interchangeability(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    strict_host = _settings_with(test_settings, settings_allowed_hosts="127.0.0.1:8000")
    test_client, _ = _make_test_app(strict_host, db_session_factory)
    with test_client:
        ok = test_client.get(
            "/api/settings/auth/status",
            headers={"Host": "127.0.0.1:8000"},
        )
        assert ok.status_code == 200
        _assert_security_headers(ok)

        for bad_host in (
            "localhost:8000",  # NOT interchangeable with 127.0.0.1
            "127.0.0.1:9999",
            "evil.example",
            "127.0.0.1:8000.evil.example",
            "user@127.0.0.1:8000",
        ):
            resp = test_client.get("/api/settings/auth/status", headers={"Host": bad_host})
            assert resp.status_code == 400, f"expected 400 for Host={bad_host!r}"
            _assert_security_headers(resp)


def test_origin_and_referer_validation_on_mutations(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    strict_origin = _settings_with(
        test_settings,
        settings_allowed_origins="http://127.0.0.1:5173",
    )
    test_client, _ = _make_test_app(strict_origin, db_session_factory)
    with test_client:
        # Missing both Origin and Referer rejected.
        missing = test_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": STRONG_PASSPHRASE},
        )
        assert missing.status_code == 403
        _assert_security_headers(missing)

        # Malformed / unexpected / null origins rejected even with valid Referer.
        for bad_origin in (
            "null",
            "http://evil.example",
            "http://localhost:5173",
            "http://127.0.0.1:5173/extra-path",
            "javascript:alert(1)",
        ):
            r = test_client.post(
                "/api/settings/auth/setup",
                json={"passphrase": STRONG_PASSPHRASE},
                headers={
                    "Origin": bad_origin,
                    "Referer": "http://127.0.0.1:5173/settings",
                },
            )
            assert r.status_code == 403, f"expected 403 for Origin={bad_origin!r}"
            _assert_security_headers(r)

        # Unexpected Referer without Origin rejected.
        bad_ref = test_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": STRONG_PASSPHRASE},
            headers={"Referer": "https://evil.example/page"},
        )
        assert bad_ref.status_code == 403

        # Valid Referer without Origin accepted.
        ok_ref = test_client.post(
            "/api/settings/auth/setup",
            json={"passphrase": STRONG_PASSPHRASE},
            headers={"Referer": "http://127.0.0.1:5173/settings"},
        )
        assert ok_ref.status_code == 201


def test_unauthenticated_and_future_protected_settings_routes(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    test_client, _ = _make_test_app(test_settings, db_session_factory)
    with test_client:
        # Missing/invalid sessions fail closed on all non-allowlisted /api/settings/* paths.
        assert test_client.get("/api/settings/auth/session").status_code == 401
        assert test_client.get("/api/settings/auth/csrf").status_code == 401
        assert test_client.get("/api/settings/future-endpoint").status_code == 401
        assert (
            test_client.post(
                "/api/settings/protected-probe",
                headers=ORIGIN_HEADER,
            ).status_code
            == 401
        )
        assert (
            test_client.delete(
                "/api/settings/credentials/1",
                headers=ORIGIN_HEADER,
            ).status_code
            == 401
        )
        test_client.cookies.set(
            test_settings.settings_session_cookie_name,
            "bogus-session-token",
            domain="testserver",
            path="/api/settings",
        )
        assert test_client.get("/api/settings/auth/session").status_code == 401

        # Existing non-Settings API routes remain unaffected.
        health = test_client.get("/api/health")
        assert health.status_code == 200
        assert health.json().get("status") == "ok"


def test_human_admin_actor_policy_rejects_automated_actors() -> None:
    for non_human in (
        ActorType.SYSTEM,
        ActorType.WORKER,
        ActorType.AI_AGENT,
        ActorType.ENV_IMPORT,
    ):
        actor = SettingsActor(actor_type=non_human, session_id=None, auth_source="internal")
        with pytest.raises(SettingsActorForbiddenError):
            require_human_admin_actor(actor)

    with pytest.raises(SettingsActorForbiddenError):
        require_human_admin_actor(None)

    # Human admin without valid session_id is also rejected.
    with pytest.raises(SettingsActorForbiddenError):
        require_human_admin_actor(
            SettingsActor(actor_type=ActorType.HUMAN_ADMIN, session_id=None)
        )

    valid = SettingsActor(
        actor_type=ActorType.HUMAN_ADMIN,
        session_id=1,
        session_uid="sess-1",
        auth_source="db_passphrase",
    )
    assert require_human_admin_actor(valid) is valid


def test_external_bind_refusal_at_startup(test_settings: Settings) -> None:
    # Loopback hosts succeed without passphrase or TLS proxy.
    for loopback in ("127.0.0.1", "localhost", "::1"):
        cfg = _settings_with(test_settings, host=loopback)
        validate_external_bind_safety(cfg)

    # Non-loopback without passphrase and TLS proxy fails closed.
    for external in ("0.0.0.0", "::", "192.168.1.50"):
        unsafe = _settings_with(
            test_settings,
            host=external,
            settings_admin_passphrase="",
            settings_tls_proxy_enabled=False,
        )
        with pytest.raises(UnsafeExternalBindError):
            create_app(unsafe)

        # Passphrase alone without TLS proxy fails closed.
        no_tls = _settings_with(
            test_settings,
            host=external,
            settings_admin_passphrase=ENV_PASSPHRASE,
            settings_tls_proxy_enabled=False,
        )
        with pytest.raises(UnsafeExternalBindError):
            create_app(no_tls)

        # TLS proxy alone without passphrase fails closed.
        no_pw = _settings_with(
            test_settings,
            host=external,
            settings_admin_passphrase="",
            settings_tls_proxy_enabled=True,
        )
        with pytest.raises(UnsafeExternalBindError):
            create_app(no_pw)

        # Both passphrase AND TLS proxy configured permits startup.
        safe = _settings_with(
            test_settings,
            host=external,
            settings_admin_passphrase=ENV_PASSPHRASE,
            settings_tls_proxy_enabled=True,
        )
        app = create_app(safe)
        assert app is not None
