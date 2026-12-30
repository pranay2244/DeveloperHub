from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.modules.gamecut.models import (
    AnalysisPlan,
    Evidence,
    GameplayEvent,
    Production,
    Recording,
    Transcription,
    VisualSampling,
)

PLAN_SHA = "1" * 32 + "A" * 32
PLAN_SHA_LOWER = PLAN_SHA.lower()
FRAME_SHA = "2" * 64


def _create_project(client: TestClient, name: str = "Analysis Project") -> dict:
    resp = client.post("/api/gamecut/projects", json={"name": name, "status": "active"})
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_recording(
    client: TestClient,
    *,
    filename: str = "capture_a.mkv",
    relative_path: str = "capture_a.mkv",
) -> dict:
    resp = client.post(
        "/api/gamecut/recordings",
        json={
            "filename": filename,
            "relative_path": relative_path,
            "duration_seconds": 600.0,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_production(
    client: TestClient,
    project_id: int,
    *,
    analysis_plan_id: int | None = None,
    name: str = "Prod Run 1",
) -> dict:
    resp = client.post(
        "/api/gamecut/productions",
        json={
            "project_id": project_id,
            "analysis_plan_id": analysis_plan_id,
            "name": name,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_openapi_registers_analysis_endpoints(client: TestClient) -> None:
    paths = client.get("/openapi.json").json()["paths"]
    for resource, param in [
        ("analysis-plans", "plan_id"),
        ("transcriptions", "transcription_id"),
        ("evidence", "evidence_id"),
        ("gameplay-events", "event_id"),
        ("visual-samplings", "sampling_id"),
    ]:
        assert "post" in paths[f"/api/gamecut/{resource}"]
        assert "get" in paths[f"/api/gamecut/{resource}"]
        assert "get" in paths[f"/api/gamecut/{resource}/{{{param}}}"]
        assert "patch" in paths[f"/api/gamecut/{resource}/{{{param}}}"]
        assert "delete" in paths[f"/api/gamecut/{resource}/{{{param}}}"]

    assert "get" in paths["/api/gamecut/analysis-plans/{plan_id}/results"]
    assert "get" in paths["/api/gamecut/recordings/{recording_id}/analysis"]
    assert "get" in paths["/api/gamecut/projects/{project_id}/analysis-plans"]
    assert "get" in paths["/api/gamecut/projects/{project_id}/analysis"]
    assert "get" in paths["/api/gamecut/productions/{production_id}/analysis"]


def test_analysis_plan_unique_version_and_set_null_on_delete(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    project = _create_project(client)
    recording = _create_recording(client)

    with db_session_factory() as db:
        plan_1 = AnalysisPlan(
            project_id=project["id"],
            recording_id=recording["id"],
            version=1,
            title="Plan v1",
        )
        db.add(plan_1)
        db.flush()

        # Duplicate (recording_id, version) violates unique constraint.
        db.add(
            AnalysisPlan(
                project_id=project["id"],
                recording_id=recording["id"],
                version=1,
                title="Dup Plan v1",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    # Create full linked graph via API and confirm SET NULL when deleting plan.
    plan = client.post(
        "/api/gamecut/analysis-plans",
        json={"project_id": project["id"], "recording_id": recording["id"], "title": "Plan v1"},
    ).json()
    prod = _create_production(client, project["id"], analysis_plan_id=plan["id"])
    tr = client.post(
        "/api/gamecut/transcriptions",
        json={
            "recording_id": recording["id"],
            "analysis_plan_id": plan["id"],
            "start_seconds": 0.0,
            "end_seconds": 4.0,
            "text": "Opening commentary",
        },
    ).json()
    ev = client.post(
        "/api/gamecut/evidence",
        json={
            "recording_id": recording["id"],
            "analysis_plan_id": plan["id"],
            "evidence_type": "audio_peak",
            "start_seconds": 1.0,
            "end_seconds": 2.0,
            "summary": "Peak audio",
        },
    ).json()
    ge = client.post(
        "/api/gamecut/gameplay-events",
        json={
            "recording_id": recording["id"],
            "analysis_plan_id": plan["id"],
            "evidence_id": ev["id"],
            "event_type": "boss_kill",
            "label": "Boss defeated",
            "start_seconds": 1.0,
            "end_seconds": 3.0,
        },
    ).json()
    vs = client.post(
        "/api/gamecut/visual-samplings",
        json={
            "recording_id": recording["id"],
            "analysis_plan_id": plan["id"],
            "timestamp_seconds": 2.0,
        },
    ).json()

    del_resp = client.delete(f"/api/gamecut/analysis-plans/{plan['id']}")
    assert del_resp.status_code == 204

    with db_session_factory() as db:
        assert db.get(AnalysisPlan, plan["id"]) is None
        assert db.get(Production, prod["id"]).analysis_plan_id is None
        assert db.get(Transcription, tr["id"]).analysis_plan_id is None
        assert db.get(Evidence, ev["id"]).analysis_plan_id is None
        assert db.get(GameplayEvent, ge["id"]).analysis_plan_id is None
        assert db.get(VisualSampling, vs["id"]).analysis_plan_id is None
        assert db.get(Recording, recording["id"]) is not None


def test_analysis_entities_crud_filtering_and_aggregated_reads(client: TestClient) -> None:
    proj_a = _create_project(client, name="Project A")
    proj_b = _create_project(client, name="Project B")
    rec_a = _create_recording(client, filename="rec_a.mkv", relative_path="rec_a.mkv")
    rec_b = _create_recording(client, filename="rec_b.mkv", relative_path="rec_b.mkv")

    # Auto-incremented versions for rec_a
    plan_v1 = client.post(
        "/api/gamecut/analysis-plans",
        json={
            "project_id": proj_a["id"],
            "recording_id": rec_a["id"],
            "title": "Initial Cut Plan",
            "mode": "manual",
            "status": "draft",
            "source_annotation_sha256": PLAN_SHA,
            "target_duration_seconds": 480,
            "plan_json": {"sections": ["intro", "boss"]},
        },
    )
    assert plan_v1.status_code == 201, plan_v1.text
    p1 = plan_v1.json()
    assert p1["version"] == 1
    assert p1["source_annotation_sha256"] == PLAN_SHA_LOWER

    plan_v2 = client.post(
        "/api/gamecut/analysis-plans",
        json={
            "project_id": proj_a["id"],
            "recording_id": rec_a["id"],
            "title": "Revised Cut Plan",
            "mode": "hybrid",
            "status": "approved",
        },
    )
    assert plan_v2.status_code == 201, plan_v2.text
    p2 = plan_v2.json()
    assert p2["version"] == 2

    # Duplicate explicit version returns 409
    dup = client.post(
        "/api/gamecut/analysis-plans",
        json={
            "project_id": proj_a["id"],
            "recording_id": rec_a["id"],
            "version": 1,
            "title": "Duplicate",
        },
    )
    assert dup.status_code == 409

    # Plan for Project B / Recording B (must stay isolated from Project A reads)
    plan_b = client.post(
        "/api/gamecut/analysis-plans",
        json={
            "project_id": proj_b["id"],
            "recording_id": rec_b["id"],
            "title": "Other Project Plan",
        },
    )
    assert plan_b.status_code == 201, plan_b.text

    prod_linked = _create_production(client, proj_a["id"], analysis_plan_id=p1["id"], name="Linked")
    prod_unlinked = _create_production(client, proj_a["id"], analysis_plan_id=None, name="Unlinked")

    # Create child analysis records under p1 / rec_a
    tr = client.post(
        "/api/gamecut/transcriptions",
        json={
            "recording_id": rec_a["id"],
            "analysis_plan_id": p1["id"],
            "segment_index": 0,
            "language": "en",
            "speaker": "Host",
            "start_seconds": 5.0,
            "end_seconds": 12.5,
            "text": "Watch this parry timing.",
            "confidence": 0.95,
            "words_json": [{"word": "Watch", "start": 5.0, "end": 5.4}],
        },
    )
    assert tr.status_code == 201, tr.text
    tr_id = tr.json()["id"]

    ev = client.post(
        "/api/gamecut/evidence",
        json={
            "recording_id": rec_a["id"],
            "analysis_plan_id": p1["id"],
            "evidence_type": "audio_peak",
            "start_seconds": 10.0,
            "end_seconds": 14.0,
            "confidence": 0.9,
            "score": 8.5,
            "source": "analyzer",
            "summary": "Crowd cheer / spike on parry",
            "payload_json": {"db": -1.2},
        },
    )
    assert ev.status_code == 201, ev.text
    ev_id = ev.json()["id"]

    ge = client.post(
        "/api/gamecut/gameplay-events",
        json={
            "recording_id": rec_a["id"],
            "analysis_plan_id": p1["id"],
            "evidence_id": ev_id,
            "event_type": "clutch_parry",
            "label": "Perfect parry chain",
            "start_seconds": 9.5,
            "end_seconds": 14.5,
            "severity_score": 9.0,
            "confidence": 0.92,
            "decision": "keep",
            "source": "detector",
        },
    )
    assert ge.status_code == 201, ge.text
    ge_id = ge.json()["id"]

    vs = client.post(
        "/api/gamecut/visual-samplings",
        json={
            "recording_id": rec_a["id"],
            "analysis_plan_id": p1["id"],
            "strategy": "event_window",
            "frame_index": 600,
            "timestamp_seconds": 10.0,
            "image_path": "samples/frame_600.jpg",
            "width": 1920,
            "height": 1080,
            "sha256": FRAME_SHA.upper(),
            "brightness_score": 0.65,
            "motion_score": 0.82,
            "scene_change_score": 0.4,
            "caption": "Boss windup frame",
        },
    )
    assert vs.status_code == 201, vs.text
    vs_id = vs.json()["id"]
    assert vs.json()["sha256"] == FRAME_SHA

    # List filters
    assert len(client.get(f"/api/gamecut/analysis-plans?status=approved&mode=hybrid").json()["items"]) == 1
    assert len(client.get(f"/api/gamecut/transcriptions?speaker=Host&search=parry").json()["items"]) == 1
    assert len(client.get(f"/api/gamecut/evidence?evidence_type=audio_peak&search=cheer").json()["items"]) == 1
    assert len(client.get(f"/api/gamecut/gameplay-events?evidence_id={ev_id}&decision=keep").json()["items"]) == 1
    assert len(client.get(f"/api/gamecut/visual-samplings?strategy=event_window&sha256={FRAME_SHA.upper()}").json()["items"]) == 1

    # Partial updates
    assert (
        client.patch(f"/api/gamecut/analysis-plans/{p1['id']}", json={"status": "active"}).json()["status"]
        == "active"
    )
    assert (
        client.patch(f"/api/gamecut/transcriptions/{tr_id}", json={"text": "Updated line"}).json()["text"]
        == "Updated line"
    )
    assert (
        client.patch(f"/api/gamecut/evidence/{ev_id}", json={"summary": "Updated summary"}).json()["summary"]
        == "Updated summary"
    )
    assert (
        client.patch(f"/api/gamecut/gameplay-events/{ge_id}", json={"decision": "trim"}).json()["decision"]
        == "trim"
    )
    assert (
        client.patch(f"/api/gamecut/visual-samplings/{vs_id}", json={"caption": "Updated frame"}).json()["caption"]
        == "Updated frame"
    )

    # Aggregated plan results
    plan_results = client.get(f"/api/gamecut/analysis-plans/{p1['id']}/results")
    assert plan_results.status_code == 200
    pr = plan_results.json()
    assert pr["analysis_plan"]["id"] == p1["id"]
    assert [x["id"] for x in pr["transcriptions"]] == [tr_id]
    assert [x["id"] for x in pr["evidence_items"]] == [ev_id]
    assert [x["id"] for x in pr["gameplay_events"]] == [ge_id]
    assert [x["id"] for x in pr["visual_samplings"]] == [vs_id]

    # Aggregated recording analysis
    rec_analysis = client.get(f"/api/gamecut/recordings/{rec_a['id']}/analysis")
    assert rec_analysis.status_code == 200
    ra = rec_analysis.json()
    assert ra["recording_id"] == rec_a["id"]
    assert {x["id"] for x in ra["analysis_plans"]} == {p1["id"], p2["id"]}
    assert [x["id"] for x in ra["gameplay_events"]] == [ge_id]

    # Aggregated project plans & analysis
    proj_plans = client.get(f"/api/gamecut/projects/{proj_a['id']}/analysis-plans")
    assert proj_plans.status_code == 200
    assert {x["id"] for x in proj_plans.json()} == {p1["id"], p2["id"]}

    proj_analysis = client.get(f"/api/gamecut/projects/{proj_a['id']}/analysis")
    assert proj_analysis.status_code == 200
    pa = proj_analysis.json()
    assert pa["project_id"] == proj_a["id"]
    assert {x["id"] for x in pa["analysis_plans"]} == {p1["id"], p2["id"]}
    assert [x["id"] for x in pa["transcriptions"]] == [tr_id]
    assert [x["id"] for x in pa["evidence_items"]] == [ev_id]
    assert [x["id"] for x in pa["gameplay_events"]] == [ge_id]
    assert [x["id"] for x in pa["visual_samplings"]] == [vs_id]

    # Production analysis (linked vs unlinked)
    prod_res = client.get(f"/api/gamecut/productions/{prod_linked['id']}/analysis")
    assert prod_res.status_code == 200
    pda = prod_res.json()
    assert pda["production_id"] == prod_linked["id"]
    assert pda["analysis_plan"]["id"] == p1["id"]
    assert [x["id"] for x in pda["gameplay_events"]] == [ge_id]

    unlinked_res = client.get(f"/api/gamecut/productions/{prod_unlinked['id']}/analysis")
    assert unlinked_res.status_code == 200
    assert unlinked_res.json()["analysis_plan"] is None
    assert unlinked_res.json()["transcriptions"] == []
    assert unlinked_res.json()["evidence_items"] == []
    assert unlinked_res.json()["gameplay_events"] == []
    assert unlinked_res.json()["visual_samplings"] == []


def test_analysis_ownership_validation_and_missing_records(client: TestClient) -> None:
    proj_a = _create_project(client, name="Proj A")
    proj_b = _create_project(client, name="Proj B")
    rec_a = _create_recording(client, filename="a.mkv", relative_path="a.mkv")
    rec_b = _create_recording(client, filename="b.mkv", relative_path="b.mkv")

    plan_a = client.post(
        "/api/gamecut/analysis-plans",
        json={"project_id": proj_a["id"], "recording_id": rec_a["id"], "title": "Plan A"},
    ).json()
    plan_a2 = client.post(
        "/api/gamecut/analysis-plans",
        json={"project_id": proj_a["id"], "recording_id": rec_a["id"], "title": "Plan A2"},
    ).json()
    plan_b = client.post(
        "/api/gamecut/analysis-plans",
        json={"project_id": proj_b["id"], "recording_id": rec_b["id"], "title": "Plan B"},
    ).json()
    ev_a = client.post(
        "/api/gamecut/evidence",
        json={
            "recording_id": rec_a["id"],
            "analysis_plan_id": plan_a["id"],
            "evidence_type": "hud",
            "start_seconds": 1.0,
            "end_seconds": 5.0,
            "summary": "HUD signal",
        },
    ).json()

    # Cross-project analysis plan rejected on Production create and update
    assert (
        client.post(
            "/api/gamecut/productions",
            json={
                "project_id": proj_a["id"],
                "analysis_plan_id": plan_b["id"],
                "name": "Bad Cross-Project Plan",
            },
        ).status_code
        == 422
    )
    prod_a = _create_production(client, proj_a["id"], name="Good Prod")
    assert (
        client.patch(
            f"/api/gamecut/productions/{prod_a['id']}",
            json={"analysis_plan_id": plan_b["id"]},
        ).status_code
        == 422
    )

    # Missing references -> 404
    for path in [
        "/api/gamecut/analysis-plans/9999",
        "/api/gamecut/analysis-plans/9999/results",
        "/api/gamecut/transcriptions/9999",
        "/api/gamecut/evidence/9999",
        "/api/gamecut/gameplay-events/9999",
        "/api/gamecut/visual-samplings/9999",
        "/api/gamecut/recordings/9999/analysis",
        "/api/gamecut/projects/9999/analysis-plans",
        "/api/gamecut/projects/9999/analysis",
        "/api/gamecut/productions/9999/analysis",
    ]:
        assert client.get(path).status_code == 404, path

    assert (
        client.post(
            "/api/gamecut/analysis-plans",
            json={"recording_id": 9999, "title": "No Rec"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/gamecut/analysis-plans",
            json={"project_id": 9999, "recording_id": rec_a["id"], "title": "No Proj"},
        ).status_code
        == 404
    )

    # Cross-recording plan mismatches -> 422
    assert (
        client.post(
            "/api/gamecut/transcriptions",
            json={
                "recording_id": rec_a["id"],
                "analysis_plan_id": plan_b["id"],
                "start_seconds": 0.0,
                "end_seconds": 2.0,
                "text": "Mismatch",
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/evidence",
            json={
                "recording_id": rec_a["id"],
                "analysis_plan_id": plan_b["id"],
                "evidence_type": "ocr",
                "start_seconds": 0.0,
                "end_seconds": 2.0,
                "summary": "Mismatch",
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/gameplay-events",
            json={
                "recording_id": rec_b["id"],
                "evidence_id": ev_a["id"],
                "event_type": "kill",
                "label": "Wrong Rec Evidence",
                "start_seconds": 0.0,
                "end_seconds": 2.0,
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/gameplay-events",
            json={
                "recording_id": rec_a["id"],
                "analysis_plan_id": plan_a2["id"],
                "evidence_id": ev_a["id"],
                "event_type": "kill",
                "label": "Wrong Plan Evidence",
                "start_seconds": 0.0,
                "end_seconds": 2.0,
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/visual-samplings",
            json={
                "recording_id": rec_a["id"],
                "analysis_plan_id": plan_b["id"],
                "timestamp_seconds": 1.0,
            },
        ).status_code
        == 422
    )

    # Validation checks: time range, confidence, unsafe image path, invalid sha256
    assert (
        client.post(
            "/api/gamecut/transcriptions",
            json={
                "recording_id": rec_a["id"],
                "start_seconds": 10.0,
                "end_seconds": 5.0,
                "text": "Reversed window",
            },
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/gamecut/evidence/{ev_a['id']}",
            json={"end_seconds": 0.5},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/visual-samplings",
            json={
                "recording_id": rec_a["id"],
                "timestamp_seconds": 1.0,
                "image_path": "../escape.jpg",
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/visual-samplings",
            json={
                "recording_id": rec_a["id"],
                "timestamp_seconds": 1.0,
                "sha256": "invalid",
            },
        ).status_code
        == 422
    )
    assert client.get("/api/gamecut/visual-samplings?sha256=invalid").status_code == 422
    assert client.get("/api/gamecut/analysis-plans?sort_by=bad").status_code == 422
