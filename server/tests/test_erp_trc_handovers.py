"""Dispatch Management → Handover to TRC: standalone register — save, ageing, edit, delete, isolation."""

from __future__ import annotations

from datetime import date, timedelta

from tests.test_erp import API, acme, globex, ok, refused  # noqa: F401


def _h(**extra) -> dict:
    return {
        "rma_no": "RMA-7", "incident_id": "INC-42", "company_name": "Acme Hospital", "location": "Indore",
        "spare_name": "SMPS", "part_number": "PS-500", "spare_description": "1000W", "serial_number": "SN123",
        "qty": "1", "reported_fault": "No power", "fault_finding": "Fuse blown", "use_spares": "Fuse",
        "status": "Repaired", "final_remarks": "OK", **extra,
    }


def test_trc_handover_saves_with_ageing(client, acme):
    row = ok(client.post(f"{API}/trc-handovers", json=_h(), headers=acme.headers()), 201)
    assert row["fault_finding"] == "Fuse blown" and row["returned_ageing_days"] == 0
    later = (date.today() + timedelta(days=6)).isoformat()
    out = ok(client.put(f"{API}/trc-handovers/{row['id']}", json=_h(returned_date=later), headers=acme.headers()))
    assert out["returned_ageing_days"] == 6
    assert [r["id"] for r in ok(client.get(f"{API}/trc-handovers", headers=acme.headers()))] == [row["id"]]


def test_trc_handover_validation(client, acme):
    refused(client.post(f"{API}/trc-handovers", json=_h(qty="-1"), headers=acme.headers()), 422)
    ok(client.post(f"{API}/trc-handovers", json={}, headers=acme.headers()), 201)


def test_trc_handover_isolation_and_delete(client, acme, globex):
    row = ok(client.post(f"{API}/trc-handovers", json=_h(), headers=acme.headers()), 201)
    assert ok(client.get(f"{API}/trc-handovers", headers=globex.headers())) == []
    assert client.put(f"{API}/trc-handovers/{row['id']}", json=_h(), headers=globex.headers()).status_code == 404
    assert client.delete(f"{API}/trc-handovers/{row['id']}", headers=acme.headers()).status_code == 204
    assert ok(client.get(f"{API}/trc-handovers", headers=acme.headers())) == []


def test_handover_keeps_its_pickup_challan(client, acme):
    """Handover to TRC is picked by the return's Pick Up Challan; the D.C Number travels with it."""
    row = ok(client.post(f"{API}/trc-handovers", json={"pickup_challan": "PC-77", "dc_number": "SDC/26-27/0001", "rma_no": "RMA-77"},
                         headers=acme.headers()), 201)
    assert row["pickup_challan"] == "PC-77" and row["dc_number"] == "SDC/26-27/0001"
    listed = ok(client.get(f"{API}/trc-handovers", headers=acme.headers()), 200)
    assert any(r["id"] == row["id"] and r["pickup_challan"] == "PC-77" for r in listed)
