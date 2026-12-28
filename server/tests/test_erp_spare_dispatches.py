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
        "delivery_status": "in_transit", "remarks": "Urgent", "category": "Spares", **extra,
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


def test_dispatch_of_five_units_is_five_rows_under_one_dc_number(client, acme):
    stock = _stock(client, acme, qty="10")
    ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, qty="5", entry_date="2026-12-18"),
                   headers=acme.headers()), 201)
    rows = ok(client.get(f"{API}/spare-dispatches?kind=dispatch", headers=acme.headers()))
    assert len(rows) == 5
    assert {r["dc_number"] for r in rows} == {"SDC/26-27/0001"}
    assert all(float(r["qty"]) == 1 and r["spare_name"] == "Power supply" for r in rows)
    # Stock goes down by all five, and the next challan gets the next number.
    left = ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers()))[0]
    assert float(left["available_qty"]) == 5
    nxt = ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, qty="1", entry_date="2026-12-18"),
                         headers=acme.headers()), 201)
    assert nxt["dc_number"] == "SDC/26-27/0002"
    # More than is left is still refused, all together.
    refused(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, qty="5"), headers=acme.headers()),
            409, "short_stock")


def test_stock_dc_number_cannot_repeat(client, acme):
    ok(client.post(f"{API}/spare-dispatches", json=_s(dc_number="DC-7"), headers=acme.headers()), 201)
    refused(client.post(f"{API}/spare-dispatches", json=_s(dc_number="DC-7", serial_number="SN124"), headers=acme.headers()), 409, "duplicate_dc")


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
    # Four units are four rows of one. Editing one counts its own earlier unit back first: 6 free + 1 = 7.
    ok(client.put(f"{API}/spare-dispatches/{sent['id']}", json=_sent(client, acme, stock, qty="7"), headers=acme.headers()))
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
    assert _avail(client, acme, stock["id"]) == 9


def test_a_dispatch_shows_returned_once_its_return_is_entered(client, acme, globex):
    stock = _stock(client, acme, rma_no=None, incident_id=None)
    by_rma = ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, rma_no="RMA-55", incident_id=None,
                                                                 delivery_status="delivered"), headers=acme.headers()), 201)
    by_inc = ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, rma_no=None, incident_id="INC-77",
                                                                 delivery_status="delivered"), headers=acme.headers()), 201)
    other = ok(client.post(f"{API}/spare-dispatches", json=_sent(client, acme, stock, rma_no="RMA-99", incident_id="INC-99",
                                                                delivery_status="delivered"), headers=acme.headers()), 201)
    assert not by_rma["returned"] and by_rma["ageing_days"] == 5

    # A return naming the RMA No (any case), and one naming only the Incident ID.
    ok(client.post(f"{API}/spare-returns", json={"rma_no": " rma-55 "}, headers=acme.headers()), 201)
    ok(client.post(f"{API}/spare-returns", json={"incident_id": "INC-77"}, headers=acme.headers()), 201)
    # Another company's return with the same RMA does not count.
    ok(client.post(f"{API}/spare-returns", json={"rma_no": "RMA-99"}, headers=globex.headers()), 201)

    rows = {r["id"]: r for r in ok(client.get(f"{API}/spare-dispatches?kind=dispatch", headers=acme.headers()))}
    assert rows[by_rma["id"]]["returned"] and rows[by_rma["id"]]["ageing_days"] is None
    assert rows[by_inc["id"]]["returned"] and rows[by_inc["id"]]["ageing_days"] is None
    assert not rows[other["id"]]["returned"] and rows[other["id"]]["ageing_days"] == 5
    # The saved status is left as it was: only what is shown changes.
    assert rows[by_rma["id"]]["delivery_status"] == "delivered"


def _employee_with_menus(tenant, menu_rights):
    """A plain employee whose custom role grants only the menus given."""
    import uuid
    from app.core.security import create_access_token
    from app.db.session import SessionLocal
    from app.models import Organization, OrgRole
    from tests.conftest import _make_user
    with SessionLocal() as db:
        role = OrgRole(id=uuid.uuid4(), org_id=tenant.id, name=f"Dispatch {uuid.uuid4().hex[:6]}", base_role="employee",
                       data_scope="self", permissions={}, menu_rights=menu_rights, is_builtin=False)
        db.add(role)
        db.flush()
        user = _make_user(db, db.get(Organization, tenant.id), f"dsp-{uuid.uuid4().hex[:6]}@{tenant.slug}.test", "employee", "Dispatch Clerk")
        user.role_id = role.id
        db.commit()
        token = create_access_token(str(user.id), {"typ": "user", "org": str(tenant.id), "role": "employee"})
    return {"Authorization": f"Bearer {token}", "X-Org-Slug": tenant.slug}


