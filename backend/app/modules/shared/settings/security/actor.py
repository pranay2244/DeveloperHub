"""Reusable actor policy enforcing human-admin authorization on sensitive mutations."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Literal

from .exceptions import SettingsActorForbiddenError

AuthSource = Literal["env_override", "db_passphrase", "internal"]


class ActorType(str, Enum):
    """Identity class for Settings, credential, OAuth, and publishing actions."""

    HUMAN_ADMIN = "human_admin"
    SYSTEM = "system"
    WORKER = "worker"
    AI_AGENT = "ai_agent"
    ENV_IMPORT = "env_import"


@dataclass(frozen=True, slots=True)
class SettingsActor:
    """Authenticated principal attached to Settings requests and mutations."""

    actor_type: ActorType
    session_id: int | None = None
    session_uid: str | None = None
    auth_source: AuthSource = "db_passphrase"

    @property
    def is_human_admin(self) -> bool:
        return self.actor_type is ActorType.HUMAN_ADMIN and self.session_id is not None

    def __repr__(self) -> str:
        return (
            f"SettingsActor(actor_type={self.actor_type.value!r}, "
            f"session_uid={self.session_uid!r}, auth_source={self.auth_source!r})"
        )


def require_human_admin_actor(actor: SettingsActor | None) -> SettingsActor:
    """Reject missing, automated, system, worker, or AI actors on sensitive mutations."""
    if actor is None or not actor.is_human_admin:
        raise SettingsActorForbiddenError(
            "This operation requires an authenticated human administrator session."
        )
    return actor
