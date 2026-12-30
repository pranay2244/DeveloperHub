"""Create Settings and credential vault tables and extend analytics_youtube_channels.

Revision ID: 0011_settings_and_credential_vault
Revises: 0010_youtube_video_analytics
Create Date: 2026-12-30 01:55:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0011_settings_and_credential_vault"
down_revision: str | Sequence[str] | None = "0010_youtube_video_analytics"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


_YOUTUBE_CHANNEL_ADDED_COLUMNS: tuple[str, ...] = (
    "publishing_allowed",
    "is_default",
    "is_enabled",
    "last_health_check_at",
    "scopes",
    "display_label",
    "refresh_token_cred_id",
    "connection_id",
)


def upgrade() -> None:
    # 1. settings_app_settings
    op.create_table(
        "settings_app_settings",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("scope", sa.String(length=32), nullable=False),
        sa.Column("setting_key", sa.String(length=120), nullable=False),
        sa.Column("value_json", sa.JSON(), nullable=False),
        sa.Column("value_type", sa.String(length=16), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("updated_by", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "scope IN ('global', 'gamecut', 'codeacademy', 'shared')",
            name="ck_settings_app_settings_scope_valid",
        ),
        sa.CheckConstraint(
            "length(trim(setting_key)) > 0",
            name="ck_settings_app_settings_setting_key_non_empty",
        ),
        sa.CheckConstraint(
            "value_type IN ('string', 'integer', 'float', 'boolean', 'json')",
            name="ck_settings_app_settings_value_type_valid",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_app_settings"),
        sa.UniqueConstraint("scope", "setting_key", name="uq_settings_app_settings_scope_key"),
    )
    op.create_index(
        "ix_settings_app_settings_scope",
        "settings_app_settings",
        ["scope"],
        unique=False,
    )
    op.create_index(
        "ix_settings_app_settings_setting_key",
        "settings_app_settings",
        ["setting_key"],
        unique=False,
    )

    # 2. settings_vault_credentials
    op.create_table(
        "settings_vault_credentials",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("credential_uid", sa.String(length=64), nullable=False),
        sa.Column("provider", sa.String(length=64), nullable=False),
        sa.Column("secret_kind", sa.String(length=64), nullable=False),
        sa.Column("credential_key", sa.String(length=120), nullable=False),
        sa.Column("display_label", sa.String(length=200), nullable=True),
        sa.Column("cipher_alg", sa.String(length=32), nullable=False),
        sa.Column("key_id", sa.String(length=64), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("nonce_b64", sa.String(length=64), nullable=True),
        sa.Column("ciphertext_b64", sa.Text(), nullable=True),
        sa.Column("tag_b64", sa.String(length=64), nullable=True),
        sa.Column("aad_version", sa.Integer(), nullable=False),
        sa.Column("envelope_version", sa.Integer(), nullable=False),
        sa.Column("fingerprint_hmac", sa.String(length=64), nullable=True),
        sa.Column("hint", sa.String(length=32), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("last_rotated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(credential_uid)) > 0",
            name="ck_settings_vault_credentials_uid_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(credential_key)) > 0",
            name="ck_settings_vault_credentials_key_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(provider)) > 0",
            name="ck_settings_vault_credentials_provider_non_empty",
        ),
        sa.CheckConstraint(
            "secret_kind IN ('oauth_refresh_token', 'oauth_access_token', "
            "'oauth_client_secret', 'api_key', 'webhook_secret', 'other')",
            name="ck_settings_vault_credentials_secret_kind_valid",
        ),
        sa.CheckConstraint(
            "cipher_alg = 'aes-256-gcm'",
            name="ck_settings_vault_credentials_cipher_alg_valid",
        ),
        sa.CheckConstraint(
            "length(trim(key_id)) > 0",
            name="ck_settings_vault_credentials_key_id_non_empty",
        ),
        sa.CheckConstraint(
            "key_version >= 1",
            name="ck_settings_vault_credentials_key_version_pos",
        ),
        sa.CheckConstraint(
            "aad_version >= 1",
            name="ck_settings_vault_credentials_aad_version_pos",
        ),
        sa.CheckConstraint(
            "envelope_version >= 1",
            name="ck_settings_vault_credentials_env_version_pos",
        ),
        sa.CheckConstraint(
            "fingerprint_hmac IS NULL OR length(fingerprint_hmac) = 64",
            name="ck_settings_vault_credentials_fp_len",
        ),
        sa.CheckConstraint(
            "status IN ('active', 'disabled', 'revoked')",
            name="ck_settings_vault_credentials_status_valid",
        ),
        sa.CheckConstraint(
            "(status = 'revoked' AND nonce_b64 IS NULL AND ciphertext_b64 IS NULL AND tag_b64 IS NULL) "
            "OR (status != 'revoked' AND nonce_b64 IS NOT NULL AND ciphertext_b64 IS NOT NULL AND tag_b64 IS NOT NULL)",
            name="ck_settings_vault_credentials_envelope_wipe",
        ),
        sa.CheckConstraint(
            "status != 'revoked' OR revoked_at IS NOT NULL",
            name="ck_settings_vault_credentials_revoked_at_req",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_vault_credentials"),
    )
    op.create_index(
        "ix_settings_vault_credentials_credential_uid",
        "settings_vault_credentials",
        ["credential_uid"],
        unique=True,
    )
    op.create_index(
        "ix_settings_vault_credentials_credential_key",
        "settings_vault_credentials",
        ["credential_key"],
        unique=True,
    )
    op.create_index(
        "ix_settings_vault_credentials_provider",
        "settings_vault_credentials",
        ["provider"],
        unique=False,
    )
    op.create_index(
        "ix_settings_vault_credentials_key_id",
        "settings_vault_credentials",
        ["key_id"],
        unique=False,
    )
    op.create_index(
        "ix_settings_vault_credentials_provider_status",
        "settings_vault_credentials",
        ["provider", "status"],
        unique=False,
    )

    # 3. settings_vault_audit_events
    op.create_table(
        "settings_vault_audit_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("event_uid", sa.String(length=64), nullable=False),
        sa.Column("credential_id", sa.Integer(), nullable=True),
        sa.Column("credential_uid", sa.String(length=64), nullable=True),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("actor_type", sa.String(length=32), nullable=False),
        sa.Column("outcome", sa.String(length=16), nullable=False),
        sa.Column("target_type", sa.String(length=64), nullable=False),
        sa.Column("target_id", sa.String(length=128), nullable=True),
        sa.Column("summary", sa.String(length=500), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(event_uid)) > 0",
            name="ck_settings_vault_audit_events_uid_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(event_type)) > 0",
            name="ck_settings_vault_audit_events_type_non_empty",
        ),
        sa.CheckConstraint(
            "actor_type IN ('admin', 'system', 'worker', 'env_import')",
            name="ck_settings_vault_audit_events_actor_valid",
        ),
        sa.CheckConstraint(
            "outcome IN ('success', 'failure', 'denied')",
            name="ck_settings_vault_audit_events_outcome_valid",
        ),
        sa.CheckConstraint(
            "length(trim(target_type)) > 0",
            name="ck_settings_vault_audit_events_target_non_empty",
        ),
        sa.ForeignKeyConstraint(
            ["credential_id"],
            ["settings_vault_credentials.id"],
            name="fk_settings_vault_audit_events_credential_id_settings_vault_credentials",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_vault_audit_events"),
    )
    op.create_index(
        "ix_settings_vault_audit_events_event_uid",
        "settings_vault_audit_events",
        ["event_uid"],
        unique=True,
    )
    op.create_index(
        "ix_settings_vault_audit_events_credential_id",
        "settings_vault_audit_events",
        ["credential_id"],
        unique=False,
    )
    op.create_index(
        "ix_settings_vault_audit_events_credential_uid",
        "settings_vault_audit_events",
        ["credential_uid"],
        unique=False,
    )
    op.create_index(
        "ix_settings_vault_audit_events_event_type",
        "settings_vault_audit_events",
        ["event_type"],
        unique=False,
    )
    op.create_index(
        "ix_settings_vault_audit_events_created_at",
        "settings_vault_audit_events",
        ["created_at"],
        unique=False,
    )
    op.create_index(
        "ix_settings_vault_audit_events_target_created",
        "settings_vault_audit_events",
        ["target_type", "target_id", "created_at"],
        unique=False,
    )

    # 4. settings_auth_config
    op.create_table(
        "settings_auth_config",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=True),
        sa.Column("hash_algorithm", sa.String(length=32), nullable=False),
        sa.Column("is_claimed", sa.Boolean(), nullable=False),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("password_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("failed_attempts", sa.Integer(), nullable=False),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "id = 1",
            name="ck_settings_auth_config_singleton_row",
        ),
        sa.CheckConstraint(
            "hash_algorithm IN ('argon2id', 'scrypt', 'pbkdf2_sha256')",
            name="ck_settings_auth_config_hash_alg_valid",
        ),
        sa.CheckConstraint(
            "failed_attempts >= 0",
            name="ck_settings_auth_config_failed_attempts_non_neg",
        ),
        sa.CheckConstraint(
            "(NOT is_claimed) OR (password_hash IS NOT NULL AND claimed_at IS NOT NULL)",
            name="ck_settings_auth_config_claimed_has_hash",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_auth_config"),
    )

    # 5. settings_sessions
    op.create_table(
        "settings_sessions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("session_uid", sa.String(length=64), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("csrf_token_hash", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("idle_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("absolute_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revocation_reason", sa.String(length=64), nullable=True),
        sa.Column("user_agent_hash", sa.String(length=64), nullable=True),
        sa.Column("client_ip", sa.String(length=64), nullable=True),
        sa.CheckConstraint(
            "length(trim(session_uid)) > 0",
            name="ck_settings_sessions_uid_non_empty",
        ),
        sa.CheckConstraint(
            "length(token_hash) = 64",
            name="ck_settings_sessions_token_hash_len",
        ),
        sa.CheckConstraint(
            "csrf_token_hash IS NULL OR length(csrf_token_hash) = 64",
            name="ck_settings_sessions_csrf_hash_len",
        ),
        sa.CheckConstraint(
            "revocation_reason IS NULL OR revocation_reason IN ("
            "'manual_logout', 'manual_lock', 'idle_timeout', "
            "'absolute_timeout', 'passphrase_changed', 'admin_revoked')",
            name="ck_settings_sessions_revoke_reason_valid",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_sessions"),
    )
    op.create_index(
        "ix_settings_sessions_session_uid",
        "settings_sessions",
        ["session_uid"],
        unique=True,
    )
    op.create_index(
        "ix_settings_sessions_token_hash",
        "settings_sessions",
        ["token_hash"],
        unique=True,
    )
    op.create_index(
        "ix_settings_sessions_idle_expires_at",
        "settings_sessions",
        ["idle_expires_at"],
        unique=False,
    )
    op.create_index(
        "ix_settings_sessions_absolute_expires_at",
        "settings_sessions",
        ["absolute_expires_at"],
        unique=False,
    )

    # 6. settings_integration_connections
    op.create_table(
        "settings_integration_connections",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("connection_key", sa.String(length=120), nullable=False),
        sa.Column("provider", sa.String(length=64), nullable=False),
        sa.Column("display_label", sa.String(length=200), nullable=True),
        sa.Column("account_identifier", sa.String(length=200), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("is_enabled", sa.Boolean(), nullable=False),
        sa.Column("scopes_json", sa.JSON(), nullable=False),
        sa.Column("client_secret_cred_id", sa.Integer(), nullable=True),
        sa.Column("refresh_token_cred_id", sa.Integer(), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=False),
        sa.Column("last_health_check_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error_code", sa.String(length=64), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(connection_key)) > 0",
            name="ck_settings_integration_connections_key_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(provider)) > 0",
            name="ck_settings_integration_connections_provider_non_empty",
        ),
        sa.CheckConstraint(
            "status IN ('connected', 'disconnected', 'reauth_required', 'error', 'disabled')",
            name="ck_settings_integration_connections_status_valid",
        ),
        sa.ForeignKeyConstraint(
            ["client_secret_cred_id"],
            ["settings_vault_credentials.id"],
            name="fk_settings_integration_connections_client_secret_cred_id_settings_vault_credentials",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["refresh_token_cred_id"],
            ["settings_vault_credentials.id"],
            name="fk_settings_integration_connections_refresh_token_cred_id_settings_vault_credentials",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_integration_connections"),
    )
    op.create_index(
        "ix_settings_integration_connections_connection_key",
        "settings_integration_connections",
        ["connection_key"],
        unique=True,
    )
    op.create_index(
        "ix_settings_integration_connections_provider",
        "settings_integration_connections",
        ["provider"],
        unique=False,
    )
    op.create_index(
        "ix_settings_integration_connections_client_secret_cred_id",
        "settings_integration_connections",
        ["client_secret_cred_id"],
        unique=False,
    )
    op.create_index(
        "ix_settings_integration_connections_refresh_token_cred_id",
        "settings_integration_connections",
        ["refresh_token_cred_id"],
        unique=False,
    )

    # 7. settings_oauth_authorization_flows
    op.create_table(
        "settings_oauth_authorization_flows",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("flow_uid", sa.String(length=64), nullable=False),
        sa.Column("provider", sa.String(length=64), nullable=False),
        sa.Column("connection_id", sa.Integer(), nullable=True),
        sa.Column("session_id", sa.Integer(), nullable=True),
        sa.Column("state_hash", sa.String(length=64), nullable=False),
        sa.Column("pkce_cipher_alg", sa.String(length=32), nullable=False),
        sa.Column("pkce_key_id", sa.String(length=64), nullable=False),
        sa.Column("pkce_nonce_b64", sa.String(length=64), nullable=False),
        sa.Column("pkce_ciphertext_b64", sa.Text(), nullable=False),
        sa.Column("pkce_tag_b64", sa.String(length=64), nullable=False),
        sa.Column("pkce_aad_version", sa.Integer(), nullable=False),
        sa.Column("pkce_envelope_version", sa.Integer(), nullable=False),
        sa.Column("requested_scopes_json", sa.JSON(), nullable=False),
        sa.Column("redirect_uri", sa.String(length=512), nullable=False),
        sa.Column("return_path", sa.String(length=512), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(flow_uid)) > 0",
            name="ck_settings_oauth_authorization_flows_uid_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(provider)) > 0",
            name="ck_settings_oauth_authorization_flows_provider_non_empty",
        ),
        sa.CheckConstraint(
            "length(state_hash) = 64",
            name="ck_settings_oauth_authorization_flows_state_hash_len",
        ),
        sa.CheckConstraint(
            "pkce_cipher_alg = 'aes-256-gcm'",
            name="ck_settings_oauth_authorization_flows_pkce_alg_valid",
        ),
        sa.CheckConstraint(
            "length(trim(pkce_key_id)) > 0",
            name="ck_settings_oauth_authorization_flows_pkce_key_id_non_empty",
        ),
        sa.CheckConstraint(
            "pkce_aad_version >= 1",
            name="ck_settings_oauth_authorization_flows_pkce_aad_pos",
        ),
        sa.CheckConstraint(
            "pkce_envelope_version >= 1",
            name="ck_settings_oauth_authorization_flows_pkce_env_pos",
        ),
        sa.CheckConstraint(
            "length(trim(redirect_uri)) > 0",
            name="ck_settings_oauth_authorization_flows_redirect_non_empty",
        ),
        sa.CheckConstraint(
            "return_path IS NULL OR return_path LIKE '/%'",
            name="ck_settings_oauth_authorization_flows_return_path_rel",
        ),
        sa.ForeignKeyConstraint(
            ["connection_id"],
            ["settings_integration_connections.id"],
            name="fk_settings_oauth_authorization_flows_connection_id_settings_integration_connections",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["session_id"],
            ["settings_sessions.id"],
            name="fk_settings_oauth_authorization_flows_session_id_settings_sessions",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_oauth_authorization_flows"),
    )
    op.create_index(
        "ix_settings_oauth_authorization_flows_flow_uid",
        "settings_oauth_authorization_flows",
        ["flow_uid"],
        unique=True,
    )
    op.create_index(
        "ix_settings_oauth_authorization_flows_provider",
        "settings_oauth_authorization_flows",
        ["provider"],
        unique=False,
    )
    op.create_index(
        "ix_settings_oauth_authorization_flows_connection_id",
        "settings_oauth_authorization_flows",
        ["connection_id"],
        unique=False,
    )
    op.create_index(
        "ix_settings_oauth_authorization_flows_session_id",
        "settings_oauth_authorization_flows",
        ["session_id"],
        unique=False,
    )
    op.create_index(
        "ix_settings_oauth_authorization_flows_state_hash",
        "settings_oauth_authorization_flows",
        ["state_hash"],
        unique=True,
    )
    op.create_index(
        "ix_settings_oauth_authorization_flows_expires_at",
        "settings_oauth_authorization_flows",
        ["expires_at"],
        unique=False,
    )

    # 8. settings_ai_providers
    op.create_table(
        "settings_ai_providers",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("provider_key", sa.String(length=80), nullable=False),
        sa.Column("provider_type", sa.String(length=32), nullable=False),
        sa.Column("display_name", sa.String(length=120), nullable=False),
        sa.Column("base_url", sa.String(length=512), nullable=True),
        sa.Column("api_key_cred_id", sa.Integer(), nullable=True),
        sa.Column("default_model", sa.String(length=160), nullable=True),
        sa.Column("timeout_seconds", sa.Float(), nullable=False),
        sa.Column("max_output_tokens", sa.Integer(), nullable=True),
        sa.Column("is_enabled", sa.Boolean(), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("config_json", sa.JSON(), nullable=False),
        sa.Column("last_health_check_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(provider_key)) > 0",
            name="ck_settings_ai_providers_key_non_empty",
        ),
        sa.CheckConstraint(
            "provider_type IN ('ollama', 'openai', 'anthropic', 'gemini', 'custom')",
            name="ck_settings_ai_providers_type_valid",
        ),
        sa.CheckConstraint(
            "length(trim(display_name)) > 0",
            name="ck_settings_ai_providers_name_non_empty",
        ),
        sa.CheckConstraint(
            "timeout_seconds > 0 AND timeout_seconds <= 600",
            name="ck_settings_ai_providers_timeout_range",
        ),
        sa.CheckConstraint(
            "max_output_tokens IS NULL OR (max_output_tokens >= 1 AND max_output_tokens <= 1048576)",
            name="ck_settings_ai_providers_max_tokens_range",
        ),
        sa.ForeignKeyConstraint(
            ["api_key_cred_id"],
            ["settings_vault_credentials.id"],
            name="fk_settings_ai_providers_api_key_cred_id_settings_vault_credentials",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_ai_providers"),
    )
    op.create_index(
        "ix_settings_ai_providers_provider_key",
        "settings_ai_providers",
        ["provider_key"],
        unique=True,
    )
    op.create_index(
        "ix_settings_ai_providers_provider_type",
        "settings_ai_providers",
        ["provider_type"],
        unique=False,
    )
    op.create_index(
        "ix_settings_ai_providers_api_key_cred_id",
        "settings_ai_providers",
        ["api_key_cred_id"],
        unique=False,
    )

    # 9. settings_ai_task_routes
    op.create_table(
        "settings_ai_task_routes",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("task_key", sa.String(length=80), nullable=False),
        sa.Column("provider_id", sa.Integer(), nullable=False),
        sa.Column("model_name", sa.String(length=160), nullable=False),
        sa.Column("temperature", sa.Float(), nullable=True),
        sa.Column("timeout_seconds", sa.Float(), nullable=True),
        sa.Column("max_output_tokens", sa.Integer(), nullable=True),
        sa.Column("is_enabled", sa.Boolean(), nullable=False),
        sa.Column("config_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(task_key)) > 0",
            name="ck_settings_ai_task_routes_task_key_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(model_name)) > 0",
            name="ck_settings_ai_task_routes_model_non_empty",
        ),
        sa.CheckConstraint(
            "temperature IS NULL OR (temperature >= 0.0 AND temperature <= 2.0)",
            name="ck_settings_ai_task_routes_temp_range",
        ),
        sa.CheckConstraint(
            "timeout_seconds IS NULL OR (timeout_seconds > 0 AND timeout_seconds <= 600)",
            name="ck_settings_ai_task_routes_timeout_range",
        ),
        sa.CheckConstraint(
            "max_output_tokens IS NULL OR (max_output_tokens >= 1 AND max_output_tokens <= 1048576)",
            name="ck_settings_ai_task_routes_max_tokens_range",
        ),
        sa.ForeignKeyConstraint(
            ["provider_id"],
            ["settings_ai_providers.id"],
            name="fk_settings_ai_task_routes_provider_id_settings_ai_providers",
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_settings_ai_task_routes"),
    )
    op.create_index(
        "ix_settings_ai_task_routes_task_key",
        "settings_ai_task_routes",
        ["task_key"],
        unique=True,
    )
    op.create_index(
        "ix_settings_ai_task_routes_provider_id",
        "settings_ai_task_routes",
        ["provider_id"],
        unique=False,
    )

    # 10. Extend analytics_youtube_channels without table rebuild on SQLite
    # (prevents DROP TABLE from triggering ON DELETE CASCADE/RESTRICT on existing
    # analytics cache/snapshot and YouTubeUpload child tables when PRAGMA foreign_keys = ON).
    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        op.execute(
            "ALTER TABLE analytics_youtube_channels ADD COLUMN connection_id INTEGER "
            "REFERENCES settings_integration_connections(id) ON DELETE SET NULL"
        )
        op.execute(
            "ALTER TABLE analytics_youtube_channels ADD COLUMN refresh_token_cred_id INTEGER "
            "REFERENCES settings_vault_credentials(id) ON DELETE SET NULL"
        )
        op.execute("ALTER TABLE analytics_youtube_channels ADD COLUMN display_label VARCHAR(200)")
        op.execute(
            "ALTER TABLE analytics_youtube_channels ADD COLUMN scopes JSON NOT NULL DEFAULT '[]'"
        )
        op.execute(
            "ALTER TABLE analytics_youtube_channels ADD COLUMN last_health_check_at DATETIME"
        )
        op.execute(
            "ALTER TABLE analytics_youtube_channels ADD COLUMN is_enabled BOOLEAN NOT NULL DEFAULT 1"
        )
        op.execute(
            "ALTER TABLE analytics_youtube_channels ADD COLUMN is_default BOOLEAN NOT NULL DEFAULT 0"
        )
        op.execute(
            "ALTER TABLE analytics_youtube_channels ADD COLUMN publishing_allowed BOOLEAN NOT NULL DEFAULT 1"
        )
    else:
        op.add_column(
            "analytics_youtube_channels",
            sa.Column("connection_id", sa.Integer(), nullable=True),
        )
        op.add_column(
            "analytics_youtube_channels",
            sa.Column("refresh_token_cred_id", sa.Integer(), nullable=True),
        )
        op.add_column(
            "analytics_youtube_channels",
            sa.Column("display_label", sa.String(length=200), nullable=True),
        )
        op.add_column(
            "analytics_youtube_channels",
            sa.Column(
                "scopes",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'[]'"),
            ),
        )
        op.add_column(
            "analytics_youtube_channels",
            sa.Column("last_health_check_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.add_column(
            "analytics_youtube_channels",
            sa.Column(
                "is_enabled",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            ),
        )
        op.add_column(
            "analytics_youtube_channels",
            sa.Column(
                "is_default",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
        )
        op.add_column(
            "analytics_youtube_channels",
            sa.Column(
                "publishing_allowed",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            ),
        )
        op.create_foreign_key(
            "fk_analytics_youtube_channels_connection_id_settings_integration_connections",
            "analytics_youtube_channels",
            "settings_integration_connections",
            ["connection_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_foreign_key(
            "fk_analytics_youtube_channels_refresh_token_cred_id_settings_vault_credentials",
            "analytics_youtube_channels",
            "settings_vault_credentials",
            ["refresh_token_cred_id"],
            ["id"],
            ondelete="SET NULL",
        )

    op.create_index(
        "ix_analytics_youtube_channels_connection_id",
        "analytics_youtube_channels",
        ["connection_id"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_channels_refresh_token_cred_id",
        "analytics_youtube_channels",
        ["refresh_token_cred_id"],
        unique=False,
    )
    op.create_index(
        "uq_analytics_yt_channels_default_per_scope",
        "analytics_youtube_channels",
        ["service_scope"],
        unique=True,
        sqlite_where=sa.text("is_default = 1"),
        postgresql_where=sa.text("is_default = true"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_analytics_yt_channels_default_per_scope",
        table_name="analytics_youtube_channels",
    )
    op.drop_index(
        "ix_analytics_youtube_channels_refresh_token_cred_id",
        table_name="analytics_youtube_channels",
    )
    op.drop_index(
        "ix_analytics_youtube_channels_connection_id",
        table_name="analytics_youtube_channels",
    )

    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        for column_name in _YOUTUBE_CHANNEL_ADDED_COLUMNS:
            op.execute(f"ALTER TABLE analytics_youtube_channels DROP COLUMN {column_name}")
    else:
        op.drop_constraint(
            "fk_analytics_youtube_channels_refresh_token_cred_id_settings_vault_credentials",
            "analytics_youtube_channels",
            type_="foreignkey",
        )
        op.drop_constraint(
            "fk_analytics_youtube_channels_connection_id_settings_integration_connections",
            "analytics_youtube_channels",
            type_="foreignkey",
        )
        for column_name in _YOUTUBE_CHANNEL_ADDED_COLUMNS:
            op.drop_column("analytics_youtube_channels", column_name)

    op.drop_index(
        "ix_settings_ai_task_routes_provider_id",
        table_name="settings_ai_task_routes",
    )
    op.drop_index(
        "ix_settings_ai_task_routes_task_key",
        table_name="settings_ai_task_routes",
    )
    op.drop_table("settings_ai_task_routes")

    op.drop_index(
        "ix_settings_ai_providers_api_key_cred_id",
        table_name="settings_ai_providers",
    )
    op.drop_index(
        "ix_settings_ai_providers_provider_type",
        table_name="settings_ai_providers",
    )
    op.drop_index(
        "ix_settings_ai_providers_provider_key",
        table_name="settings_ai_providers",
    )
    op.drop_table("settings_ai_providers")

    op.drop_index(
        "ix_settings_oauth_authorization_flows_expires_at",
        table_name="settings_oauth_authorization_flows",
    )
    op.drop_index(
        "ix_settings_oauth_authorization_flows_state_hash",
        table_name="settings_oauth_authorization_flows",
    )
    op.drop_index(
        "ix_settings_oauth_authorization_flows_session_id",
        table_name="settings_oauth_authorization_flows",
    )
    op.drop_index(
        "ix_settings_oauth_authorization_flows_connection_id",
        table_name="settings_oauth_authorization_flows",
    )
    op.drop_index(
        "ix_settings_oauth_authorization_flows_provider",
        table_name="settings_oauth_authorization_flows",
    )
    op.drop_index(
        "ix_settings_oauth_authorization_flows_flow_uid",
        table_name="settings_oauth_authorization_flows",
    )
    op.drop_table("settings_oauth_authorization_flows")

    op.drop_index(
        "ix_settings_integration_connections_refresh_token_cred_id",
        table_name="settings_integration_connections",
    )
    op.drop_index(
        "ix_settings_integration_connections_client_secret_cred_id",
        table_name="settings_integration_connections",
    )
    op.drop_index(
        "ix_settings_integration_connections_provider",
        table_name="settings_integration_connections",
    )
    op.drop_index(
        "ix_settings_integration_connections_connection_key",
        table_name="settings_integration_connections",
    )
    op.drop_table("settings_integration_connections")

    op.drop_index(
        "ix_settings_sessions_absolute_expires_at",
        table_name="settings_sessions",
    )
    op.drop_index(
        "ix_settings_sessions_idle_expires_at",
        table_name="settings_sessions",
    )
    op.drop_index(
        "ix_settings_sessions_token_hash",
        table_name="settings_sessions",
    )
    op.drop_index(
        "ix_settings_sessions_session_uid",
        table_name="settings_sessions",
    )
    op.drop_table("settings_sessions")

    op.drop_table("settings_auth_config")

    op.drop_index(
        "ix_settings_vault_audit_events_target_created",
        table_name="settings_vault_audit_events",
    )
    op.drop_index(
        "ix_settings_vault_audit_events_created_at",
        table_name="settings_vault_audit_events",
    )
    op.drop_index(
        "ix_settings_vault_audit_events_event_type",
        table_name="settings_vault_audit_events",
    )
    op.drop_index(
        "ix_settings_vault_audit_events_credential_uid",
        table_name="settings_vault_audit_events",
    )
    op.drop_index(
        "ix_settings_vault_audit_events_credential_id",
        table_name="settings_vault_audit_events",
    )
    op.drop_index(
        "ix_settings_vault_audit_events_event_uid",
        table_name="settings_vault_audit_events",
    )
    op.drop_table("settings_vault_audit_events")

    op.drop_index(
        "ix_settings_vault_credentials_provider_status",
        table_name="settings_vault_credentials",
    )
    op.drop_index(
        "ix_settings_vault_credentials_key_id",
        table_name="settings_vault_credentials",
    )
    op.drop_index(
        "ix_settings_vault_credentials_provider",
        table_name="settings_vault_credentials",
    )
    op.drop_index(
        "ix_settings_vault_credentials_credential_key",
        table_name="settings_vault_credentials",
    )
    op.drop_index(
        "ix_settings_vault_credentials_credential_uid",
        table_name="settings_vault_credentials",
    )
    op.drop_table("settings_vault_credentials")

    op.drop_index(
        "ix_settings_app_settings_setting_key",
        table_name="settings_app_settings",
    )
    op.drop_index(
        "ix_settings_app_settings_scope",
        table_name="settings_app_settings",
    )
    op.drop_table("settings_app_settings")