def test_a_role_with_only_dispatch_menus_can_save_dispatch_entries(client, acme):
    full = {"access": True, "add": True, "edit": True, "delete": True}
    clerk = _employee_with_menus(acme, {"/dispatch/detail": full, "/dispatch/returns": full})
    row = ok(client.post(f"{API}/spare-dispatches", json=_s(), headers=clerk), 201)
    ok(client.put(f"{API}/spare-dispatches/{row['id']}", json=_s(remarks="x"), headers=clerk))
    ok(client.post(f"{API}/spare-returns", json={"rma_no": "R-1"}, headers=clerk), 201)
    # Without the Dispatch Detail menu the same role is refused.
    no_menu = _employee_with_menus(acme, {"/dispatch/returns": full})
    assert client.post(f"{API}/spare-dispatches", json=_s(), headers=no_menu).status_code == 403
    # Add off: refused to add, still allowed to edit.
    no_add = _employee_with_menus(acme, {"/dispatch/detail": {**full, "add": False}})
    assert client.post(f"{API}/spare-dispatches", json=_s(), headers=no_add).status_code == 403
    ok(client.put(f"{API}/spare-dispatches/{row['id']}", json=_s(remarks="y"), headers=no_add))



def test_new_stock_saves_every_line_as_its_own_entry(client, acme):
    line = {"spare_code": "SP-9", "spare_name": "Fan", "part_number": "F-1", "rate": "350", "category": "Cooling"}
    body = {"lines": [
        {**line, "serial_number": "SN-A", "qty": "1"},
        {**line, "serial_number": "SN-B", "qty": "1"},
        {**line, "qty": "3"},
        {},  # an untouched line is skipped
    ]}
    saved = ok(client.post(f"{API}/spare-dispatches/stock-lines", json=body, headers=acme.headers()), 201)
    assert [(r["serial_number"], float(r["qty"])) for r in saved] == [("SN-A", 1.0), ("SN-B", 1.0), (None, 3.0)]
    assert all(r["kind"] == "stock" for r in saved)
    # Same serial twice, a serial already in stock, a line with no qty: nothing is saved.
    refused(client.post(f"{API}/spare-dispatches/stock-lines",
                        json={"lines": [{**line, "serial_number": "X", "qty": "1"}, {**line, "serial_number": "x", "qty": "1"}]},
                        headers=acme.headers()), 409)
    refused(client.post(f"{API}/spare-dispatches/stock-lines",
                        json={"lines": [{**line, "serial_number": "sn-a", "qty": "1"}]}, headers=acme.headers()), 409)
    refused(client.post(f"{API}/spare-dispatches/stock-lines", json={"lines": [{**line}]}, headers=acme.headers()), 422)
    assert len(ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers()))) == 3


def test_new_dispatch_lines_share_one_dc_and_respect_stock(client, acme):
    fan = _stock(client, acme, qty="3", serial_number=None, spare_name="Fan")
    psu = _stock(client, acme, qty="1", serial_number="PSU-1", spare_name="PSU")
    head = {"kind": "dispatch", "entry_date": date.today().isoformat(), "company_name": "Acme Hospital", "rma_no": "RMA-77"}
    body = {"lines": [{**head, "stock_id": fan["id"], "spare_name": "Fan", "qty": "2"},
                      {**head, "stock_id": psu["id"], "spare_name": "PSU", "serial_number": "PSU-1", "qty": "1"}]}
    saved = ok(client.post(f"{API}/spare-dispatches/dispatch-lines", json=body, headers=acme.headers()), 201)
    assert len(saved) == 3 and len({r["dc_number"] for r in saved}) == 1 and saved[0]["dc_number"]
    stock = {r["id"]: r for r in ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers()))}
    assert float(stock[fan["id"]]["available_qty"]) == 1 and float(stock[psu["id"]]["available_qty"]) == 0
    # Two lines asking the same entry for more than it has together: refused, nothing saved.
    over = {"lines": [{**head, "stock_id": fan["id"], "qty": "1"}, {**head, "stock_id": fan["id"], "qty": "1"}]}
    refused(client.post(f"{API}/spare-dispatches/dispatch-lines", json=over, headers=acme.headers()), 409)
    refused(client.post(f"{API}/spare-dispatches/dispatch-lines", json={"lines": [{**head, "qty": "1", "spare_code": "X"}]},
                        headers=acme.headers()), 422)
    assert len(ok(client.get(f"{API}/spare-dispatches?kind=dispatch", headers=acme.headers()))) == 3


