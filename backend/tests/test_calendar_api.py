from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.modules.calendar.services import (
    CalendarConflictError,
    CalendarNotFoundError,
    CalendarValidationError,
    cancel_source_event,
    create_source_event,
    list_source_events,
    update_source_event,
)


def _event_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "title": "Record Gameplay Session",
        "description": "Capture boss fight footage for episode 4",
        "service": "gamecut",
        "event_type": "production",
        "status": "scheduled",
        "start_at": "2026-12-28T14:00:00Z",
        "end_at": "2026-12-28T16:00:00Z",
        "all_day": False,
        "timezone": "UTC",
        "location": "Studio A",
        "external_url": "https://example.com/sessions/4",
        "metadata_json": {"episode": 4},
    }
    payload.update(overrides)
    return payload


def _create(client: TestClient, **overrides: object) -> dict[str, object]:
    resp = client.post("/api/calendar/events", json=_event_payload(**overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_openapi_registers_all_calendar_endpoints(client: TestClient) -> None:
    schema = client.get("/openapi.json").json()
    paths = schema["paths"]
    assert "/api/calendar/events" in paths
    assert "post" in paths["/api/calendar/events"]
    assert "get" in paths["/api/calendar/events"]
    assert "/api/calendar/events/{event_id}" in paths
    for method in ("get", "patch", "delete"):
        assert method in paths["/api/calendar/events/{event_id}"]
    assert "patch" in paths["/api/calendar/events/{event_id}/status"]
    assert "get" in paths["/api/calendar/sources/{source_type}/{source_id}/events"]


def test_crud_lifecycle_create_retrieve_list_update_delete(client: TestClient) -> None:
    created = _create(
        client,
        source_type="gamecut_production",
        source_id="prod-101",
    )
    event_id = created["id"]
    assert created["title"] == "Record Gameplay Session"
    assert created["service"] == "gamecut"
    assert created["event_type"] == "production"
    assert created["status"] == "scheduled"
    assert created["source_type"] == "gamecut_production"
    assert created["source_id"] == "prod-101"
    assert created["metadata_json"] == {"episode": 4}
    assert created["start_at"].endswith(("Z", "+00:00"))
    assert created["created_at"].endswith(("Z", "+00:00"))
    assert created["updated_at"].endswith(("Z", "+00:00"))

    fetched = client.get(f"/api/calendar/events/{event_id}")
    assert fetched.status_code == 200
    assert fetched.json()["id"] == event_id

    listed = client.get("/api/calendar/events")
    assert listed.status_code == 200
    body = listed.json()
    assert body["total"] == 1
    assert len(body["items"]) == 1
    assert body["items"][0]["id"] == event_id

    updated = client.patch(
        f"/api/calendar/events/{event_id}",
        json={"title": "Record Final Gameplay"},
    )
    assert updated.status_code == 200
    assert updated.json()["title"] == "Record Final Gameplay"
    assert updated.json()["description"] == "Capture boss fight footage for episode 4"
    assert updated.json()["source_type"] == "gamecut_production"

    deleted = client.delete(f"/api/calendar/events/{event_id}")
    assert deleted.status_code == 204
    assert deleted.content == b""

    after = client.get(f"/api/calendar/events/{event_id}")
    assert after.status_code == 404
    assert after.json()["code"] == "not_found"


def test_missing_event_returns_404(client: TestClient) -> None:
    assert client.get("/api/calendar/events/9999").status_code == 404
    assert client.patch("/api/calendar/events/9999", json={"title": "Nope"}).status_code == 404
    assert client.patch("/api/calendar/events/9999/status", json={"status": "cancelled"}).status_code == 404
    assert client.delete("/api/calendar/events/9999").status_code == 404


@pytest.mark.parametrize(
    "overrides",
    [
        {"service": "youtube"},
        {"event_type": "party"},
        {"status": "pending"},
        {"timezone": "Mars/Olympus_Mons"},
        {"timezone": " UTC"},
        {"timezone": "UTC "},
        {"all_day": "yes"},
        {"all_day": 1},
        {"title": "   "},
        {"start_at": "2026-12-28T16:00:00Z", "end_at": "2026-12-28T15:00:00Z"},
        {"source_type": "gamecut_production"},
        {"source_id": "123"},
        {"source_type": "   ", "source_id": "123"},
        {"id": 42},
        {"created_at": "2026-01-01T00:00:00Z"},
        {"updated_at": "2026-01-01T00:00:00Z"},
    ],
)
def test_invalid_create_payloads_return_422(client: TestClient, overrides: dict[str, object]) -> None:
    resp = client.post("/api/calendar/events", json=_event_payload(**overrides))
    assert resp.status_code == 422, f"Expected 422 for {overrides}, got {resp.status_code}: {resp.text}"


def test_invalid_query_filters_and_date_range_return_422(client: TestClient) -> None:
    assert client.get("/api/calendar/events", params={"service": "invalid"}).status_code == 422
    assert client.get("/api/calendar/events", params={"event_type": "invalid"}).status_code == 422
    assert client.get("/api/calendar/events", params={"status": "pending"}).status_code == 422
    resp = client.get(
        "/api/calendar/events",
        params={
            "start_at_from": "2026-12-30T00:00:00Z",
            "start_at_to": "2026-12-28T00:00:00Z",
        },
    )
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"


def test_status_endpoint_and_validation(client: TestClient) -> None:
    created = _create(client)
    event_id = created["id"]

    completed = client.patch(f"/api/calendar/events/{event_id}/status", json={"status": "completed"})
    assert completed.status_code == 200
    assert completed.json()["status"] == "completed"

    cancelled = client.patch(f"/api/calendar/events/{event_id}/status", json={"status": "cancelled"})
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"

    scheduled = client.patch(f"/api/calendar/events/{event_id}/status", json={"status": "scheduled"})
    assert scheduled.status_code == 200
    assert scheduled.json()["status"] == "scheduled"

    invalid = client.patch(f"/api/calendar/events/{event_id}/status", json={"status": "archived"})
    assert invalid.status_code == 422


def test_partial_patch_explicit_null_and_immutable_fields(client: TestClient) -> None:
    created = _create(
        client,
        source_type="codeacademy_content",
        source_id="ep-12",
    )
    event_id = created["id"]

    # Omitted fields stay intact.
    p1 = client.patch(f"/api/calendar/events/{event_id}", json={"location": "Remote"})
    assert p1.status_code == 200
    body1 = p1.json()
    assert body1["location"] == "Remote"
    assert body1["description"] == "Capture boss fight footage for episode 4"
    assert body1["end_at"] is not None
    assert body1["source_type"] == "codeacademy_content"
    assert body1["source_id"] == "ep-12"

    # Explicit null clears nullable fields.
    p2 = client.patch(
        f"/api/calendar/events/{event_id}",
        json={
            "description": None,
            "location": None,
            "external_url": None,
            "metadata_json": None,
            "end_at": None,
        },
    )
    assert p2.status_code == 200
    body2 = p2.json()
    assert body2["description"] is None
    assert body2["location"] is None
    assert body2["external_url"] is None
    assert body2["metadata_json"] is None
    assert body2["end_at"] is None

    # Explicit null on required/non-nullable fields returns 422.
    for field in ("title", "service", "event_type", "status", "start_at", "all_day", "timezone"):
        resp = client.patch(f"/api/calendar/events/{event_id}", json={field: None})
        assert resp.status_code == 422, f"Expected 422 for {field}=None"

    # Immutable fields are forbidden on PATCH.
    for field, value in (("id", 999), ("created_at", "2026-01-01T00:00:00Z"), ("updated_at", "2026-01-01T00:00:00Z")):
        assert client.patch(f"/api/calendar/events/{event_id}", json={field: value}).status_code == 422

    # Partial clearing of only one source field fails validation.
    assert client.patch(f"/api/calendar/events/{event_id}", json={"source_id": None}).status_code == 422

    # Clearing both source fields together succeeds.
    cleared = client.patch(
        f"/api/calendar/events/{event_id}",
        json={"source_type": None, "source_id": None},
    )
    assert cleared.status_code == 200
    assert cleared.json()["source_type"] is None
    assert cleared.json()["source_id"] is None


def test_patch_validates_merged_start_end_window(client: TestClient) -> None:
    created = _create(
        client,
        start_at="2026-12-28T14:00:00Z",
        end_at="2026-12-28T16:00:00Z",
    )
    event_id = created["id"]

    # Moving start_at past existing end_at -> 422.
    resp1 = client.patch(f"/api/calendar/events/{event_id}", json={"start_at": "2026-12-28T17:00:00Z"})
    assert resp1.status_code == 422

    # Moving end_at before existing start_at -> 422.
    resp2 = client.patch(f"/api/calendar/events/{event_id}", json={"end_at": "2026-12-28T13:00:00Z"})
    assert resp2.status_code == 422


def test_filtering_by_service_event_type_status_and_search(client: TestClient) -> None:
    _create(
        client,
        title="GameCut Render Cut",
        description="Finalize highlight reel",
        service="gamecut",
        event_type="production",
        status="scheduled",
        start_at="2026-12-28T09:00:00Z",
    )
    _create(
        client,
        title="CodeAcademy Publish",
        description="Release SQL deep dive tutorial",
        service="codeacademy",
        event_type="publishing",
        status="completed",
        start_at="2026-12-28T11:00:00Z",
    )
    _create(
        client,
        title="Weekly DevHub Sync",
        description="Plan 100%_coverage milestone",
        service="developerhub",
        event_type="meeting",
        status="cancelled",
        start_at="2026-12-28T13:00:00Z",
    )

    assert client.get("/api/calendar/events", params={"service": "gamecut"}).json()["total"] == 1
    assert client.get("/api/calendar/events", params={"service": "codeacademy"}).json()["total"] == 1
    assert client.get("/api/calendar/events", params={"event_type": "meeting"}).json()["total"] == 1
    assert client.get("/api/calendar/events", params={"status": "completed"}).json()["total"] == 1
    assert client.get("/api/calendar/events", params={"event_type": "publishing", "status": "completed"}).json()["total"] == 1
    assert client.get("/api/calendar/events", params={"event_type": "publishing", "status": "scheduled"}).json()["total"] == 0

    # Search matches title and description case-insensitively and escapes SQL LIKE wildcards.
    by_title = client.get("/api/calendar/events", params={"search": "render cut"}).json()
    assert by_title["total"] == 1
    assert by_title["items"][0]["service"] == "gamecut"

    by_desc = client.get("/api/calendar/events", params={"search": "SQL DEEP DIVE"}).json()
    assert by_desc["total"] == 1
    assert by_desc["items"][0]["service"] == "codeacademy"

    by_literal_wildcard = client.get("/api/calendar/events", params={"search": "100%_coverage"}).json()
    assert by_literal_wildcard["total"] == 1
    assert by_literal_wildcard["items"][0]["service"] == "developerhub"


def test_date_range_overlap_and_point_in_time_semantics(client: TestClient) -> None:
    # Query window: [2026-12-28T10:00:00Z, 2026-12-28T12:00:00Z]
    _create(client, title="Before Window", start_at="2026-12-28T08:00:00Z", end_at="2026-12-28T09:59:59Z")
    _create(client, title="Ends Inside", start_at="2026-12-28T09:00:00Z", end_at="2026-12-28T10:30:00Z")
    _create(client, title="Spans Across", start_at="2026-12-28T07:00:00Z", end_at="2026-12-28T18:00:00Z")
    _create(client, title="Point Inside", start_at="2026-12-28T11:00:00Z", end_at=None)
    _create(client, title="Point Outside", start_at="2026-12-28T12:00:01Z", end_at=None)
    _create(client, title="Starts Inside", start_at="2026-12-28T11:30:00Z", end_at="2026-12-28T14:00:00Z")
    _create(client, title="After Window", start_at="2026-12-28T12:30:00Z", end_at="2026-12-28T13:30:00Z")

    resp = client.get(
        "/api/calendar/events",
        params={
            "start_at_from": "2026-12-28T10:00:00Z",
            "start_at_to": "2026-12-28T12:00:00Z",
        },
    )
    assert resp.status_code == 200
    titles = [item["title"] for item in resp.json()["items"]]
    assert titles == ["Spans Across", "Ends Inside", "Point Inside", "Starts Inside"]
    assert resp.json()["total"] == 4


def test_pagination_ordering(client: TestClient) -> None:
    base = datetime(2026, 12, 28, 8, 0, tzinfo=timezone.utc)
    for idx in range(5):
        _create(
            client,
            title=f"Event {idx}",
            start_at=(base + timedelta(hours=idx)).isoformat(),
            end_at=None,
        )

    page1 = client.get("/api/calendar/events", params={"limit": 2, "offset": 0}).json()
    assert page1["total"] == 5
    assert page1["limit"] == 2
    assert page1["offset"] == 0
    assert [i["title"] for i in page1["items"]] == ["Event 0", "Event 1"]

    page2 = client.get("/api/calendar/events", params={"limit": 2, "offset": 2}).json()
    assert page2["total"] == 5
    assert [i["title"] for i in page2["items"]] == ["Event 2", "Event 3"]

    page3 = client.get("/api/calendar/events", params={"limit": 2, "offset": 4}).json()
    assert page3["total"] == 5
    assert [i["title"] for i in page3["items"]] == ["Event 4"]


def test_source_lookup_duplicate_conflict_and_multiple_schedules(client: TestClient) -> None:
    first = _create(
        client,
        title="Publish Cut",
        service="gamecut",
        event_type="publishing",
        start_at="2026-12-29T18:00:00Z",
        end_at=None,
        source_type="gamecut_production",
        source_id="77",
    )
    # Different event_type for same source -> allowed.
    _create(
        client,
        title="Render Cut",
        service="gamecut",
        event_type="production",
        start_at="2026-12-29T14:00:00Z",
        end_at=None,
        source_type="gamecut_production",
        source_id="77",
    )
    # Same event_type, different start_at for same source -> allowed.
    _create(
        client,
        title="Rescheduled Render",
        service="gamecut",
        event_type="production",
        start_at="2026-12-30T14:00:00Z",
        end_at=None,
        source_type="gamecut_production",
        source_id="77",
    )
    # Unrelated source event to ensure isolation.
    _create(
        client,
        title="Other Source Event",
        service="codeacademy",
        event_type="deadline",
        start_at="2026-12-28T09:00:00Z",
        end_at=None,
        source_type="codeacademy_topic",
        source_id="99",
    )

    # Exact duplicate (source_type, source_id, event_type, start_at) via HTTP POST -> 409 Conflict.
    dup = client.post(
        "/api/calendar/events",
        json=_event_payload(
            title="Duplicate Publish Cut",
            service="gamecut",
            event_type="publishing",
            start_at="2026-12-29T18:00:00Z",
            end_at=None,
            source_type="gamecut_production",
            source_id="77",
        ),
    )
    assert dup.status_code == 409
    assert dup.json()["code"] == "conflict"

    # Lookup returns only source 77 ordered by start_at ascending.
    lookup = client.get("/api/calendar/sources/gamecut_production/77/events")
    assert lookup.status_code == 200
    body = lookup.json()
    assert body["total"] == 3
    assert [i["title"] for i in body["items"]] == ["Render Cut", "Publish Cut", "Rescheduled Render"]

    # Updating another event to collide with first -> 409.
    collide = client.patch(
        f"/api/calendar/events/{body['items'][2]['id']}",
        json={"event_type": first["event_type"], "start_at": first["start_at"]},
    )
    assert collide.status_code == 409


def test_utc_normalization_across_offsets(client: TestClient) -> None:
    # 2026-12-28T09:30:00-05:00 == 2026-12-28T14:30:00Z
    created = _create(
        client,
        title="Cross-TZ Event",
        start_at="2026-12-28T09:30:00-05:00",
        end_at="2026-12-28T21:00:00+05:30",  # 2026-12-28T15:30:00Z
        timezone="America/New_York",
        source_type="developerhub_release",
        source_id="v1.0",
    )
    assert datetime.fromisoformat(created["start_at"].replace("Z", "+00:00")) == datetime(
        2026, 12, 28, 14, 30, tzinfo=timezone.utc
    )
    assert datetime.fromisoformat(created["end_at"].replace("Z", "+00:00")) == datetime(
        2026, 12, 28, 15, 30, tzinfo=timezone.utc
    )
    assert created["timezone"] == "America/New_York"

    # Duplicate expressed in UTC matches the stored -05:00 instant -> 409.
    dup = client.post(
        "/api/calendar/events",
        json=_event_payload(
            start_at="2026-12-28T14:30:00Z",
            end_at=None,
            source_type="developerhub_release",
            source_id="v1.0",
        ),
    )
    assert dup.status_code == 409

    # Overlap filter expressed with a different offset hits the event cleanly.
    hits = client.get(
        "/api/calendar/events",
        params={
            "start_at_from": "2026-12-28T10:00:00-05:00",  # 15:00Z
            "start_at_to": "2026-12-28T10:15:00-05:00",  # 15:15Z
        },
    ).json()
    assert hits["total"] == 1
    assert hits["items"][0]["id"] == created["id"]


def test_integration_service_methods_idempotent_update_cancel_and_isolation(
    db_session_factory: sessionmaker[Session],
) -> None:
    t1 = datetime(2026, 12, 28, 14, 0, tzinfo=timezone.utc)
    t2 = datetime(2026, 12, 29, 14, 0, tzinfo=timezone.utc)

    with db_session_factory() as db:
        unrelated = create_source_event(
            db,
            source_type="codeacademy_run",
            source_id="run-1",
            title="Unrelated Recording",
            service="codeacademy",
            event_type="production",
            start_at=t1,
        )
        ev1 = create_source_event(
            db,
            source_type="gamecut_production",
            source_id="gc-50",
            title="Edit Pass",
            service="gamecut",
            event_type="production",
            start_at=t1,
            end_at=t1 + timedelta(hours=2),
        )
        # Repeated creation with exact same key is safe, deterministic, and does not overwrite.
        ev1_repeat = create_source_event(
            db,
            source_type="gamecut_production",
            source_id="gc-50",
            title="Should Not Overwrite",
            service="gamecut",
            event_type="production",
            start_at=datetime(2026, 12, 28, 9, 0, tzinfo=timezone(timedelta(hours=-5))),
        )
        assert ev1_repeat.id == ev1.id
        assert ev1_repeat.title == "Edit Pass"

        # Second schedule for same source is allowed.
        ev2 = create_source_event(
            db,
            source_type="gamecut_production",
            source_id="gc-50",
            title="Publish Drop",
            service="gamecut",
            event_type="publishing",
            start_at=t2,
        )
        assert ev2.id != ev1.id

        items, total = list_source_events(db, "gamecut_production", "gc-50")
        assert total == 2
        assert [item.id for item in items] == [ev1.id, ev2.id]

        # Ambiguous selector raises CalendarConflictError rather than modifying wrong event.
        with pytest.raises(CalendarConflictError):
            update_source_event(
                db,
                source_type="gamecut_production",
                source_id="gc-50",
                updates={"title": "Ambiguous"},
            )

        # Changing source ownership via update_source_event is rejected.
        with pytest.raises(CalendarValidationError):
            update_source_event(
                db,
                source_type="gamecut_production",
                source_id="gc-50",
                event_id=ev1.id,
                updates={"source_id": "other"},
            )

        # Targeting another source's event_id fails with CalendarNotFoundError.
        with pytest.raises(CalendarNotFoundError):
            update_source_event(
                db,
                source_type="gamecut_production",
                source_id="gc-50",
                event_id=unrelated.id,
                updates={"title": "Cross-source attack"},
            )

        # Targeted update changes only ev1.
        updated = update_source_event(
            db,
            source_type="gamecut_production",
            source_id="gc-50",
            event_type="production",
            start_at=t1,
            updates={"title": "Final Edit Pass", "description": "Color grading complete"},
        )
        assert updated.id == ev1.id
        assert updated.title == "Final Edit Pass"
        assert updated.description == "Color grading complete"

        # Targeted cancel changes only ev2.
        cancelled = cancel_source_event(
            db,
            source_type="gamecut_production",
            source_id="gc-50",
            event_id=ev2.id,
        )
        assert cancelled.status == "cancelled"
        # Calling cancel again is idempotent.
        assert cancel_source_event(db, source_type="gamecut_production", source_id="gc-50", event_id=ev2.id).status == "cancelled"

        # Verify ev1 and unrelated event remained untouched.
        refreshed_ev1 = db.get(type(ev1), ev1.id)
        refreshed_unrelated = db.get(type(unrelated), unrelated.id)
        assert refreshed_ev1 is not None and refreshed_ev1.status == "scheduled"
        assert refreshed_unrelated is not None
        assert refreshed_unrelated.title == "Unrelated Recording"
        assert refreshed_unrelated.status == "scheduled"
