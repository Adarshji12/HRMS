"""ERP reports: each builder reads the documents made through the API and returns money in paise."""

from __future__ import annotations

import uuid
from datetime import date

from app.db.session import SessionLocal
from app.services import reports_erp as R
from app.services.report_builder import Filters
from tests.test_erp import (  # noqa: F401
    API, _active_vendor, _approved_po, _customer, _item, _receive, _released_order, _warehouse,
    acme, checker, globex, ok,
)


def _filters(tenant, scope=None, start=date(2020, 1, 1), end=date(2030, 12, 31)) -> Filters:
    return Filters(org_id=tenant.id, start=start, end=end, tz_name="Asia/Kolkata", scope=scope)


def _run(key, tenant, **kw):
    with SessionLocal() as db:
        return R.BUILDERS[key](db, _filters(tenant, **kw)).as_dict()


def _ledger(client, tenant, name, group="Sundry Debtors"):
    return ok(client.post(f"{API}/ledgers", json={"name": name, "account_group": group}, headers=tenant.headers()), 201)


def test_catalogue_and_builders_match():
    assert [c["key"] for c in R.CATALOGUE] == list(R.BUILDERS)
    assert all(c["key"].startswith("erp_") and c["title"] and c["group"] for c in R.CATALOGUE)


def test_every_report_runs_empty(client, acme):
    for key in R.BUILDERS:
        rep = _run(key, acme)
        assert rep["key"] == key and rep["rows"] == [] and rep["columns"]


def test_sales_register_and_receivables(client, acme, globex):
    customer = _customer(client, acme)
    me = ok(client.get("/api/v1/auth/me", headers=acme.headers()))
    inv = ok(client.post(f"{API}/invoices", json={
        "kind": "service", "customer_id": customer["id"], "invoice_date": "2026-10-01",
        "salesperson_id": me["id"], "lines": [{"description": "AMC", "quantity": "1", "rate": "500"}],
    }, headers=acme.headers()), 201)
    posted = ok(client.post(f"{API}/invoices/{inv['id']}/post", headers=acme.headers()))
    # A draft invoice stays out of the register.
    ok(client.post(f"{API}/invoices", json={
        "kind": "service", "customer_id": customer["id"], "invoice_date": "2026-10-02",
        "lines": [{"description": "Draft", "quantity": "1", "rate": "100"}],
    }, headers=acme.headers()), 201)
    led = _ledger(client, acme, "Gupta Medical")
    bill = ok(client.post(f"{API}/sale-bills", json={
        "ledger_id": led["id"], "bill_type": "credit", "bill_date": "2026-10-05",
        "lines": [{"description": "Chips", "quantity": "10", "rate": "100", "gst_percent": "18"}],
    }, headers=acme.headers()), 201)

    rep = _run("erp_sales_register", acme)
    by_number = {r["number"]: r for r in rep["rows"]}
    assert set(by_number) == {posted["number"], bill["number"]}
    assert by_number[posted["number"]]["total"] == int(round(float(posted["grand_total"]) * 100))
    assert by_number[posted["number"]]["salesperson"] == me["full_name"]
    assert by_number[bill["number"]]["taxable"] == 100000 and by_number[bill["number"]]["tax"] == 18000
    assert rep["totals"]["total"] == sum(r["total"] for r in rep["rows"])

    # Out of range → nothing; another company → nothing.
    assert _run("erp_sales_register", acme, start=date(2027, 1, 1), end=date(2027, 1, 31))["rows"] == []
    assert _run("erp_sales_register", globex)["rows"] == []
    # A scope that excludes the salesperson and the bill's author hides both.
    assert _run("erp_sales_register", acme, scope=[uuid.uuid4()])["rows"] == []

    rec = _run("erp_receivables", acme)
    assert {r["number"] for r in rec["rows"]} == {posted["number"], bill["number"]}
    assert rec["totals"]["balance"] == sum(r["balance"] for r in rec["rows"]) > 0
    # A snapshot: the date range does not matter.
    assert len(_run("erp_receivables", acme, start=date(2027, 1, 1), end=date(2027, 1, 2))["rows"]) == 2


def test_orders_stock_and_purchase(client, acme, checker):
    wh = _warehouse(client, acme)
    item = _item(client, acme)
    vendor = _active_vendor(client, acme, checker)
    po = _approved_po(client, acme, checker, vendor, item, quantity="10", rate="1000")
    ok(_receive(client, acme, po, wh, "10"), 201)
    _, so = _released_order(client, acme, checker, item, quantity="4")

    pos = _run("erp_purchase_orders", acme)
    assert [r["vendor"] for r in pos["rows"]] == [vendor["legal_name"]]
    assert pos["totals"]["total"] == int(round(float(po["grand_total"]) * 100))

    sos = _run("erp_sales_orders", acme)
    assert [r["number"] for r in sos["rows"]] == [so["number"]]
    assert sos["rows"][0]["total"] == 708000 and sos["rows"][0]["status"] == "Approved"

    stock = _run("erp_stock_summary", acme)
    row = next(r for r in stock["rows"] if r["code"] == item["code"])
    assert row["on_hand"] == 10 and row["available"] == row["on_hand"] - row["reserved"]
    assert row["value"] == 10 * 100000 and row["avg_cost"] == 100000

    sup = _ledger(client, acme, "Tech Supplier", "Sundry Creditors")
    pb = ok(client.post(f"{API}/sale-bills", json={
        "doc_type": "purchase", "ledger_id": sup["id"], "bill_date": "2026-11-17", "supplier_inv_no": "SI-77",
        "lines": [{"description": "Cable", "quantity": "5", "rate": "100"}],
    }, headers=acme.headers()), 201)
    reg = _run("erp_purchase_bills", acme)
    assert [r["number"] for r in reg["rows"]] == [pb["number"]]
    assert reg["rows"][0]["supplier_inv_no"] == "SI-77" and reg["rows"][0]["supplier"] == "Tech Supplier"
    assert reg["totals"]["total"] == int(round(float(pb["grand_total"]) * 100))


def test_vouchers_book(client, acme):
    party = _ledger(client, acme, "Gupta Medical")
    cash = _ledger(client, acme, "Cash in Hand", "Cash-in-Hand")
    ok(client.post(f"{API}/vouchers/receipt", json={
        "voucher_date": "2026-11-17", "narration": "Receipt",
        "lines": [{"ledger_id": cash["id"], "entry": "dr", "amount": "420"},
                  {"ledger_id": party["id"], "entry": "cr", "amount": "420"}],
    }, headers=acme.headers()), 201)
    ok(client.post(f"{API}/vouchers/payment", json={
        "voucher_date": "2026-11-18", "narration": "Refund",
        "lines": [{"ledger_id": party["id"], "entry": "dr", "amount": "100"},
                  {"ledger_id": cash["id"], "entry": "cr", "amount": "100"}],
    }, headers=acme.headers()), 201)
    rep = _run("erp_vouchers", acme, start=date(2026, 11, 1), end=date(2026, 11, 30))
    assert [r["type"] for r in rep["rows"]] == ["Receipt", "Payment"]
    assert all(r["party"] == "Gupta Medical" for r in rep["rows"])
    assert rep["totals"] == {"receipt": 42000, "payment": 10000}
