"""Redacted wrapper for sensitive in-memory secret strings.

Important memory-safety note:
Python ``str`` and ``bytes`` objects are immutable and managed by the runtime
allocator and garbage collector. This wrapper prevents accidental exposure
through ``repr()``, ``str()``, formatting, pickling, or attribute dumps, and
provides constant-time comparison, but it does NOT claim reliable zeroization
of secret bytes in Python process memory.
"""

from __future__ import annotations

import hmac
from typing import Any

REDACTED_PLACEHOLDER = "[REDACTED]"
API_KEY_SECRET_KIND = "api_key"
API_KEY_HINT_MIN_LENGTH = 12


class SecretValue:
    """Immutable, redacted-by-default container for secret text values."""

    __slots__ = ("_value",)

    def __init__(self, value: str) -> None:
        if not isinstance(value, str):
            raise TypeError("SecretValue must wrap a str.")
        object.__setattr__(self, "_value", value)

    def reveal(self) -> str:
        """Explicitly return the underlying secret string."""
        return self._value

    def compare(self, other: SecretValue | str) -> bool:
        """Compare against another secret using a constant-time digest check."""
        if isinstance(other, SecretValue):
            candidate = other._value
        elif isinstance(other, str):
            candidate = other
        else:
            return False
        return hmac.compare_digest(
            self._value.encode("utf-8"),
            candidate.encode("utf-8"),
        )

    def hint(self, *, secret_kind: str) -> str | None:
        """Return a trailing 4-character hint only for long API keys.

        OAuth tokens, client secrets, PKCE verifiers, and short API keys
        always return ``None``.
        """
        if secret_kind != API_KEY_SECRET_KIND:
            return None
        if len(self._value) < API_KEY_HINT_MIN_LENGTH:
            return None
        return f"...{self._value[-4:]}"

    def __repr__(self) -> str:
        return REDACTED_PLACEHOLDER

    def __str__(self) -> str:
        return REDACTED_PLACEHOLDER

    def __format__(self, format_spec: str) -> str:
        return REDACTED_PLACEHOLDER

    def __bool__(self) -> bool:
        return bool(self._value)

    def __len__(self) -> int:
        return len(self._value)

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, SecretValue):
            return NotImplemented
        return self.compare(other)

    def __hash__(self) -> int:
        raise TypeError("SecretValue is unhashable.")

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError("SecretValue is immutable.")

    def __delattr__(self, name: str) -> None:
        raise AttributeError("SecretValue is immutable.")

    def __reduce__(self) -> Any:
        raise TypeError("SecretValue cannot be pickled or serialized directly.")

    def __copy__(self) -> SecretValue:
        return SecretValue(self._value)

    def __deepcopy__(self, memo: dict[int, Any]) -> SecretValue:
        return SecretValue(self._value)
