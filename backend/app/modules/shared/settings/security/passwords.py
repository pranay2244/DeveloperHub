"""Passphrase hashing and constant-time verification using stdlib scrypt."""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import secrets

SCRYPT_ALG = "scrypt"
SCRYPT_N = 16384  # 2^14
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 32
SCRYPT_SALT_BYTES = 16
SCRYPT_MAXMEM = 64 * 1024 * 1024  # 64 MiB

# Bounded parameter ceilings to prevent DoS when verifying stored hashes.
_MAX_SCRYPT_N = 1 << 20
_MAX_SCRYPT_R = 32
_MAX_SCRYPT_P = 16


def _b64_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64_decode(encoded: str) -> bytes:
    padding = "=" * ((4 - (len(encoded) % 4)) % 4)
    return base64.urlsafe_b64decode((encoded + padding).encode("ascii"))


def hash_passphrase(passphrase: str) -> tuple[str, str]:
    """Hash an admin passphrase with scrypt and return ``(encoded_hash, algorithm)``."""
    if not isinstance(passphrase, str) or not passphrase:
        raise ValueError("Passphrase must be a non-empty string.")
    salt = secrets.token_bytes(SCRYPT_SALT_BYTES)
    digest = hashlib.scrypt(
        passphrase.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        maxmem=SCRYPT_MAXMEM,
        dklen=SCRYPT_DKLEN,
    )
    encoded = (
        f"{SCRYPT_ALG}${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}"
        f"${_b64_encode(salt)}${_b64_encode(digest)}"
    )
    return encoded, SCRYPT_ALG


def verify_passphrase(passphrase: str, encoded_hash: str) -> bool:
    """Verify a candidate passphrase against a stored scrypt hash in constant time."""
    if not isinstance(passphrase, str) or not isinstance(encoded_hash, str):
        return False
    parts = encoded_hash.split("$")
    if len(parts) != 6 or parts[0] != SCRYPT_ALG:
        return False
    try:
        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        if n < 2 or (n & (n - 1)) != 0 or n > _MAX_SCRYPT_N:
            return False
        if r < 1 or r > _MAX_SCRYPT_R or p < 1 or p > _MAX_SCRYPT_P:
            return False
        salt = _b64_decode(parts[4])
        expected = _b64_decode(parts[5])
        if len(salt) < 8 or not expected:
            return False
        derived = hashlib.scrypt(
            passphrase.encode("utf-8"),
            salt=salt,
            n=n,
            r=r,
            p=p,
            maxmem=SCRYPT_MAXMEM,
            dklen=len(expected),
        )
    except (ValueError, binascii.Error, OverflowError):
        return False
    return hmac.compare_digest(derived, expected)


def verify_env_passphrase(candidate: str, configured: str) -> bool:
    """Compare candidate against SETTINGS_ADMIN_PASSPHRASE via constant-time digest check."""
    if not isinstance(candidate, str) or not isinstance(configured, str):
        return False
    if not configured:
        return False
    cand_digest = hashlib.sha256(candidate.encode("utf-8")).digest()
    conf_digest = hashlib.sha256(configured.encode("utf-8")).digest()
    return hmac.compare_digest(cand_digest, conf_digest)
