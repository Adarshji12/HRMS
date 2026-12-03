"""A purchase order is raised against a ledger, like a sale bill; no vendor master is needed."""

from __future__ import annotations

from tests.test_erp import API, _item, _warehouse, acme, checker, globex, ok  # noqa: F401


def _ledger(client, tenant, name="Dell International", **extra) -> dict:
    body = {"name": name, "account_group": "Sundry Creditors", "gstin": "29AABCD1234E1Z5", "state": "Goa", "credit_days": 45, **extra}
    return ok(client.post(f"{API}/ledgers", json=body, headers=tenant.headers()), 201)


def test_an_order_against_a_ledger_needs_no_vendor_master(client, acme):
    ledger = _ledger(client, acme)
    item = _item(client, acme)
    body = {"ledger_id": ledger["id"], "lines": [{"item_id": item["id"], "quantity": "2", "rate": "1000"}]}
    po = ok(client.post(f"{API}/purchase-orders", json=body, headers=acme.headers()), 201)
    assert po["vendor_name"] == "Dell International" and po["ledger_id"] == ledger["id"]
    assert po["vendor_gstin"] == "29AABCD1234E1Z5" and po["payment_terms"] == "45 days"
    again = ok(client.post(f"{API}/purchase-orders", json=body, headers=acme.headers()), 201)
    assert again["vendor_id"] == po["vendor_id"]


def test_an_order_needs_a_party(client, acme):
    item = _item(client, acme)
    r = client.post(f"{API}/purchase-orders", json={"lines": [{"item_id": item["id"], "quantity": "1", "rate": "1"}]}, headers=acme.headers())
    assert r.status_code == 422


def test_a_purchase_bill_is_a_bill_against_a_supplier_ledger(client, acme):
    _warehouse(client, acme)
    ledger = _ledger(client, acme, name="Paliwal Traders", credit_days=30)
    item = _item(client, acme)
    body = {"doc_type": "purchase", "ledger_id": ledger["id"], "bill_date": "2026-11-17", "supplier_inv_no": "SI-77",
            "supplier_inv_date": "2026-11-10", "lines": [{"item_id": item["id"], "description": "Cable", "quantity": "2", "rate": "100", "gst_percent": "18"}]}
    bill = ok(client.post(f"{API}/sale-bills", json=body, headers=acme.headers()), 201)
    assert bill["number"].startswith("BILL-") and bill["supplier_inv_no"] == "SI-77"
    assert bill["due_date"] == "2026-12-10" and bill["grand_total"] == "236.00" and bill["balance"] == "236.00"
    rows = ok(client.get(f"{API}/sale-bills", params={"doc_type": "purchase"}, headers=acme.headers()))
    assert [r["id"] for r in rows] == [bill["id"]]
    assert ok(client.get(f"{API}/sale-bills", headers=acme.headers())) == []
    body.pop("ledger_id")
    assert client.post(f"{API}/sale-bills", json=body, headers=acme.headers()).status_code == 422


def test_a_purchase_return_is_a_debit_note_against_a_supplier(client, acme):
    _warehouse(client, acme)
    ledger = _ledger(client, acme, name="Paliwal Traders")
    item = _item(client, acme)
    ok(client.post(f"{API}/sale-bills", json={"doc_type": "purchase", "ledger_id": ledger["id"], "lines": [{"item_id": item["id"], "description": "Cable", "quantity": "5", "rate": "100"}]}, headers=acme.headers()), 201)
    body = {"doc_type": "purchase_return", "ledger_id": ledger["id"], "against_number": "BILL/26-27/0001",
            "lines": [{"item_id": item["id"], "description": "Cable", "quantity": "1", "rate": "100", "gst_percent": "18"}]}
    ret = ok(client.post(f"{API}/sale-bills", json=body, headers=acme.headers()), 201)
    assert ret["number"].startswith("DN-") and ret["against_number"] == "BILL/26-27/0001" and ret["grand_total"] == "118.00"
    assert len(ok(client.get(f"{API}/sale-bills", params={"doc_type": "purchase"}, headers=acme.headers()))) == 1   # the bill, not the return


def test_a_stock_receive_records_who_it_came_from(client, acme):
    _warehouse(client, acme)
    item = _item(client, acme)
    body = {"doc_type": "receive", "issued_to": "Head office", "lines": [{"item_id": item["id"], "description": "Cable", "quantity": "5", "rate": "100"}]}
    rec = ok(client.post(f"{API}/sale-bills", json=body, headers=acme.headers()), 201)
    assert rec["number"].startswith("SR-") and rec["party_name"] == "Head office"
    rows = ok(client.get(f"{API}/sale-bills", params={"doc_type": "receive"}, headers=acme.headers()))
    assert rows[0]["qty_total"] == "5.000" or float(rows[0]["qty_total"]) == 5
    body.pop("issued_to")
    assert client.post(f"{API}/sale-bills", json=body, headers=acme.headers()).status_code == 422


