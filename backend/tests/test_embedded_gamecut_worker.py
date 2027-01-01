from __future__ import annotations

import threading

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_embedded_gamecut_worker_starts_and_stops_with_api_lifespan(
    test_settings: Settings,
    monkeypatch,
) -> None:
    started = threading.Event()
    stopped = threading.Event()

    class FakeGameCutWorker:
        def __init__(self, session_factory, *, settings, worker_id=None) -> None:
            assert session_factory is not None
            assert settings.gamecut_worker_enabled is True

        def run_forever(self) -> None:
            started.set()
            stopped.wait(timeout=5)

        def request_stop(self) -> None:
            stopped.set()

    monkeypatch.setattr("app.main.GameCutWorker", FakeGameCutWorker)
    settings = test_settings.model_copy(update={"gamecut_worker_enabled": True})
    application = create_app(settings)

    with TestClient(application):
        assert started.wait(timeout=2)

    assert stopped.is_set()
    assert application.state.gamecut_worker is None
    assert application.state.gamecut_worker_thread is None


def test_embedded_gamecut_worker_is_disabled_by_default(
    test_settings: Settings,
    monkeypatch,
) -> None:
    class UnexpectedGameCutWorker:
        def __init__(self, *args, **kwargs) -> None:
            raise AssertionError("Worker must not start when GAMECUT_WORKER_ENABLED is false.")

    monkeypatch.setattr("app.main.GameCutWorker", UnexpectedGameCutWorker)
    application = create_app(test_settings)

    with TestClient(application):
        assert application.state.gamecut_worker is None
        assert application.state.gamecut_worker_thread is None
