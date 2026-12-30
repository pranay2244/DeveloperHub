from __future__ import annotations

import json
import re
import socket
import time
import urllib.error
import urllib.request
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol
from urllib.parse import urlparse

from app.core.config import Settings

_BEARER_RE = re.compile(r"(?i)(bearer\s+)[^\s,;\"']+")
_KEY_VALUE_SECRET_RE = re.compile(
    r"(?i)((?:api[_-]?key|authorization|x-api-key|secret|token)\s*[:=]\s*)([^\s,;\"']+)"
)
_SK_TOKEN_RE = re.compile(r"\bsk-[A-Za-z0-9_\-]{12,}\b")


def redact_sensitive_text(
    text: str,
    *,
    secrets: Sequence[str] = (),
    max_length: int = 1000,
) -> str:
    """Redact credentials/tokens from error messages and truncate safely."""
    cleaned = str(text or "")
    for secret in secrets:
        value = (secret or "").strip()
        if value:
            cleaned = cleaned.replace(value, "[REDACTED]")
    cleaned = _BEARER_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = _KEY_VALUE_SECRET_RE.sub(r"\1[REDACTED]", cleaned)
    cleaned = _SK_TOKEN_RE.sub("[REDACTED]", cleaned)
    cleaned = cleaned.strip()
    if len(cleaned) > max_length:
        return cleaned[: max(0, max_length - 3)] + "..."
    return cleaned


class AIApiError(Exception):
    """Base error raised by AI provider clients with stable error codes."""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        retryable: bool = False,
        status_code: int = 502,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable
        self.status_code = status_code
        self.metrics_json = metrics_json


class AIConfigError(AIApiError):
    def __init__(self, message: str, *, code: str = "ai_not_configured") -> None:
        super().__init__(code, message, retryable=False, status_code=503)


class AIModelNotFoundError(AIApiError):
    def __init__(
        self,
        message: str,
        *,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            "ai_model_not_found",
            message,
            retryable=False,
            status_code=422,
            metrics_json=metrics_json,
        )


class AIAuthError(AIApiError):
    def __init__(
        self,
        message: str,
        *,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            "ai_auth_error",
            message,
            retryable=False,
            status_code=502,
            metrics_json=metrics_json,
        )


class AIRateLimitError(AIApiError):
    def __init__(
        self,
        message: str,
        *,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            "ai_rate_limited",
            message,
            retryable=True,
            status_code=429,
            metrics_json=metrics_json,
        )


class AITimeoutError(AIApiError):
    def __init__(
        self,
        message: str,
        *,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            "ai_timeout",
            message,
            retryable=True,
            status_code=504,
            metrics_json=metrics_json,
        )


class AIConnectionError(AIApiError):
    def __init__(
        self,
        message: str,
        *,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            "ai_connection_failed",
            message,
            retryable=True,
            status_code=503,
            metrics_json=metrics_json,
        )


class AIInvalidResponseError(AIApiError):
    def __init__(
        self,
        message: str,
        *,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            "ai_invalid_response",
            message,
            retryable=False,
            status_code=502,
            metrics_json=metrics_json,
        )