def test_the_overview_counts_each_screen(client, acme):
    _warehouse(client, acme)
    ledger = _ledger(client, acme, name="Overview Traders")
    item = _item(client, acme)
    body = {"doc_type": "purchase", "ledger_id": ledger["id"], "lines": [{"item_id": item["id"], "description": "Cable", "quantity": "1", "rate": "100"}]}
    ok(client.post(f"{API}/sale-bills", json=body, headers=acme.headers()), 201)
    data = ok(client.get(f"{API}/overview", headers=acme.headers()))
    rows = {r["label"]: r for g in data["groups"] for r in g["rows"]}
    assert rows["Purchase"]["count_month"] == 1 and rows["Purchase"]["value_month"] == "100.00"
    assert {"Sale", "Sale Order", "Purchase Order", "Stock Receive", "Receipt", "Payment"} <= set(rows)


def test_a_sale_can_be_raised_against_a_ledger_through_its_customer_account(client, acme):
    ledger = _ledger(client, acme, name="Ledger Customer", account_group="Sundry Debtors", credit_days=15)
    made = ok(client.post(f"{API}/customers/from-ledger", json={"ledger_id": ledger["id"]}, headers=acme.headers()))
    assert made["customer_name"] == "Ledger Customer" and made["account"]["credit_days"] == 15
    again = ok(client.post(f"{API}/customers/from-ledger", json={"ledger_id": ledger["id"]}, headers=acme.headers()))
    assert again["customer_id"] == made["customer_id"]
    listed = ok(client.get(f"{API}/customers", headers=acme.headers()))
    assert made["customer_id"] in {c["customer_id"] for c in listed}


def _on_hand(client, tenant, item_id) -> float:
    rows = ok(client.get(f"{API}/items", headers=tenant.headers()))
    return float(next(i for i in rows if i["id"] == item_id)["available_qty"])


def _doc(client, tenant, doc_type, item, quantity, **extra):
    body = {"doc_type": doc_type, "lines": [{"item_id": item["id"], "description": "x", "quantity": str(quantity), "rate": "100"}], **extra}
    return client.post(f"{API}/sale-bills", json=body, headers=tenant.headers())


def test_the_documents_move_stock_in_and_out(client, acme):
    _warehouse(client, acme)
    item = _item(client, acme)
    ledger = _ledger(client, acme, name="Stock Supplier")
    assert _on_hand(client, acme, item["id"]) == 0

    ok(_doc(client, acme, "purchase", item, 10, ledger_id=ledger["id"]), 201)
    assert _on_hand(client, acme, item["id"]) == 10
    ok(_doc(client, acme, "receive", item, 5, issued_to="Head office"), 201)
    assert _on_hand(client, acme, item["id"]) == 15
    ok(_doc(client, acme, "purchase_return", item, 3, ledger_id=ledger["id"]), 201)
    assert _on_hand(client, acme, item["id"]) == 12
    ok(_doc(client, acme, "issue", item, 2, issued_to="Workshop"), 201)
    assert _on_hand(client, acme, item["id"]) == 10
    ok(_doc(client, acme, "return", item, 1, walkin_bill=True), 201)
    assert _on_hand(client, acme, item["id"]) == 11
    ok(_doc(client, acme, "quotation", item, 50, walkin_bill=True), 201)
    assert _on_hand(client, acme, item["id"]) == 11            # a quotation moves nothing

    too_many = _doc(client, acme, "issue", item, 500, issued_to="Workshop")
    assert too_many.status_code == 409 and "only" in too_many.text
    assert _on_hand(client, acme, item["id"]) == 11            # a refused document leaves stock alone


def test_a_posted_manual_invoice_cuts_stock_and_cancelling_it_puts_it_back(client, acme):
    from tests.test_erp import _customer
    _warehouse(client, acme)
    item = _item(client, acme)
    ledger = _ledger(client, acme, name="Invoice Stock Supplier")
    ok(_doc(client, acme, "purchase", item, 10, ledger_id=ledger["id"]), 201)
    customer = _customer(client, acme)
    inv = ok(client.post(f"{API}/invoices", json={"kind": "service", "customer_id": customer["id"], "invoice_date": "2026-10-01",
             "lines": [{"item_id": item["id"], "description": "Switch", "quantity": "4", "rate": "1500"}]}, headers=acme.headers()), 201)
    assert _on_hand(client, acme, item["id"]) == 10                      # a draft takes nothing
    ok(client.post(f"{API}/invoices/{inv['id']}/post", headers=acme.headers()))
    assert _on_hand(client, acme, item["id"]) == 6
    ok(client.post(f"{API}/invoices/{inv['id']}/cancel", json={"reason": "Wrong customer"}, headers=acme.headers()))
    assert _on_hand(client, acme, item["id"]) == 10