def test_new_stock_records_fresh_or_repaired_with_the_count(client, acme):
    body = {"lines": [
        {"spare_name": "Fan", "qty": "1", "serial_number": "R-1", "category": "Cooling", "stock_condition": "repaired", "repair_count": 2},
        {"spare_name": "Fan", "qty": "1", "serial_number": "R-2", "category": "Cooling", "stock_condition": "repaired", "repair_count": 0},
        {"spare_name": "Fan", "qty": "2", "stock_condition": "fresh", "repair_count": 5},
    ]}
    saved = ok(client.post(f"{API}/spare-dispatches/stock-lines", json=body, headers=acme.headers()), 201)
    assert [(r["stock_condition"], r["repair_count"]) for r in saved] == [("repaired", 2), ("repaired", 1), ("fresh", 0)]


def test_repaired_times_adds_the_trc_repairs_to_what_was_entered(client, acme):
    saved = ok(client.post(f"{API}/spare-dispatches/stock-lines", json={"lines": [
        {"spare_code": "RP-1", "spare_name": "Board", "serial_number": "RP-SN", "category": "Boards", "qty": "1", "stock_condition": "repaired", "repair_count": 1},
    ]}, headers=acme.headers()), 201)[0]
    assert saved["repaired_times"] == 1
    ok(client.post(f"{API}/trc-receipts", json={"serial_number": "RP-SN", "qty": "1", "repair_status": "repaired"}, headers=acme.headers()), 201)
    ok(client.post(f"{API}/trc-receipts", json={"serial_number": "RP-SN", "qty": "1", "repair_status": "replaced"}, headers=acme.headers()), 201)
    row = next(r for r in ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers())) if r["id"] == saved["id"])
    assert row["trc_repairs"] == 1 and row["repaired_times"] == 2


def test_stock_keeps_its_category_and_a_used_category_cannot_be_deleted(client, acme):
    cat = ok(client.post("/api/v1/crm/masters/spare-categories", json={"name": "Laptop"}, headers=acme.headers()), 201)
    line = {"spare_name": "Dell laptop", "qty": "1"}
    saved = ok(client.post(f"{API}/spare-dispatches/stock-lines", json={"lines": [
        {**line, "category": " Laptop ", "serial_number": "DL-1"}, {**line, "category": ""},
    ]}, headers=acme.headers()), 201)
    assert [r["category"] for r in saved] == ["Laptop", None]
    edited = ok(client.put(f"{API}/spare-dispatches/{saved[1]['id']}",
                           json=_s(dc_number=None, serial_number="DL-2", category="Laptop"), headers=acme.headers()))
    assert edited["category"] == "Laptop"
    # Two stock entries are filed under it, so it can only be switched off.
    refused(client.delete(f"/api/v1/crm/masters/spare-categories/{cat['id']}", headers=acme.headers()), 409)
    spare = ok(client.post("/api/v1/crm/masters/spare-categories", json={"name": "Printer"}, headers=acme.headers()), 201)
    assert client.delete(f"/api/v1/crm/masters/spare-categories/{spare['id']}", headers=acme.headers()).status_code == 204


