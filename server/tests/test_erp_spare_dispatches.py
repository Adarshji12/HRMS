"""Dispatch Master → Stock: standalone spare dispatch register — save, ageing, edit, delete, isolation."""

from __future__ import annotations

from datetime import date, timedelta

from tests.test_erp import API, acme, globex, ok, refused  # noqa: F401


def _s(**extra) -> dict:
    return {
        "entry_date": date.today().isoformat(), "dc_number": "DC-101", "rma_no": "RMA-7", "incident_id": "INC-42",
        "company_name": "Acme Hospital", "location": "Pune", "spare_name": "Power supply", "part_number": "PS-500",
        "spare_description": "500W PSU", "serial_number": "SN123", "qty": "1", "rate": "2500.50", "spare_code": "SP-001", "send_mode": "courier",
        "docket_no": "DK-9", "dispatch_date": (date.today() - timedelta(days=5)).isoformat(),
        "delivery_status": "in_transit", "remarks": "Urgent", **extra,
    }


def _stock(client, who, qty="10", **extra) -> dict:
    return ok(client.post(f"{API}/spare-dispatches", json=_s(qty=qty, dc_number=None, **extra), headers=who.headers()), 201)


def _sent(client, who, stock, qty="1", **extra) -> dict:
    return _s(kind="dispatch", stock_id=stock["id"], qty=qty, **extra)


def test_spare_dispatch_saves_with_ageing(client, acme):
    row = ok(client.post(f"{API}/spare-dispatches", json=_s(), headers=acme.headers()), 201)
    assert row["spare_name"] == "Power supply" and row["ageing_days"] == 5
    assert float(row["rate"]) == 2500.5 and row["spare_code"] == "SP-001"
    out = ok(client.put(f"{API}/spare-dispatches/{row['id']}", json=_s(delivery_status="returned"), headers=acme.headers()))
    assert out["ageing_days"] is None
    assert [r["id"] for r in ok(client.get(f"{API}/spare-dispatches", headers=acme.headers()))] == [row["id"]]


def test_spare_dispatch_validation(client, acme):
    for bad in ({"send_mode": "drone"}, {"delivery_status": "lost"}, {"qty": "-1"}, {"rate": "-5"}):
        refused(client.post(f"{API}/spare-dispatches", json=_s(**bad), headers=acme.headers()), 422)
    # Everything optional: a blank sheet row is accepted.
    ok(client.post(f"{API}/spare-dispatches", json={}, headers=acme.headers()), 201)


def test_spare_dispatch_isolation_and_delete(client, acme, globex):
    row = ok(client.post(f"{API}/spare-dispatches", json=_s(), headers=acme.headers()), 201)
    assert ok(client.get(f"{API}/spare-dispatches", headers=globex.headers())) == []
    assert client.put(f"{API}/spare-dispatches/{row['id']}", json=_s(), headers=globex.headers()).status_code == 404
    assert client.delete(f"{API}/spare-dispatches/{row['id']}", headers=acme.headers()).status_code == 204
    assert ok(client.get(f"{API}/spare-dispatches", headers=acme.headers())) == []


def test_spare_dispatch_stock_and_dispatch_lists_are_apart(client, acme):
    stock = _stock(client, acme)
    sent = ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock), headers=acme.headers()), 201)
    assert stock["kind"] == "stock" and sent["kind"] == "dispatch"
    assert [r["id"] for r in ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers()))] == [stock["id"]]
    assert [r["id"] for r in ok(client.get(f"{API}/spare-dispatches?kind=dispatch", headers=acme.headers()))] == [sent["id"]]
    refused(client.post(f"{API}/spare-dispatches", json=_s(kind="other"), headers=acme.headers()), 422)


