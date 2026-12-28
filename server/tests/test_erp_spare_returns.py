"""Dispatch Management → Return Detail: standalone faulty spare return register — save, ageing, edit, delete, isolation."""

from __future__ import annotations

from datetime import date, timedelta

from tests.test_erp import API, acme, globex, ok, refused  # noqa: F401


def _r(**extra) -> dict:
    return {
        "pickup_challan": "PC-11", "rma_no": "RMA-7", "incident_id": "INC-42", "company_name": "Acme Hospital",
        "location": "Indore", "spare_name": "SMPS", "part_number": "PS-500", "spare_description": "1000W",
        "serial_number": "SN123", "qty": "1", "send_mode": "courier", "docket_no": "DK-9",
        "booking_date": (date.today() - timedelta(days=10)).isoformat(), "received_by": "Amit",
        "logistics_remarks": "Physically OK", "handover_date": (date.today() - timedelta(days=4)).isoformat(), **extra,
    }


def test_spare_return_saves_with_ageing(client, acme):
    row = ok(client.post(f"{API}/spare-returns", json=_r(), headers=acme.headers()), 201)
    assert row["received_by"] == "Amit" and row["return_ageing_days"] == 10 and row["trc_ageing_days"] == 4
    out = ok(client.put(f"{API}/spare-returns/{row['id']}", json=_r(handover_date=None), headers=acme.headers()))
    assert out["trc_ageing_days"] is None
    assert [r["id"] for r in ok(client.get(f"{API}/spare-returns", headers=acme.headers()))] == [row["id"]]


def test_spare_return_validation(client, acme):
    for bad in ({"send_mode": "drone"}, {"qty": "-1"}):
        refused(client.post(f"{API}/spare-returns", json=_r(**bad), headers=acme.headers()), 422)
    ok(client.post(f"{API}/spare-returns", json={}, headers=acme.headers()), 201)


def test_spare_return_isolation_and_delete(client, acme, globex):
    row = ok(client.post(f"{API}/spare-returns", json=_r(), headers=acme.headers()), 201)
    assert ok(client.get(f"{API}/spare-returns", headers=globex.headers())) == []
    assert client.put(f"{API}/spare-returns/{row['id']}", json=_r(), headers=globex.headers()).status_code == 404
    assert client.delete(f"{API}/spare-returns/{row['id']}", headers=acme.headers()).status_code == 204
    assert ok(client.get(f"{API}/spare-returns", headers=acme.headers())) == []


def test_spare_code_is_kept_on_return_and_handover(client, acme):
    r = ok(client.post(f"{API}/spare-returns", json={"spare_code": " SP-001 ", "spare_name": "PSU"}, headers=acme.headers()), 201)
    assert r["spare_code"] == "SP-001"
    h = ok(client.post(f"{API}/trc-handovers", json={"spare_code": "SP-002"}, headers=acme.headers()), 201)
    assert h["spare_code"] == "SP-002"


def test_return_dc_number_comes_from_dispatch_and_pickup_challan_stays_its_own(client, acme):
    """The D.C Number is the dispatch's (found by RMA No / Incident ID when left blank); the pick-up challan is kept as typed."""
    stock = ok(client.post(f"{API}/spare-dispatches", json={"kind": "stock", "spare_name": "SMPS", "qty": "2"}, headers=acme.headers()), 201)
    sent = ok(client.post(f"{API}/spare-dispatches", json={"kind": "dispatch", "stock_id": stock["id"], "qty": "1",
                                                             "rma_no": "RMA-77", "incident_id": "INC-77"}, headers=acme.headers()), 201)
    dc = sent["dc_number"]
    assert dc
    by_rma = ok(client.post(f"{API}/spare-returns", json={"rma_no": "rma-77"}, headers=acme.headers()), 201)
    assert by_rma["dc_number"] == dc and by_rma["pickup_challan"] is None
    by_incident = ok(client.post(f"{API}/spare-returns", json={"incident_id": "INC-77"}, headers=acme.headers()), 201)
    assert by_incident["dc_number"] == dc
    typed = ok(client.post(f"{API}/spare-returns", json={"pickup_challan": "PC-9", "rma_no": "RMA-77"}, headers=acme.headers()), 201)
    assert typed["pickup_challan"] == "PC-9" and typed["dc_number"] == dc
    both = ok(client.post(f"{API}/spare-returns", json={"pickup_challan": "PC-10", "dc_number": dc}, headers=acme.headers()), 201)
    assert both["pickup_challan"] == "PC-10" and both["dc_number"] == dc
    none = ok(client.post(f"{API}/spare-returns", json={"rma_no": "NOPE"}, headers=acme.headers()), 201)
    assert none["pickup_challan"] is None and none["dc_number"] is None
