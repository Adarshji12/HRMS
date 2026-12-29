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


def test_a_new_handover_opens_its_receive_from_trc_entry(client, acme):
    """Saving a handover puts the spare in Receive from TRC as well, waiting for the TRC; filling in its Repair Status
    there is what puts a repaired spare back into stock. Editing the handover does not open a second one."""
    stock = ok(client.post(f"{API}/spare-dispatches", json={"kind": "stock", "spare_name": "SMPS", "serial_number": "SN-HO1",
                                                             "category": "Power", "qty": "1"}, headers=acme.headers()), 201)
    ok(client.post(f"{API}/spare-dispatches", json={"kind": "dispatch", "stock_id": stock["id"], "qty": "1"}, headers=acme.headers()), 201)
    ho = ok(client.post(f"{API}/trc-handovers", json=_h(serial_number="SN-HO1"), headers=acme.headers()), 201)

    receipts = ok(client.get(f"{API}/trc-receipts", headers=acme.headers()))
    assert len(receipts) == 1
    r = receipts[0]
    assert (r["serial_number"], r["spare_name"], r["rma_no"], r["incident_id"], r["company_name"], r["location"]) == \
        ("SN-HO1", "SMPS", "RMA-7", "INC-42", "Acme Hospital", "Indore")
    assert r["handover_date"] == date.today().isoformat()
    assert r["repair_status"] is None and r["received_date"] is None and r["adds_to_stock"] is False
    left = lambda: float(next(x for x in ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers()))  # noqa: E731
                              if x["id"] == stock["id"])["available_qty"])
    assert left() == 0

    ok(client.put(f"{API}/trc-handovers/{ho['id']}", json=_h(serial_number="SN-HO1", final_remarks="Sent"), headers=acme.headers()))
    assert len(ok(client.get(f"{API}/trc-receipts", headers=acme.headers()))) == 1

    body = {k: r.get(k) for k in ("rma_no", "incident_id", "company_name", "location", "spare_code", "spare_name", "part_number",
                                  "serial_number", "qty", "handover_date")}
    out = ok(client.put(f"{API}/trc-receipts/{r['id']}", json={**body, "repair_status": "repaired",
                                                                "received_date": date.today().isoformat()}, headers=acme.headers()))
    assert out["adds_to_stock"] is True and left() == 1


def test_editing_a_handover_updates_its_receive_from_trc_entry(client, acme):
    """What is changed on the handover shows in its Receive entry: Description as Condition, Returned Date as Received Date."""
    ho = ok(client.post(f"{API}/trc-handovers", json=_h(serial_number="SN-HO2"), headers=acme.headers()), 201)
    ok(client.put(f"{API}/trc-handovers/{ho['id']}",
                  json=_h(serial_number="SN-HO2X", location="Bhopal", spare_description="Damaged",
                          returned_date="2026-12-29"), headers=acme.headers()))
    receipts = ok(client.get(f"{API}/trc-receipts", headers=acme.headers()))
    assert len(receipts) == 1
    r = receipts[0]
    assert (r["serial_number"], r["location"], r["condition"], r["received_date"]) == \
        ("SN-HO2X", "Bhopal", "damaged", "2026-12-29")
    assert r["handover_id"] == ho["id"]


def test_handover_reported_fault_shows_in_its_receive_entry(client, acme):
    """Reported Fault picked on the handover (new or edited) is the Receive entry's Reported Fault."""
    ho = ok(client.post(f"{API}/trc-handovers", json=_h(serial_number="SN-RF1", reported_fault="Physically OK"),
                        headers=acme.headers()), 201)
    receipts = ok(client.get(f"{API}/trc-receipts", headers=acme.headers()))
    assert receipts[0]["condition"] == "ok"
    ok(client.put(f"{API}/trc-handovers/{ho['id']}", json=_h(serial_number="SN-RF1", reported_fault="Damaged"),
                  headers=acme.headers()))
    receipts = ok(client.get(f"{API}/trc-receipts", headers=acme.headers()))
    assert receipts[0]["condition"] == "damaged"