def test_dispatch_dc_number_is_auto_and_unique(client, acme, globex):
    body = _sent(client, acme, _stock(client, acme), entry_date="2026-12-18", dc_number="TYPED-1")
    a = ok(client.post(f"{API}/spare-dispatches", json=body, headers=acme.headers()), 201)
    b = ok(client.post(f"{API}/spare-dispatches", json=body, headers=acme.headers()), 201)
    # The typed number is ignored: the series hands out the next one.
    assert a["dc_number"] == "SDC/26-27/0001" and b["dc_number"] == "SDC/26-27/0002"
    # An edit keeps the number, whatever is sent.
    out = ok(client.put(f"{API}/spare-dispatches/{a['id']}", json={**body, "dc_number": "X"}, headers=acme.headers()))
    assert out["dc_number"] == "SDC/26-27/0001"
    # Each company counts on its own.
    g = ok(client.post(f"{API}/spare-dispatches", json={**body, "stock_id": _stock(client, globex)["id"]}, headers=globex.headers()), 201)
    assert g["dc_number"] == "SDC/26-27/0001"


def test_stock_dc_number_cannot_repeat(client, acme):
    ok(client.post(f"{API}/spare-dispatches", json=_s(dc_number="DC-7"), headers=acme.headers()), 201)
    refused(client.post(f"{API}/spare-dispatches", json=_s(dc_number="DC-7"), headers=acme.headers()), 409, "duplicate_dc")


def test_next_dc_number_is_shown_before_saving(client, acme):
    assert ok(client.get(f"{API}/spare-dispatches/next-dc?on=2026-12-18", headers=acme.headers()))["number"] == "SDC/26-27/0001"
    ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, _stock(client, acme), entry_date="2026-12-18"), headers=acme.headers()), 201)
    assert ok(client.get(f"{API}/spare-dispatches/next-dc?on=2026-12-18", headers=acme.headers()))["number"] == "SDC/26-27/0002"


def _avail(client, who, stock_id) -> float:
    rows = ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=who.headers()))
    return float(next(r for r in rows if r["id"] == stock_id)["available_qty"])


def test_dispatch_takes_from_stock_and_trc_puts_back(client, acme):
    stock = _stock(client, acme, qty="10", spare_code="SP-9", serial_number="SER-9")
    # A dispatch must name its stock entry, and cannot take more than is available.
    refused(client.post(f"{API}/spare-dispatches", json=_s(kind="dispatch", qty="1"), headers=acme.headers()), 422, "stock_required")
    refused(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, qty="11"), headers=acme.headers()), 409, "short_stock")
    sent = ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, qty="4"), headers=acme.headers()), 201)
    assert _avail(client, acme, stock["id"]) == 6
    # Editing the dispatch counts its own earlier quantity back first.
    ok(client.put(f"{API}/spare-dispatches/{sent['id']}", json=_sent(client, acme, stock, qty="10"), headers=acme.headers()))
    assert _avail(client, acme, stock["id"]) == 0
    # The stock entry cannot go below what has gone out, nor be deleted while used.
    refused(client.put(f"{API}/spare-dispatches/{stock['id']}", json=_s(qty="5", dc_number=None, spare_code="SP-9"), headers=acme.headers()), 409, "qty_below_dispatched")
    refused(client.delete(f"{API}/spare-dispatches/{stock['id']}", headers=acme.headers()), 409, "stock_in_use")
    # Back from the TRC repaired: matched by spare code, adds to available. Not repairable adds nothing.
    rec = ok(client.post(f"{API}/trc-receipts", json={"spare_code": "sp-9", "qty": "2", "repair_status": "repaired"}, headers=acme.headers()), 201)
    assert rec["stock_id"] == stock["id"] and rec["adds_to_stock"] is True
    ok(client.post(f"{API}/trc-receipts", json={"serial_number": "SER-9", "qty": "3", "repair_status": "not_repairable"}, headers=acme.headers()), 201)
    assert _avail(client, acme, stock["id"]) == 2
    # Deleting the dispatch puts its quantity back.
    assert client.delete(f"{API}/spare-dispatches/{sent['id']}", headers=acme.headers()).status_code == 204
    assert _avail(client, acme, stock["id"]) == 12
