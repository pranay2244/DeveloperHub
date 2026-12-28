from __future__ import annotations


class GameCutServiceError(Exception):
    """Base domain error raised by GameCut services."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class NotFoundError(GameCutServiceError):
    """Raised when a requested GameCut record or referenced parent does not exist."""


class ConflictError(GameCutServiceError):
    """Raised when a write violates uniqueness or state integrity constraints."""


class RevisionConflictError(ConflictError):
    """Raised when an annotation update fails the expected_sha256 concurrency check."""

    def __init__(
        self,
        message: str,
        *,
        current_sha256: str | None,
        current_revision_number: int,
        expected_sha256: str | None,
    ) -> None:
        super().__init__(message)
        self.current_sha256 = current_sha256
        self.current_revision_number = current_revision_number
        self.expected_sha256 = expected_sha256


class CorruptedAnnotationError(ConflictError):
    """Raised when an existing annotation file cannot be safely parsed."""


class ValidationError(GameCutServiceError):
    """Raised when a request fails domain validation rules."""


class RangeNotSatisfiableError(GameCutServiceError):
    """Raised when an HTTP Range header is malformed or outside file bounds."""

    def __init__(self, message: str, *, file_size: int) -> None:
        super().__init__(message)
        self.file_size = file_size


class VolumeUnavailableError(GameCutServiceError):
    """Raised when a registered storage volume is offline or inaccessible."""


class PayloadTooLargeError(GameCutServiceError):
    """Raised when an uploaded recording exceeds the configured maximum byte size."""


class UnsupportedMediaTypeError(GameCutServiceError):
    """Raised when an uploaded file has a disallowed extension or conflicting MIME type."""