class AIUpstreamError(AIApiError):
    def __init__(
        self,
        message: str,
        *,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(
            "ai_upstream_error",
            message,
            retryable=True,
            status_code=502,
            metrics_json=metrics_json,
        )


@dataclass(frozen=True)
class AICompletionRequest:
    system_prompt: str
    user_prompt: str
    json_schema: dict[str, Any] | None = None
    max_output_tokens: int = 2048
    timeout_seconds: float = 60.0
    model: str | None = None
    temperature: float = 0.2


@dataclass(frozen=True)
class AICompletionResponse:
    raw_text: str
    provider: str
    model_name: str
    input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    estimated_cost_usd: float | None = None
    duration_ms: int = 0
    raw_metadata: dict[str, Any] = field(default_factory=dict)


class AIClient(Protocol):
    """Provider-agnostic interface for structured JSON completions."""

    provider: str
    model_name: str

    def generate_json(self, request: AICompletionRequest) -> AICompletionResponse: ...


def _to_non_negative_int(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value if value >= 0 else None


def _classify_ollama_http_error(
    status: int,
    body_text: str,
    *,
    model: str,
    secrets: Sequence[str],
    duration_ms: int,
) -> AIApiError:
    message = f"Ollama request failed with HTTP {status}."
    try:
        payload = json.loads(body_text)
        if isinstance(payload, dict) and isinstance(payload.get("error"), str):
            raw_err = payload["error"].strip()
            if raw_err:
                message = raw_err
    except (json.JSONDecodeError, AttributeError):
        if body_text.strip():
            message = body_text.strip()

    safe_message = redact_sensitive_text(message, secrets=secrets, max_length=600)
    metrics = {"duration_ms": duration_ms, "http_status": status, "provider": "ollama", "model_name": model}
    lowered = safe_message.lower()

    if status == 404 or ("model" in lowered and "not found" in lowered):
        return AIModelNotFoundError(
            f"Ollama model '{model}' is not available: {safe_message}",
            metrics_json=metrics,
        )
    if status in (401, 403):
        return AIAuthError(
            f"Ollama authentication/authorization failed ({status}): {safe_message}",
            metrics_json=metrics,
        )
    if status == 429:
        return AIRateLimitError(
            f"Ollama rate limit exceeded ({status}): {safe_message}",
            metrics_json=metrics,
        )
    if status >= 500:
        return AIUpstreamError(
            f"Ollama server error ({status}): {safe_message}",
            metrics_json=metrics,
        )
    return AIConfigError(
        f"Ollama rejected request ({status}): {safe_message}",
        code="ai_request_rejected",
    )


class OllamaClient:
    """Native Ollama HTTP client (/api/chat) with explicit timeouts and structured JSON output."""

    provider = "ollama"

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        timeout_seconds: float = 60.0,
        api_key: str = "",
    ) -> None:
        cleaned_url = base_url.strip().rstrip("/")
        parsed = urlparse(cleaned_url)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
            raise AIConfigError("AI_BASE_URL must be a valid http:// or https:// URL.")
        cleaned_model = model.strip()
        if not cleaned_model:
            raise AIConfigError("AI_MODEL must be explicitly configured.")
        self.base_url = cleaned_url
        self.model_name = cleaned_model
        self.default_timeout_seconds = max(1.0, float(timeout_seconds))
        self._api_key = api_key.strip()

    def generate_json(self, request: AICompletionRequest) -> AICompletionResponse:
        model = (request.model or self.model_name).strip()
        if not model:
            raise AIConfigError("AI_MODEL must be explicitly configured.")

        timeout = max(1.0, min(float(request.timeout_seconds), self.default_timeout_seconds))
        endpoint = f"{self.base_url}/api/chat"
        body: dict[str, Any] = {
            "model": model,
            "stream": False,
            "format": request.json_schema if request.json_schema is not None else "json",
            "messages": [
                {"role": "system", "content": request.system_prompt},
                {"role": "user", "content": request.user_prompt},
            ],
            "options": {
                "temperature": request.temperature,
                "num_predict": max(1, int(request.max_output_tokens)),
            },
        }
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"

        http_req = urllib.request.Request(
            endpoint,
            data=json.dumps(body).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        secrets = (self._api_key,) if self._api_key else ()
        started = time.monotonic()

        try:
            with urllib.request.urlopen(http_req, timeout=timeout) as resp:
                raw_bytes = resp.read()
        except urllib.error.HTTPError as exc:
            elapsed_ms = int((time.monotonic() - started) * 1000)
            error_body = ""
            try:
                error_body = exc.read().decode("utf-8", errors="replace")
            except Exception:
                error_body = ""
            raise _classify_ollama_http_error(
                exc.code,
                error_body,
                model=model,
                secrets=secrets,
                duration_ms=elapsed_ms,
            ) from exc
        except (TimeoutError, socket.timeout) as exc:
            elapsed_ms = int((time.monotonic() - started) * 1000)
            raise AITimeoutError(
                f"Ollama request timed out after {timeout:.1f}s.",
                metrics_json={
                    "duration_ms": elapsed_ms,
                    "timeout_seconds": timeout,
                    "provider": self.provider,
                    "model_name": model,
                },
            ) from exc
        except urllib.error.URLError as exc:
            elapsed_ms = int((time.monotonic() - started) * 1000)
            metrics = {"duration_ms": elapsed_ms, "provider": self.provider, "model_name": model}
            if isinstance(exc.reason, (TimeoutError, socket.timeout)):
                raise AITimeoutError(
                    f"Ollama request timed out after {timeout:.1f}s.",
                    metrics_json={**metrics, "timeout_seconds": timeout},
                ) from exc
            reason_text = redact_sensitive_text(str(exc.reason), secrets=secrets, max_length=400)
            raise AIConnectionError(
                f"Could not connect to Ollama: {reason_text}",
                metrics_json=metrics,
            ) from exc

        elapsed_ms = int((time.monotonic() - started) * 1000)
        try:
            decoded = raw_bytes.decode("utf-8")
            envelope = json.loads(decoded)
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise AIInvalidResponseError(
                f"Ollama returned invalid JSON response envelope: {exc}",
                metrics_json={"duration_ms": elapsed_ms, "provider": self.provider, "model_name": model},
            ) from exc

        if not isinstance(envelope, dict):
            raise AIInvalidResponseError(
                "Ollama response envelope must be a JSON object.",
                metrics_json={"duration_ms": elapsed_ms, "provider": self.provider, "model_name": model},
            )

        if isinstance(envelope.get("error"), str) and envelope["error"].strip():
            safe_err = redact_sensitive_text(envelope["error"], secrets=secrets, max_length=600)
            metrics = {"duration_ms": elapsed_ms, "provider": self.provider, "model_name": model}
            if "model" in safe_err.lower() and "not found" in safe_err.lower():
                raise AIModelNotFoundError(
                    f"Ollama model '{model}' is not available: {safe_err}",
                    metrics_json=metrics,
                )
            raise AIUpstreamError(f"Ollama returned an error: {safe_err}", metrics_json=metrics)

        message_obj = envelope.get("message")
        content = message_obj.get("content") if isinstance(message_obj, dict) else None
        if not isinstance(content, str) or not content.strip():
            raise AIInvalidResponseError(
                "Ollama response did not contain a non-empty message.content string.",
                metrics_json={"duration_ms": elapsed_ms, "provider": self.provider, "model_name": model},
            )

        input_tokens = _to_non_negative_int(envelope.get("prompt_eval_count"))
        output_tokens = _to_non_negative_int(envelope.get("eval_count"))
        total_tokens = (
            input_tokens + output_tokens
            if input_tokens is not None and output_tokens is not None
            else None
        )
        returned_model = (
            str(envelope.get("model")).strip()
            if isinstance(envelope.get("model"), str) and envelope["model"].strip()
            else model
        )
        raw_meta: dict[str, Any] = {}
        for key in ("done_reason", "total_duration", "load_duration", "eval_duration"):
            if key in envelope:
                raw_meta[key] = envelope[key]

        return AICompletionResponse(
            raw_text=content,
            provider=self.provider,
            model_name=returned_model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            total_tokens=total_tokens,
            estimated_cost_usd=0.0,
            duration_ms=elapsed_ms,
            raw_metadata=raw_meta,
        )


def build_ai_client(settings: Settings) -> AIClient:
    """Construct the configured server-side AI client or fail closed if misconfigured."""
    err = settings.ai_configuration_error()
    if err is not None:
        raise AIConfigError(err)

    provider = settings.effective_ai_provider
    if provider == "ollama":
        return OllamaClient(
            base_url=settings.ai_base_url,
            model=settings.ai_model,
            timeout_seconds=settings.ai_request_timeout_seconds,
            api_key=settings.ai_api_key,
        )
    raise AIConfigError(f"Unsupported AI provider '{provider}'.")