def test_a_ledger_balance_follows_its_bills(client, acme):
    _warehouse(client, acme)
    supplier = _ledger(client, acme, name="Bal Supplier", opening_balance="100", opening_type="cr")
    item = _item(client, acme)
    body = {"doc_type": "purchase", "ledger_id": supplier["id"], "bill_date": "2026-11-17", "supplier_inv_no": "S1",
            "lines": [{"item_id": item["id"], "description": "Cable", "quantity": "2", "rate": "100", "gst_percent": "18"}]}
    ok(client.post(f"{API}/sale-bills", json=body, headers=acme.headers()), 201)
    row = next(r for r in ok(client.get(f"{API}/ledgers", headers=acme.headers())) if r["id"] == supplier["id"])
    # opening 100 Cr, plus a purchase of 236: a supplier is owed 336
    assert row["balance"] == "336.00" and row["balance_type"] == "cr"


def test_a_purchase_bill_brought_in_from_a_pending_order_receives_it(client, acme, checker):
    _warehouse(client, acme)
    ledger = _ledger(client, acme, name="Pending Supplier")
    item = _item(client, acme, code="PO-1")
    po = ok(client.post(f"{API}/purchase-orders", json={"ledger_id": ledger["id"], "lines": [{"item_id": item["id"], "quantity": "10", "rate": "100"}]}, headers=acme.headers()), 201)
    ok(client.post(f"{API}/purchase-orders/{po['id']}/submit", headers=acme.headers()))
    ok(client.post(f"{API}/purchase-orders/{po['id']}/decide", json={"approve": True}, headers=checker))
    pending = ok(client.get(f"{API}/purchase-orders", params={"status": "pending", "ledger_id": ledger["id"]}, headers=acme.headers()))
    assert [p["id"] for p in pending] == [po["id"]]
    line = po["lines"][0]
    body = {"doc_type": "purchase", "ledger_id": ledger["id"], "supplier_inv_no": "P-1",
            "lines": [{"item_id": item["id"], "description": "x", "quantity": "10", "rate": "100", "po_line_id": line["id"]}]}
    ok(client.post(f"{API}/sale-bills", json=body, headers=acme.headers()), 201)
    assert ok(client.get(f"{API}/purchase-orders", params={"status": "pending", "ledger_id": ledger["id"]}, headers=acme.headers())) == []
    assert ok(client.get(f"{API}/purchase-orders/{po['id']}", headers=acme.headers()))["status"] == "received"


def test_a_sale_brought_in_from_a_pending_order_claims_its_lines(client, acme, checker):
    from tests.test_erp import _released_order
    _warehouse(client, acme)
    item = _item(client, acme, code="SO-1")
    ledger = _ledger(client, acme, name="Stock For Sale")
    ok(_doc(client, acme, "purchase", item, 10, ledger_id=ledger["id"]), 201)
    customer, so = _released_order(client, acme, checker, item, quantity="4")
    pending = ok(client.get(f"{API}/sales-orders", params={"status": "pending", "customer_id": customer["id"]}, headers=acme.headers()))
    line = pending[0]["lines"][0]
    assert [p["id"] for p in pending] == [so["id"]] and line["bill_pending_qty"] == "4.000"
    inv = ok(client.post(f"{API}/invoices", json={"kind": "service", "customer_id": customer["id"], "invoice_date": "2026-10-01",
             "lines": [{"item_id": item["id"], "description": "x", "quantity": "4", "rate": "1500", "order_line_id": line["id"]}]}, headers=acme.headers()), 201)
    after = ok(client.get(f"{API}/sales-orders", params={"status": "pending", "customer_id": customer["id"]}, headers=acme.headers()))
    assert after[0]["lines"][0]["bill_pending_qty"] == "0.000"
    ok(client.delete(f"{API}/invoices/{inv['id']}", headers=acme.headers()), 204) if False else client.delete(f"{API}/invoices/{inv['id']}", headers=acme.headers())
    back = ok(client.get(f"{API}/sales-orders", params={"status": "pending", "customer_id": customer["id"]}, headers=acme.headers()))
    assert back[0]["lines"][0]["bill_pending_qty"] == "4.000"