def test_a_serial_is_unique_within_its_category(client, acme):
    url = f"{API}/spare-dispatches/stock-lines"
    laptop = ok(client.post(url, json={"lines": [{"spare_name": "Dell laptop", "category": "Laptop", "serial_number": "12345", "qty": "1"}]},
                            headers=acme.headers()), 201)[0]
    # The same serial under another category is another unit.
    ok(client.post(url, json={"lines": [{"spare_name": "Logitech keyboard", "category": "Keyboard", "serial_number": "12345", "qty": "1"}]},
                   headers=acme.headers()), 201)
    # Under the same category (any case, any spaces) it is the same unit again.
    refused(client.post(url, json={"lines": [{"spare_name": "HP laptop", "category": " laptop ", "serial_number": " 12345", "qty": "1"}]},
                        headers=acme.headers()), 409, "duplicate_serial")
    refused(client.post(url, json={"lines": [{"spare_name": "A", "category": "Mouse", "serial_number": "M-1", "qty": "1"},
                                             {"spare_name": "B", "category": "mouse", "serial_number": "m-1", "qty": "1"}]},
                        headers=acme.headers()), 409, "duplicate_serial")
    # A serial needs a category, on New stock and on Edit.
    refused(client.post(url, json={"lines": [{"spare_name": "C", "serial_number": "X-1", "qty": "1"}]}, headers=acme.headers()), 422, "category_required")
    refused(client.put(f"{API}/spare-dispatches/{laptop['id']}", json=_s(dc_number=None, serial_number="12345", category=""),
                       headers=acme.headers()), 422, "category_required")
    # Editing the keyboard over to Laptop would make a second Laptop 12345; editing the laptop itself is fine.
    ok(client.put(f"{API}/spare-dispatches/{laptop['id']}", json=_s(dc_number=None, serial_number="12345", category="Laptop"),
                  headers=acme.headers()))
    keyboard = next(r for r in ok(client.get(f"{API}/spare-dispatches?kind=stock", headers=acme.headers())) if r["category"] == "Keyboard")
    refused(client.put(f"{API}/spare-dispatches/{keyboard['id']}", json=_s(dc_number=None, serial_number="12345", category="Laptop"),
                       headers=acme.headers()), 409, "duplicate_serial")


def test_dispatch_group_edit_updates_adds_and_deletes_lines_of_one_dc(client, acme):
    """Edit dispatch opens every line of the D.C: kept lines are updated, new ones join the same D.C, left-out ones go."""
    a = _stock(client, acme, qty="5", serial_number=None, spare_name="PSU")
    b = _stock(client, acme, qty="2", serial_number=None, spare_name="Fan")
    head = {"kind": "dispatch", "company_name": "Acme Hospital", "entry_date": date.today().isoformat()}
    saved = ok(client.post(f"{API}/spare-dispatches/dispatch-lines",
                           json={"lines": [{**head, "stock_id": a["id"], "qty": "2"}, {**head, "stock_id": b["id"], "qty": "1"}]},
                           headers=acme.headers()), 201)
    dc = saved[0]["dc_number"]
    assert len(saved) == 3 and {r["dc_number"] for r in saved} == {dc}
    psu = [r for r in saved if r["stock_id"] == a["id"]]
    fan = [r for r in saved if r["stock_id"] == b["id"]][0]

    group = {"dc_number": dc, "lines": [
        {"id": psu[0]["id"], "kind": "dispatch", "stock_id": a["id"], "qty": "1", "rma_no": "RMA-1", "company_name": "Globex Clinic"},
        {"kind": "dispatch", "stock_id": b["id"], "qty": "1", "company_name": "Globex Clinic"},
    ]}
    out = ok(client.put(f"{API}/spare-dispatches/dc-group", json=group, headers=acme.headers()), 200)
    assert len(out) == 2 and {r["dc_number"] for r in out} == {dc}
    rows = [r for r in ok(client.get(f"{API}/spare-dispatches?kind=dispatch", headers=acme.headers()), 200) if r["dc_number"] == dc]
    ids = {r["id"] for r in rows}
    assert psu[0]["id"] in ids and psu[1]["id"] not in ids and fan["id"] not in ids and len(rows) == 2
    kept = next(r for r in rows if r["id"] == psu[0]["id"])
    assert kept["rma_no"] == "RMA-1" and kept["company_name"] == "Globex Clinic" and kept["remarks"] is None

    # More than the stock has, across the group, is refused and nothing changes.
    over = {"dc_number": dc, "lines": [{"id": r["id"], "kind": "dispatch", "stock_id": r["stock_id"], "qty": "1"} for r in rows]
            + [{"kind": "dispatch", "stock_id": b["id"], "qty": "5"}]}
    refused(client.put(f"{API}/spare-dispatches/dc-group", json=over, headers=acme.headers()), 409)
    after = [r for r in ok(client.get(f"{API}/spare-dispatches?kind=dispatch", headers=acme.headers()), 200) if r["dc_number"] == dc]
    assert {r["id"] for r in after} == ids
    refused(client.put(f"{API}/spare-dispatches/dc-group", json={"dc_number": "NOPE", "lines": over["lines"]}, headers=acme.headers()), 404)
