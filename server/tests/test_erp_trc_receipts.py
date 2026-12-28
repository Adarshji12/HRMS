"""Dispatch Management → Receive from TRC: standalone register — save, turnaround, edit, delete, isolation."""

from __future__ import annotations

from datetime import date, timedelta

from tests.test_erp import API, acme, globex, ok, refused  # noqa: F401


def _r(**extra) -> dict:
    today = date.today()
    return {
        "rma_no": "RMA-7", "incident_id": "INC-42", "company_name": "Acme Hospital", "location": "Indore",
        "spare_name": "SMPS", "part_number": "PS-500", "serial_number": "SN123", "qty": "1",
        "handover_date": (today - timedelta(days=12)).isoformat(), "received_date": (today - timedelta(days=2)).isoformat(),
        "received_by": "Amit", "send_mode": "courier", "docket_no": "DK-9", "repair_status": "repaired",
        "condition": "ok", "repair_done": "Fuse replaced", "remarks": "OK", **extra,
    }


def test_trc_receipt_saves_with_tat(client, acme):
    row = ok(client.post(f"{API}/trc-receipts", json=_r(), headers=acme.headers()), 201)
    assert row["repair_status"] == "repaired" and row["tat_days"] == 10
    out = ok(client.put(f"{API}/trc-receipts/{row['id']}", json=_r(received_date=None), headers=acme.headers()))
    assert out["tat_days"] == 12
    out = ok(client.put(f"{API}/trc-receipts/{row['id']}", json=_r(handover_date=None), headers=acme.headers()))
    assert out["tat_days"] is None


def test_trc_receipt_validation(client, acme):
    for bad in ({"send_mode": "drone"}, {"repair_status": "lost"}, {"condition": "meh"}, {"qty": "-1"}):
        refused(client.post(f"{API}/trc-receipts", json=_r(**bad), headers=acme.headers()), 422)
    ok(client.post(f"{API}/trc-receipts", json={}, headers=acme.headers()), 201)


def test_trc_receipt_isolation_and_delete(client, acme, globex):
    row = ok(client.post(f"{API}/trc-receipts", json=_r(), headers=acme.headers()), 201)
    assert ok(client.get(f"{API}/trc-receipts", headers=globex.headers())) == []
    assert client.put(f"{API}/trc-receipts/{row['id']}", json=_r(), headers=globex.headers()).status_code == 404
    assert client.delete(f"{API}/trc-receipts/{row['id']}", headers=acme.headers()).status_code == 204
    assert ok(client.get(f"{API}/trc-receipts", headers=acme.headers())) == []


def test_receipt_results_part_pending_and_component_level_ok(client, acme):
    """Component Level OK puts the spare back into stock and counts as a repair; Part Pending does not come back."""
    stock = ok(client.post(f"{API}/spare-dispatches", json={"kind": "stock", "spare_name": "SMPS", "serial_number": "SN-CL1", "category": "Power", "qty": "1"},
                           headers=acme.headers()), 201)
    ok(client.post(f"{API}/spare-dispatches", json={"kind": "dispatch", "stock_id": stock["id"], "qty": "1"}, headers=acme.headers()), 201)
    pending = ok(client.post(f"{API}/trc-receipts", json={"serial_number": "SN-CL1", "qty": "1", "repair_status": "part_pending"},
                             headers=acme.headers()), 201)
    assert pending["adds_to_stock"] is False
    fixed = ok(client.post(f"{API}/trc-receipts", json={"serial_number": "SN-CL1", "qty": "1", "repair_status": "component_level_ok"},
                           headers=acme.headers()), 201)
    assert fixed["adds_to_stock"] is True
    row = next(r for r in ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers())) if r["id"] == stock["id"])
    assert float(row["available_qty"]) == 1  # sent out 1, back 1 (component level OK); part pending adds nothing
    assert row["repaired_times"] >= 1


def test_receipt_finds_the_right_stock_when_a_serial_is_in_two_categories(client, acme):
    """The same serial under two categories: the unit that went out is the one that comes back."""
    post = lambda body: ok(client.post(f"{API}/spare-dispatches", json=body, headers=acme.headers()), 201)  # noqa: E731
    laptop = post({"kind": "stock", "spare_name": "Battery", "serial_number": "DUP-1", "category": "Laptop", "qty": "1"})
    printer = post({"kind": "stock", "spare_name": "Toner board", "serial_number": "DUP-1", "category": "Printer", "qty": "1"})
    post({"kind": "dispatch", "stock_id": laptop["id"], "serial_number": "DUP-1", "spare_name": "Battery", "qty": "1"})
    back = ok(client.post(f"{API}/trc-receipts", json={"serial_number": "dup-1", "qty": "1", "repair_status": "repaired"},
                          headers=acme.headers()), 201)
    assert back["stock_id"] == laptop["id"]

    # Nothing dispatched yet with this serial: the spare name settles it, and an unsettled one links to nothing.
    a = post({"kind": "stock", "spare_name": "Fan", "serial_number": "DUP-2", "category": "Cooling", "qty": "1"})
    post({"kind": "stock", "spare_name": "Lamp", "serial_number": "DUP-2", "category": "Light", "qty": "1"})
    named = ok(client.post(f"{API}/trc-receipts", json={"serial_number": "DUP-2", "spare_name": "fan", "qty": "1"},
                           headers=acme.headers()), 201)
    assert named["stock_id"] == a["id"]
    unsure = ok(client.post(f"{API}/trc-receipts", json={"serial_number": "DUP-2", "qty": "1"}, headers=acme.headers()), 201)
    assert unsure["stock_id"] is None
    assert printer["id"] != laptop["id"]


def test_receipt_keeps_fault_finding_and_use_spares(client, acme):
    """Fault Finding and Use Spares are recorded on Receive from TRC."""
    row = ok(client.post(f"{API}/trc-receipts", json={"spare_name": "SMPS", "fault_finding": "Fuse blown", "use_spares": "Fuse 2A"},
                         headers=acme.headers()), 201)
    assert row["fault_finding"] == "Fuse blown" and row["use_spares"] == "Fuse 2A"