def test_a_sale_takes_its_stock_from_the_store_chosen(client, acme):
    from tests.test_erp import _customer
    first = _warehouse(client, acme)
    second = ok(client.post(f"{API}/warehouses", json={"name": "Second Store"}, headers=acme.headers()), 201)
    item = _item(client, acme, code="ST-1")
    ledger = _ledger(client, acme, name="Store Supplier")
    ok(_doc(client, acme, "purchase", item, 10, ledger_id=ledger["id"], warehouse_id=second["id"]), 201)
    customer = _customer(client, acme)
    body = {"kind": "service", "customer_id": customer["id"], "invoice_date": "2026-10-01", "warehouse_id": second["id"],
            "lines": [{"item_id": item["id"], "description": "x", "quantity": "4", "rate": "100"}]}
    inv = ok(client.post(f"{API}/invoices", json=body, headers=acme.headers()), 201)
    assert inv["warehouse_id"] == second["id"]
    ok(client.post(f"{API}/invoices/{inv['id']}/post", headers=acme.headers()))
    stock = {r["warehouse_id"]: float(r["quantity"]) for r in ok(client.get(f"{API}/stock", params={"item_id": item["id"]}, headers=acme.headers()))}
    assert stock.get(second["id"]) == 6 and first["id"] not in stock


def test_a_payment_settles_a_purchase_bill_and_cancelling_gives_it_back(client, acme):
    _warehouse(client, acme)
    supplier = _ledger(client, acme, name="Pay Supplier")
    cash = _ledger(client, acme, name="Cash Box", account_group="Cash-in-Hand")
    item = _item(client, acme, code="PAY-1")
    bill = ok(_doc(client, acme, "purchase", item, 2, ledger_id=supplier["id"], supplier_inv_no="P-9"), 201)
    pending = ok(client.get(f"{API}/vouchers/payment/pending", params={"ledger_id": supplier["id"]}, headers=acme.headers()))
    assert [p["id"] for p in pending] == [bill["id"]] and pending[0]["pending"] == bill["balance"]
    total = float(bill["balance"])
    body = {"voucher_date": "2026-12-01", "lines": [
        {"ledger_id": supplier["id"], "entry": "dr", "amount": "100.00"}, {"ledger_id": cash["id"], "entry": "cr", "amount": "100.00"}],
        "allocations": [{"doc_type": "sale_bill", "doc_id": bill["id"], "amount": "100.00"}]}
    voucher = ok(client.post(f"{API}/vouchers/payment", json=body, headers=acme.headers()), 201)
    assert voucher["allocations"][0]["amount"] == "100.00"
    left = ok(client.get(f"{API}/vouchers/payment/pending", params={"ledger_id": supplier["id"]}, headers=acme.headers()))
    assert float(left[0]["pending"]) == round(total - 100, 2)
    # more than is pending, or than the voucher carries, is refused
    big = {**body, "allocations": [{"doc_type": "sale_bill", "doc_id": bill["id"], "amount": str(total)}]}
    assert client.post(f"{API}/vouchers/payment", json=big, headers=acme.headers()).status_code == 422
    ok(client.post(f"{API}/vouchers/item/{voucher['id']}/cancel", json={"reason": "wrong"}, headers=acme.headers()))
    back = ok(client.get(f"{API}/vouchers/payment/pending", params={"ledger_id": supplier["id"]}, headers=acme.headers()))
    assert float(back[0]["pending"]) == total


def test_a_receipt_settles_a_posted_sale_invoice(client, acme):
    from tests.test_erp import _customer
    ledger = _ledger(client, acme, name="Recv Customer", account_group="Sundry Debtors")
    cash = _ledger(client, acme, name="Cash Box 2", account_group="Cash-in-Hand")
    made = ok(client.post(f"{API}/customers/from-ledger", json={"ledger_id": ledger["id"]}, headers=acme.headers()))
    inv = ok(client.post(f"{API}/invoices", json={"kind": "service", "customer_id": made["customer_id"], "invoice_date": "2026-10-01",
             "lines": [{"description": "Service", "quantity": "1", "rate": "1000"}]}, headers=acme.headers()), 201)
    ok(client.post(f"{API}/invoices/{inv['id']}/post", headers=acme.headers()))
    pending = ok(client.get(f"{API}/vouchers/receipt/pending", params={"ledger_id": ledger["id"]}, headers=acme.headers()))
    assert [p["id"] for p in pending] == [inv["id"]]
    body = {"voucher_date": "2026-12-01", "lines": [
        {"ledger_id": cash["id"], "entry": "dr", "amount": "400.00"}, {"ledger_id": ledger["id"], "entry": "cr", "amount": "400.00"}],
        "allocations": [{"doc_type": "invoice", "doc_id": inv["id"], "amount": "400.00"}]}
    ok(client.post(f"{API}/vouchers/receipt", json=body, headers=acme.headers()), 201)
    after = ok(client.get(f"{API}/invoices/{inv['id']}", headers=acme.headers()))
    assert float(after["outstanding"]) == float(inv["grand_total"]) - 400
