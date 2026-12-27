from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.api import health as health_module


def test_health_endpoint_reports_database_status(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200

    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["database"]["status"] == "ok"
    assert payload["database"]["dialect"] == "sqlite"
    assert payload["database"]["foreign_keys"] is True
    assert payload["database"]["journal_mode"] == "wal"
    assert payload["database"]["busy_timeout_ms"] >= 5000


@pytest.mark.parametrize("origin", ["http://localhost:5173", "http://localhost:3000"])
def test_cors_allows_configured_local_origins(client: TestClient, origin: str) -> None:
    response = client.get("/api/health", headers={"Origin": origin})
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == origin


def test_cors_does_not_allow_unlisted_origin(client: TestClient) -> None:
    response = client.get("/api/health", headers={"Origin": "https://untrusted.example"})
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") is None


def test_health_endpoint_returns_503_on_database_error(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _fail_health(_db: object) -> dict[str, object]:
        raise OperationalError("SELECT 1", {}, Exception("db unavailable"))

    monkeypatch.setattr(health_module, "check_database_health", _fail_health)
    response = client.get("/api/health")
    assert response.status_code == 503

    payload = response.json()
    assert payload["status"] == "degraded"
    assert payload["database"]["status"] == "error"
    assert payload["database"]["error"] == "OperationalError"
