"""Dispatch head reports: built straight from the builders over data made through the API."""

from __future__ import annotations

from datetime import date, timedelta

from app.db.session import SessionLocal
from app.services import reports_dispatch as rd
from app.services.report_builder import Filters
from tests.test_erp import API, acme, globex, ok  # noqa: F401

TODAY = date.today()


def _f(tenant, start=None, end=None) -> Filters:
    return Filters(org_id=tenant.id, start=start or TODAY - timedelta(days=30), end=end or TODAY,
                   tz_name="UTC", scope=None)


def _run(key, tenant, **kw):
    with SessionLocal() as db:
        return rd.BUILDERS[key](db, _f(tenant, **kw))


def _seed(client, t):
    h = t.headers()
    stock = ok(client.post(f"{API}/spare-dispatches", json={
        "kind": "stock", "spare_code": "SP1", "spare_name": "SMPS", "serial_number": "SN-1",
        "part_number": "PS-500", "category": "Power", "qty": "5"}, headers=h), 201)
    ok(client.post(f"{API}/spare-dispatches", json={
        "kind": "dispatch", "stock_id": stock["id"], "qty": "2", "rma_no": "RMA-1",
        "company_name": "Acme Hospital", "spare_name": "SMPS", "serial_number": "SN-1",
        "dispatch_date": (TODAY - timedelta(days=3)).isoformat(), "delivery_status": "in_transit",
        "send_mode": "courier", "docket_no": "DK1"}, headers=h), 201)
    ok(client.post(f"{API}/spare-dispatches", json={
        "kind": "dispatch", "stock_id": stock["id"], "qty": "1", "rma_no": "RMA-OLD",
        "dispatch_date": (TODAY - timedelta(days=90)).isoformat()}, headers=h), 201)
    ok(client.post(f"{API}/spare-returns", json={
        "collect_status": "ready", "rma_no": "RMA-1", "spare_name": "SMPS", "serial_number": "SN-F",
        "booking_date": (TODAY - timedelta(days=4)).isoformat(), "qty": "1"}, headers=h), 201)
    ok(client.post(f"{API}/spare-returns", json={"collect_status": "collected", "rma_no": "RMA-2"}, headers=h), 201)
    ok(client.post(f"{API}/trc-handovers", json={
        "pickup_challan": "PC-1", "spare_name": "SMPS", "serial_number": "SN-1", "qty": "1"}, headers=h), 201)
    ok(client.post(f"{API}/trc-handovers", json={
        "pickup_challan": "PC-2", "spare_name": "SMPS", "serial_number": "SN-1", "qty": "1"}, headers=h), 201)
    receipts = ok(client.get(f"{API}/trc-receipts", headers=h))
    r = receipts[0]
    body = {k: r.get(k) for k in ("rma_no", "incident_id", "company_name", "location", "spare_code", "spare_name",
                                  "part_number", "serial_number", "qty")}
    ok(client.put(f"{API}/trc-receipts/{r['id']}", json={
        **body, "handover_date": (TODAY - timedelta(days=6)).isoformat(),
        "received_date": TODAY.isoformat(), "repair_status": "not_repairable"}, headers=h))
    return stock


def test_catalogue_matches_builders():
    assert [c["key"] for c in rd.CATALOGUE] == list(rd.BUILDERS)
    assert all(k.startswith("dispatch_") for k in rd.BUILDERS)


def test_dispatch_reports(client, acme, globex):
    _seed(client, acme)

    stock = _run("dispatch_stock_summary", acme)
    assert len(stock.rows) == 1
    row = stock.rows[0]
    assert (row["received"], row["dispatched"], row["back"], row["available"]) == (5, 3, 0, 2)
    assert row["category"] == "Power" and stock.totals["available"] == 2

    reg = _run("dispatch_register", acme)
    # Two units on one challan are two rows sharing its D.C number; the 90-day-old one is out of range.
    assert [r["rma_no"] for r in reg.rows] == ["RMA-1", "RMA-1"]
    assert len({r["dc_number"] for r in reg.rows}) == 1
    r = reg.rows[0]
    assert r["delivery_status"] == "In Transit" and r["send_mode"] == "Courier"
    assert r["returned"] == "Yes" and r["ageing"] is None  # a return names RMA-1
    assert reg.totals["qty"] == 2

    pend = _run("dispatch_return_pending", acme)
    assert len(pend.rows) == 1
    assert pend.rows[0]["collect_status"] == "Ready" and pend.rows[0]["days_pending"] == 4
    assert pend.rows[0]["pickup_challan"]  # numbered automatically

    trc = _run("dispatch_trc_pending", acme)
    assert len(trc.rows) == 1 and trc.rows[0]["days_at_trc"] == 0

    status = _run("dispatch_trc_status", acme)
    assert status.rows == [{"repair_status": "Not Repairable", "count": 1, "qty": 1.0, "share": 100.0, "avg_tat": 6.0}]

    tat = _run("dispatch_trc_tat", acme)
    assert len(tat.rows) == 1 and tat.rows[0]["tat_days"] == 6
    assert tat.rows[0]["repair_status"] == "Not Repairable"

    # Nothing of acme's shows to globex.
    for key in rd.BUILDERS:
        assert _run(key, globex).rows == [], key
    # Every report serialises.
    for key in rd.BUILDERS:
        assert _run(key, acme).as_dict()["key"] == key


def test_back_in_stock_counts_in_summary(client, acme):
    _seed(client, acme)
    h = acme.headers()
    pending = next(x for x in ok(client.get(f"{API}/trc-receipts", headers=h)) if not x["repair_status"])
    body = {k: pending.get(k) for k in ("rma_no", "incident_id", "company_name", "location", "spare_code", "spare_name",
                                        "part_number", "serial_number", "qty", "handover_date")}
    ok(client.put(f"{API}/trc-receipts/{pending['id']}", json={
        **body, "received_date": TODAY.isoformat(), "repair_status": "component_level_ok"}, headers=h))
    row = _run("dispatch_stock_summary", acme).rows[0]
    assert (row["back"], row["available"]) == (1, 3)
    assert _run("dispatch_trc_pending", acme).rows == []
    assert {r["repair_status"] for r in _run("dispatch_trc_status", acme).rows} == {"Not Repairable", "Component Level OK"}
