"""Focused model and Alembic migration tests for Phase 9.2 Settings & Vault schema."""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.base import Base
from app.db.session import create_db_engine
from app.models import (
    AIProvider,
    AITaskRoute,
    AppSetting,
    IntegrationConnection,
    OAuthAuthorizationFlow,
    SettingsAuthConfig,
    SettingsSession,
    VaultAuditEvent,
    VaultCredential,
    YouTubeAnalyticsCache,
    YouTubeChannel,
    YouTubeVideoAnalyticsCache,
)
from app.modules.shared.settings.models import (
    SENSITIVE_AUTH_COLUMNS,
    SENSITIVE_OAUTH_FLOW_COLUMNS,
    SENSITIVE_VAULT_CREDENTIAL_COLUMNS,
    SESSION_ABSOLUTE_TIMEOUT_SECONDS,
    SESSION_IDLE_TIMEOUT_SECONDS,
)
from app.modules.shared.settings.vault.types import (
    AAD_VERSION,
    CIPHER_ALG_AES_256_GCM,
    ENVELOPE_VERSION,
    b64url_encode,
)
from tests.conftest import get_alembic_head_revision, make_alembic_config

PREVIOUS_MIGRATION_HEAD = "0010_youtube_video_analytics"
SETTINGS_MIGRATION_REVISION = "0011_settings_and_credential_vault"

EXPECTED_SETTINGS_TABLES: set[str] = {
    "settings_app_settings",
    "settings_vault_credentials",
    "settings_vault_audit_events",
    "settings_integration_connections",
    "settings_oauth_authorization_flows",
    "settings_ai_providers",
    "settings_ai_task_routes",
    "settings_auth_config",
    "settings_sessions",
}

YOUTUBE_CHANNEL_PHASE_9_2_COLUMNS: set[str] = {
    "connection_id",
    "refresh_token_cred_id",
    "display_label",
    "scopes",
    "last_health_check_at",
    "is_enabled",
    "is_default",
    "publishing_allowed",
}


def _sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _make_credential(
    *,
    credential_key: str = "youtube.oauth.refresh.primary",
    provider: str = "youtube",
    secret_kind: str = "oauth_refresh_token",
    status: str = "active",
    **overrides: object,
) -> VaultCredential:
    now = datetime.now(timezone.utc)
    if status == "revoked":
        envelope_defaults: dict[str, object] = {
            "nonce_b64": None,
            "ciphertext_b64": None,
            "tag_b64": None,
            "fingerprint_hmac": None,
            "revoked_at": now,
        }
    else:
        envelope_defaults = {
            "nonce_b64": b64url_encode(b"123456789012"),
            "ciphertext_b64": b64url_encode(b"encrypted-payload-bytes"),
            "tag_b64": b64url_encode(b"1234567890123456"),
            "fingerprint_hmac": _sha256_hex("fp-seed"),
            "revoked_at": None,
        }

    data: dict[str, object] = {
        "credential_uid": str(uuid4()),
        "credential_key": credential_key,
        "provider": provider,
        "secret_kind": secret_kind,
        "cipher_alg": CIPHER_ALG_AES_256_GCM,
        "key_id": "k1",
        "key_version": 1,
        "aad_version": AAD_VERSION,
        "envelope_version": ENVELOPE_VERSION,
        "status": status,
        **envelope_defaults,
    }
    data.update(overrides)
    return VaultCredential(**data)  # type: ignore[arg-type]


def _make_session(raw_token: str = "raw-session-token-never-stored") -> SettingsSession:
    now = datetime.now(timezone.utc)
    idle_exp, abs_exp = SettingsSession.default_expiry_timestamps(now)
    return SettingsSession(
        token_hash=_sha256_hex(raw_token),
        csrf_token_hash=_sha256_hex(f"csrf-{raw_token}"),
        created_at=now,
        last_activity_at=now,
        idle_expires_at=idle_exp,
        absolute_expires_at=abs_exp,
    )


def test_settings_models_registered_and_sensitive_columns_marked(
    migrated_engine: Engine,
) -> None:
    registered = set(Base.metadata.tables.keys())
    assert EXPECTED_SETTINGS_TABLES.issubset(registered)

    inspector = inspect(migrated_engine)
    db_tables = set(inspector.get_table_names())
    assert EXPECTED_SETTINGS_TABLES.issubset(db_tables)

    for col_name in SENSITIVE_VAULT_CREDENTIAL_COLUMNS:
        assert VaultCredential.__table__.c[col_name].info.get("sensitive") is True
    for col_name in SENSITIVE_OAUTH_FLOW_COLUMNS:
        assert OAuthAuthorizationFlow.__table__.c[col_name].info.get("sensitive") is True
    for col_name in SENSITIVE_AUTH_COLUMNS:
        if col_name == "password_hash":
            assert SettingsAuthConfig.__table__.c[col_name].info.get("sensitive") is True
        else:
            assert SettingsSession.__table__.c[col_name].info.get("sensitive") is True

    yt_cols = {col["name"] for col in inspector.get_columns("analytics_youtube_channels")}
    assert YOUTUBE_CHANNEL_PHASE_9_2_COLUMNS.issubset(yt_cols)


def test_vault_credential_envelope_aad_identity_and_revocation_wipe(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        cred = _make_credential(hint=None, display_label="Primary YouTube OAuth")
        db.add(cred)
        db.commit()
        db.refresh(cred)

        # Immutable AAD identity binds uid, provider, kind, v, aad_v — not credential_key.
        aad_before = cred.identity().canonical_aad()
        cred.credential_key = "youtube.oauth.refresh.renamed"
        cred.display_label = "Renamed Label"
        db.commit()
        db.refresh(cred)
        assert cred.identity().canonical_aad() == aad_before

        # Safe repr never leaks envelope payload or fingerprint.
        cred_repr = repr(cred)
        assert cred.ciphertext_b64 not in cred_repr  # type: ignore[operator]
        assert cred.nonce_b64 not in cred_repr  # type: ignore[operator]
        assert cred.tag_b64 not in cred_repr  # type: ignore[operator]
        assert cred.fingerprint_hmac not in cred_repr  # type: ignore[operator]

        # Audit event links cleanly via FK and survives credential deletion (SET NULL).
        audit = VaultAuditEvent(
            credential_id=cred.id,
            credential_uid=cred.credential_uid,
            event_type="credential.created",
            actor_type="admin",
            outcome="success",
            target_type="vault_credential",
            target_id=cred.credential_uid,
            summary="Created encrypted OAuth refresh token.",
            metadata_json={"provider": "youtube"},
        )
        db.add(audit)
        db.commit()

        # Revocation with wiped envelope fields succeeds.
        revoked_at = datetime.now(timezone.utc)
        cred.status = "revoked"
        cred.revoked_at = revoked_at
        cred.nonce_b64 = None
        cred.ciphertext_b64 = None
        cred.tag_b64 = None
        cred.fingerprint_hmac = None
        db.commit()
        db.refresh(cred)
        assert cred.status == "revoked"
        assert cred.nonce_b64 is None
        assert cred.ciphertext_b64 is None
        assert cred.tag_b64 is None

        # Deleting credential sets audit FK to NULL while preserving credential_uid.
        saved_uid = cred.credential_uid
        db.delete(cred)
        db.commit()
        db.refresh(audit)
        assert audit.credential_id is None
        assert audit.credential_uid == saved_uid


def test_vault_credential_unique_and_check_constraints(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        first = _make_credential(credential_key="k.unique")
        db.add(first)
        db.commit()

        # Duplicate credential_key rejected.
        db.add(_make_credential(credential_key="k.unique"))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Duplicate credential_uid rejected.
        db.add(_make_credential(credential_key="k.other", credential_uid=first.credential_uid))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Active credential with NULL ciphertext rejected.
        db.add(_make_credential(credential_key="k.null_ct", ciphertext_b64=None))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Revoked credential retaining ciphertext rejected.
        db.add(
            _make_credential(
                credential_key="k.revoked_dirty",
                status="revoked",
                ciphertext_b64=b64url_encode(b"leftover"),
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Invalid cipher_alg, secret_kind, key_version rejected.
        db.add(_make_credential(credential_key="k.bad_alg", cipher_alg="aes-128-cbc"))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        db.add(_make_credential(credential_key="k.bad_kind", secret_kind="plaintext_pw"))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        db.add(_make_credential(credential_key="k.bad_ver", key_version=0))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()


def test_app_setting_unique_and_check_constraints(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        db.add(
            AppSetting(
                scope="global",
                setting_key="upload.chunk_size_bytes",
                value_json=8 * 1024 * 1024,
                value_type="integer",
            )
        )
        db.commit()

        # Same key in different scope is permitted.
        db.add(
            AppSetting(
                scope="gamecut",
                setting_key="upload.chunk_size_bytes",
                value_json=16 * 1024 * 1024,
                value_type="integer",
            )
        )
        db.commit()

        # Duplicate (scope, setting_key) rejected.
        db.add(
            AppSetting(
                scope="global",
                setting_key="upload.chunk_size_bytes",
                value_json=4 * 1024 * 1024,
                value_type="integer",
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Invalid scope rejected.
        db.add(
            AppSetting(
                scope="invalid",
                setting_key="some.key",
                value_json=True,
                value_type="boolean",
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()


def test_integration_connection_and_youtube_channel_default_uniqueness(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        cred = _make_credential(credential_key="yt.refresh.1")
        db.add(cred)
        db.flush()

        conn = IntegrationConnection(
            connection_key="youtube-primary",
            provider="youtube",
            display_label="Primary Google Account",
            account_identifier="creator@example.com",
            status="connected",
            is_enabled=True,
            scopes_json=["https://www.googleapis.com/auth/youtube.upload"],
            refresh_token_cred_id=cred.id,
        )
        db.add(conn)
        db.flush()

        # Multiple non-default channels in same scope are allowed.
        ch_a = YouTubeChannel(
            channel_key="gc-alt-1",
            service_scope="gamecut",
            connection_id=conn.id,
            refresh_token_cred_id=cred.id,
            display_label="GameCut Alt 1",
            scopes=["https://www.googleapis.com/auth/youtube.readonly"],
            is_enabled=True,
            is_default=False,
            publishing_allowed=True,
        )
        ch_b = YouTubeChannel(
            channel_key="gc-alt-2",
            service_scope="gamecut",
            connection_id=conn.id,
            is_default=False,
        )
        ch_c = YouTubeChannel(
            channel_key="gc-default",
            service_scope="gamecut",
            connection_id=conn.id,
            is_default=True,
        )
        # Another default in a DIFFERENT service_scope is allowed.
        ch_shared_default = YouTubeChannel(
            channel_key="shared-default",
            service_scope="shared",
            is_default=True,
        )
        db.add_all([ch_a, ch_b, ch_c, ch_shared_default])
        db.commit()

        # Second default channel in the SAME service_scope must fail partial unique index.
        db.add(
            YouTubeChannel(
                channel_key="gc-default-dup",
                service_scope="gamecut",
                is_default=True,
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Existing analytics cache models continue working seamlessly with extended YouTubeChannel.
        now = datetime.now(timezone.utc)
        db.add(
            YouTubeAnalyticsCache(
                channel_id=ch_c.id,
                period_days=28,
                period_start="2026-12-01",
                period_end="2026-12-28",
                metrics_json={"views": 1234},
                daily_series_json=[],
                fetched_at=now,
            )
        )
        db.add(
            YouTubeVideoAnalyticsCache(
                channel_id=ch_c.id,
                video_id="vid_compat_1",
                period_days=28,
                period_start="2026-12-01",
                period_end="2026-12-28",
                analytics_available=True,
                data_status="available",
                metrics_json={"views": 500},
                status_json={},
                fetched_at=now,
            )
        )
        db.commit()

        # Deleting connection sets YouTubeChannel.connection_id to NULL (does NOT delete channel).
        ch_c_id = ch_c.id
        db.delete(conn)
        db.commit()
        refreshed_ch = db.get(YouTubeChannel, ch_c_id)
        assert refreshed_ch is not None
        assert refreshed_ch.connection_id is None


def test_ai_provider_and_task_route_relationships_and_constraints(
    db_session_factory: sessionmaker[Session],
) -> None:
    # Ensure no secret API key column exists on AIProvider or AITaskRoute.
    assert "api_key" not in AIProvider.__table__.c
    assert "api_key" not in AITaskRoute.__table__.c

    with db_session_factory() as db:
        api_cred = _make_credential(
            credential_key="openai.api.key",
            provider="openai",
            secret_kind="api_key",
            hint="...9012",
        )
        db.add(api_cred)
        db.flush()

        provider = AIProvider(
            provider_key="local-ollama",
            provider_type="ollama",
            display_name="Local Ollama",
            base_url="http://127.0.0.1:11434",
            default_model="qwen2.5:14b",
            timeout_seconds=120.0,
            max_output_tokens=4096,
            is_default=True,
        )
        cloud_provider = AIProvider(
            provider_key="openai-main",
            provider_type="openai",
            display_name="OpenAI",
            api_key_cred_id=api_cred.id,
            default_model="gpt-4.1-mini",
            timeout_seconds=60.0,
        )
        db.add_all([provider, cloud_provider])
        db.flush()

        route = AITaskRoute(
            task_key="gamecut.edit_plan",
            provider_id=provider.id,
            model_name="qwen2.5:14b",
            temperature=0.2,
            timeout_seconds=90.0,
            max_output_tokens=2048,
        )
        db.add(route)
        db.commit()

        # Deleting a referenced AIProvider is blocked by ON DELETE RESTRICT.
        db.delete(provider)
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Out-of-bounds temperature rejected.
        db.add(
            AITaskRoute(
                task_key="gamecut.bad_temp",
                provider_id=cloud_provider.id,
                model_name="gpt-4.1-mini",
                temperature=2.5,
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Out-of-bounds timeout rejected.
        db.add(
            AIProvider(
                provider_key="bad-timeout",
                provider_type="ollama",
                display_name="Bad Timeout",
                timeout_seconds=0.0,
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()


def test_settings_auth_config_and_session_token_hash_storage(
    db_session_factory: sessionmaker[Session],
) -> None:
    assert SESSION_IDLE_TIMEOUT_SECONDS == 7200
    assert SESSION_ABSOLUTE_TIMEOUT_SECONDS == 43200

    with db_session_factory() as db:
        # Unclaimed initial config succeeds.
        cfg = SettingsAuthConfig(id=1, is_claimed=False, hash_algorithm="scrypt")
        db.add(cfg)
        db.commit()

        # Singleton row constraint blocks id != 1.
        db.add(SettingsAuthConfig(id=2, is_claimed=False, hash_algorithm="scrypt"))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Claimed config without password_hash rejected.
        cfg = db.get(SettingsAuthConfig, 1)
        assert cfg is not None
        cfg.is_claimed = True
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Claimed config with hash + claimed_at succeeds and hides hash in repr.
        cfg = db.get(SettingsAuthConfig, 1)
        assert cfg is not None
        fake_hash = "$scrypt$n=16384,r=8,p=1$salt$digest"
        cfg.is_claimed = True
        cfg.password_hash = fake_hash
        cfg.claimed_at = datetime.now(timezone.utc)
        db.commit()
        assert fake_hash not in repr(cfg)

        # Session stores only 64-char SHA-256 token hash with 2h/12h defaults.
        raw_token = "super-secret-raw-session-token"
        session = _make_session(raw_token)
        db.add(session)
        db.commit()
        db.refresh(session)

        assert session.token_hash == _sha256_hex(raw_token)
        assert raw_token not in session.token_hash
        assert session.token_hash not in repr(session)
        assert (session.idle_expires_at - session.created_at) == timedelta(
            seconds=SESSION_IDLE_TIMEOUT_SECONDS
        )
        assert (session.absolute_expires_at - session.created_at) == timedelta(
            seconds=SESSION_ABSOLUTE_TIMEOUT_SECONDS
        )

        # Short/raw token rejected by check constraint.
        db.add(
            SettingsSession(
                token_hash="too-short-raw-token",
                idle_expires_at=session.idle_expires_at,
                absolute_expires_at=session.absolute_expires_at,
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Manual sign-out / revocation metadata persisted cleanly.
        session = db.get(SettingsSession, session.id)
        assert session is not None
        session.revoked_at = datetime.now(timezone.utc)
        session.revocation_reason = "manual_logout"
        db.commit()
        assert "revoked=True" in repr(session)


def test_oauth_flow_expiry_consumed_state_and_session_cascade(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        session = _make_session("oauth-bound-session-token")
        db.add(session)
        db.flush()

        now = datetime.now(timezone.utc)
        expired_flow = OAuthAuthorizationFlow(
            provider="youtube",
            session_id=session.id,
            state_hash=_sha256_hex("raw-csrf-state-1"),
            pkce_key_id="k1",
            pkce_nonce_b64=b64url_encode(b"123456789012"),
            pkce_ciphertext_b64=b64url_encode(b"encrypted-pkce-verifier"),
            pkce_tag_b64=b64url_encode(b"1234567890123456"),
            requested_scopes_json=["https://www.googleapis.com/auth/youtube.readonly"],
            redirect_uri="http://127.0.0.1:8000/api/settings/integrations/youtube/oauth/callback",
            return_path="/settings/integrations",
            expires_at=now - timedelta(minutes=5),
            consumed_at=None,
        )
        db.add(expired_flow)
        db.commit()
        db.refresh(expired_flow)

        assert expired_flow.state_hash not in repr(expired_flow)
        assert expired_flow.pkce_ciphertext_b64 not in repr(expired_flow)

        expired_flow.consumed_at = now
        db.commit()
        assert "consumed=True" in repr(expired_flow)

        # Absolute external return_path rejected by check constraint.
        db.add(
            OAuthAuthorizationFlow(
                provider="youtube",
                session_id=session.id,
                state_hash=_sha256_hex("raw-csrf-state-2"),
                pkce_key_id="k1",
                pkce_nonce_b64=b64url_encode(b"123456789012"),
                pkce_ciphertext_b64=b64url_encode(b"encrypted-pkce-verifier-2"),
                pkce_tag_b64=b64url_encode(b"1234567890123456"),
                redirect_uri="http://127.0.0.1:8000/api/settings/integrations/youtube/oauth/callback",
                return_path="https://evil.example/phish",
                expires_at=now + timedelta(minutes=10),
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # Deleting the owning session cascades and removes the OAuth flow.
        flow_id = expired_flow.id
        db.delete(session)
        db.commit()
        db.expire_all()
        assert db.get(OAuthAuthorizationFlow, flow_id) is None


def test_alembic_0011_upgrade_downgrade_and_reupgrade_preserves_existing_data(
    test_settings: Settings,
    test_db_path: Path,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    expected_head = get_alembic_head_revision(alembic_cfg)
    command.upgrade(alembic_cfg, PREVIOUS_MIGRATION_HEAD)
    assert test_db_path.exists()

    # Seed pre-0011 YouTubeChannel and child cache row before upgrading to 0011.
    engine = create_db_engine(test_settings)
    try:
        tables_before = set(inspect(engine).get_table_names())
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO analytics_youtube_channels "
                    "(channel_key, service_scope, created_at, updated_at) "
                    "VALUES ('legacy-ch', 'shared', '2026-12-28 00:00:00', '2026-12-28 00:00:00')"
                )
            )
            ch_id = conn.execute(
                text("SELECT id FROM analytics_youtube_channels WHERE channel_key = 'legacy-ch'")
            ).scalar_one()
            conn.execute(
                text(
                    "INSERT INTO analytics_youtube_cache "
                    "(channel_id, period_days, period_start, period_end, source, "
                    "metrics_json, daily_series_json, fetched_at, updated_at) "
                    "VALUES (:cid, 28, '2026-12-01', '2026-12-28', 'youtube_api', "
                    "'{}', '[]', '2026-12-28 00:00:00', '2026-12-28 00:00:00')"
                ),
                {"cid": ch_id},
            )
    finally:
        engine.dispose()

    # Upgrade 0010 -> 0011: existing channel & child analytics cache rows MUST survive!
    command.upgrade(alembic_cfg, SETTINGS_MIGRATION_REVISION)
    engine = create_db_engine(test_settings)
    try:
        tables_at_0011 = set(inspect(engine).get_table_names())
        assert tables_at_0011 == tables_before | EXPECTED_SETTINGS_TABLES
        with engine.connect() as conn:
            rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
            assert rev == SETTINGS_MIGRATION_REVISION
            cache_count = conn.execute(
                text("SELECT count(*) FROM analytics_youtube_cache")
            ).scalar_one()
            assert cache_count == 1
            legacy_row = conn.execute(
                text(
                    "SELECT is_enabled, is_default, publishing_allowed, scopes "
                    "FROM analytics_youtube_channels WHERE channel_key = 'legacy-ch'"
                )
            ).one()
            assert legacy_row[0] in (1, True)
            assert legacy_row[1] in (0, False)
            assert legacy_row[2] in (1, True)
    finally:
        engine.dispose()

    # Downgrade 0011 -> 0010: removes ONLY Phase 9.2 additions, preserves legacy rows & child cache!
    command.downgrade(alembic_cfg, PREVIOUS_MIGRATION_HEAD)
    engine = create_db_engine(test_settings)
    try:
        tables_after_down = set(inspect(engine).get_table_names())
        assert tables_after_down == tables_before
        assert EXPECTED_SETTINGS_TABLES.isdisjoint(tables_after_down)
        yt_cols_after_down = {
            c["name"] for c in inspect(engine).get_columns("analytics_youtube_channels")
        }
        assert YOUTUBE_CHANNEL_PHASE_9_2_COLUMNS.isdisjoint(yt_cols_after_down)
        with engine.connect() as conn:
            down_rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
            assert down_rev == PREVIOUS_MIGRATION_HEAD
            ch_count = conn.execute(
                text("SELECT count(*) FROM analytics_youtube_channels")
            ).scalar_one()
            cache_count = conn.execute(
                text("SELECT count(*) FROM analytics_youtube_cache")
            ).scalar_one()
            assert ch_count == 1
            assert cache_count == 1
    finally:
        engine.dispose()

    # Re-upgrade 0010 -> head cleanly.
    command.upgrade(alembic_cfg, "head")
    engine = create_db_engine(test_settings)
    try:
        tables_after_reup = set(inspect(engine).get_table_names())
        assert tables_after_reup == set(Base.metadata.tables.keys()) | {"alembic_version"}
        assert EXPECTED_SETTINGS_TABLES.issubset(tables_after_reup)
        with engine.connect() as conn:
            reup_rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
            assert reup_rev == expected_head
            rows_after = conn.execute(
                text("SELECT count(*) FROM analytics_youtube_cache")
            ).scalar_one()
            assert rows_after == 1
    finally:
        engine.dispose()
