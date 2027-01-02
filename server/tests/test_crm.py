"""CRM: the pipeline, the money, and the tenant boundary.

The tests here are chosen for the failures that would actually hurt:

* one company reading another's leads, customers or quotations,
* an employee reading a colleague's pipeline (the module is called "My Leads"),
* quotation arithmetic — the totals a customer checks, and the CGST/SGST versus
  IGST decision that a wrong answer turns into a tax problem,
* the denormalised ``next_follow_up_at``, which is fast precisely because it is
  written by hand and therefore the thing most likely to drift,
* and conversion, which must happen exactly once.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest


def _iso(when: datetime) -> str:
    return when.astimezone(timezone.utc).isoformat()


@pytest.fixture
def acme(tenants):
    return tenants[0]


@pytest.fixture
def globex(tenants):
    return tenants[1]


def _masters(client, tenant, kind: str) -> list[dict]:
    response = client.get(f"/api/v1/crm/masters/{kind}", headers=tenant.headers())
    assert response.status_code == 200, response.text
    return response.json()


_LEAD_SEQ = iter(range(1, 10_000))


def _new_lead(client, tenant, **overrides) -> dict:
    # A lead's name is unique unless the setting allows repeats, so each helper lead gets its own.
    payload = {"name": f"Rohit Sharma {next(_LEAD_SEQ)}", "mobile": "919000000001", **overrides}
    response = client.post("/api/v1/crm/leads", json=payload, headers=tenant.headers())
    assert response.status_code == 201, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# Masters and seeding
# --------------------------------------------------------------------------- #


def test_masters_seed_on_first_read(client, acme):
    statuses = _masters(client, acme, "statuses")
    assert [s["name"] for s in statuses][:2] == ["Pending", "Contacted"]
    assert sum(1 for s in statuses if s["behaviour"] == "default") == 1
    assert _masters(client, acme, "visit-types")
    assert _masters(client, acme, "dispositions")
    # India's states arrive with their GST codes, which is what decides the tax
    # split on a quotation.
    states = _masters(client, acme, "states")
    assert any(s["name"] == "Maharashtra" and s["gst_code"] == "27" for s in states)


def test_seeding_is_idempotent(client, acme):
    first = _masters(client, acme, "statuses")
    second = _masters(client, acme, "statuses")
    assert len(first) == len(second)


def test_master_delete_refused_while_in_use(client, acme):
    statuses = _masters(client, acme, "statuses")
    pending = next(s for s in statuses if s["behaviour"] == "default")
    _new_lead(client, acme)

    response = client.delete(
        f"/api/v1/crm/masters/statuses/{pending['id']}", headers=acme.headers()
    )
    assert response.status_code == 409
    assert response.json()["detail"]["reason"] == "master_in_use"


def test_employee_may_read_masters_but_not_write_them(client, acme):
    assert client.get(
        "/api/v1/crm/masters/sources", headers=acme.headers(acme.employee_token)
    ).status_code == 200
    denied = client.post(
        "/api/v1/crm/masters/sources",
        json={"name": "Exhibition"},
        headers=acme.headers(acme.employee_token),
    )
    assert denied.status_code == 403


# --------------------------------------------------------------------------- #
# Leads
# --------------------------------------------------------------------------- #


def test_new_lead_lands_on_the_default_stage_and_gets_a_code(client, acme):
    lead = _new_lead(client, acme)
    assert lead["status_name"] == "Pending"
    assert lead["code"] and len(lead["code"]) >= 6
    # Blank WhatsApp means "same as mobile" — the console offers exactly that.
    assert lead["whatsapp"] == lead["mobile"]


def test_lead_codes_are_unique_within_a_workspace(client, acme):
    codes = {_new_lead(client, acme, mobile=f"91900000{i:04d}")["code"] for i in range(12)}
    assert len(codes) == 12


def test_leads_are_scoped_to_the_tenant(client, acme, globex):
    _new_lead(client, acme, name="Acme Prospect")
    _new_lead(client, globex, name="Globex Prospect", mobile="919000000002")

    rows = client.get("/api/v1/crm/leads", headers=acme.headers()).json()["rows"]
    assert [r["name"] for r in rows] == ["Acme Prospect"]


def test_one_tenant_cannot_read_anothers_lead(client, acme, globex):
    lead = _new_lead(client, acme)
    response = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=globex.headers())
    # 404, not 403: a 403 would confirm the id exists somewhere.
    assert response.status_code == 404


def test_an_employee_sees_only_their_own_pipeline(client, acme):
    mine = _new_lead(client, acme, name="Mine", owner_id=str(acme.employee.id))
    _new_lead(client, acme, name="Somebody else's", mobile="919000000003",
              owner_id=str(acme.owner.id))

    rows = client.get(
        "/api/v1/crm/leads", headers=acme.headers(acme.employee_token)
    ).json()["rows"]
    names = {r["name"] for r in rows}
    assert "Mine" in names
    assert "Somebody else's" not in names
    assert client.get(
        f"/api/v1/crm/leads/{mine['id']}", headers=acme.headers(acme.employee_token)
    ).status_code == 200


def test_unassigned_leads_are_shown_only_to_the_admin(client, acme):
    """A lead with no owner is the administrator's to hand out: an employee does not see it."""
    _new_lead(client, acme, name="Nobody's yet")
    rows = client.get(
        "/api/v1/crm/leads", headers=acme.headers(acme.employee_token)
    ).json()["rows"]
    assert rows == []
    rows = client.get("/api/v1/crm/leads", headers=acme.headers()).json()["rows"]
    assert [r["name"] for r in rows] == ["Nobody's yet"]


def test_status_move_is_recorded_on_the_timeline(client, acme):
    lead = _new_lead(client, acme)
    qualified = next(s for s in _masters(client, acme, "statuses") if s["name"] == "Qualified")

    moved = client.post(
        f"/api/v1/crm/leads/{lead['id']}/status",
        json={"status_id": qualified["id"], "note": "Budget confirmed"},
        headers=acme.headers(),
    )
    assert moved.status_code == 200
    detail = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    entries = [a["body"] for a in detail["activities"]]
    assert any("Pending → Qualified" in e and "Budget confirmed" in e for e in entries)


def test_bulk_assign_moves_ownership(client, acme):
    ids = [_new_lead(client, acme, mobile=f"91911100{i:04d}")["id"] for i in range(3)]
    response = client.post(
        "/api/v1/crm/leads/assign",
        json={"lead_ids": ids, "owner_id": str(acme.employee.id)},
        headers=acme.headers(),
    )
    assert response.json() == {"moved": 3}
    rows = client.get("/api/v1/crm/leads", headers=acme.headers()).json()["rows"]
    assert {r["owner_id"] for r in rows} == {str(acme.employee.id)}


def test_import_skips_duplicates_by_mobile(client, acme):
    _new_lead(client, acme, mobile="919000000010")
    result = client.post(
        "/api/v1/crm/leads/import",
        json={
            "rows": [
                {"name": "Already here", "mobile": "919000000010"},
                {"name": "New one", "mobile": "919000000011", "source": "Exhibition"},
            ],
            "skip_duplicates": True,
        },
        headers=acme.headers(),
    ).json()
    assert result == {"created": 1, "skipped": 1, "errors": [], "skipped_rows": [1]}
    # An unknown source is created rather than dropped; an unknown status is not.
    assert any(s["name"] == "Exhibition" for s in _masters(client, acme, "sources"))


def test_export_returns_csv_for_the_same_scope(client, acme):
    _new_lead(client, acme, name="Exportable")
    response = client.get("/api/v1/crm/leads/export", headers=acme.headers())
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert "Exportable" in response.text


# --------------------------------------------------------------------------- #
# Follow-ups and the denormalised column
# --------------------------------------------------------------------------- #


def test_follow_up_writes_and_clears_next_follow_up_at(client, acme):
    lead = _new_lead(client, acme)
    due = datetime.now(timezone.utc) + timedelta(days=1)

    created = client.post(
        "/api/v1/crm/follow-ups",
        json={"lead_id": lead["id"], "due_at": _iso(due), "purpose": "Send pricing"},
        headers=acme.headers(),
    )
    assert created.status_code == 201

    after = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert after["next_follow_up_at"] is not None

    client.post(
        f"/api/v1/crm/follow-ups/{created.json()['id']}/complete",
        json={"outcome": "Sent"},
        headers=acme.headers(),
    )
    cleared = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert cleared["next_follow_up_at"] is None


def test_earliest_pending_follow_up_wins(client, acme):
    lead = _new_lead(client, acme)
    later = datetime.now(timezone.utc) + timedelta(days=5)
    sooner = datetime.now(timezone.utc) + timedelta(days=2)
    for due in (later, sooner):
        client.post(
            "/api/v1/crm/follow-ups",
            json={"lead_id": lead["id"], "due_at": _iso(due)},
            headers=acme.headers(),
        )
    row = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert row["next_follow_up_at"].startswith(sooner.date().isoformat())


def test_completing_a_follow_up_can_book_the_next_one(client, acme):
    lead = _new_lead(client, acme)
    first = client.post(
        "/api/v1/crm/follow-ups",
        json={"lead_id": lead["id"], "due_at": _iso(datetime.now(timezone.utc))},
        headers=acme.headers(),
    ).json()
    next_due = datetime.now(timezone.utc) + timedelta(days=3)
    client.post(
        f"/api/v1/crm/follow-ups/{first['id']}/complete",
        json={"outcome": "Spoke", "next_due_at": _iso(next_due), "next_purpose": "Close"},
        headers=acme.headers(),
    )
    pending = client.get(
        "/api/v1/crm/follow-ups?status=pending", headers=acme.headers()
    ).json()
    assert [p["purpose"] for p in pending] == ["Close"]


def test_a_terminal_stage_cancels_outstanding_follow_ups(client, acme):
    lead = _new_lead(client, acme)
    client.post(
        "/api/v1/crm/follow-ups",
        json={"lead_id": lead["id"], "due_at": _iso(datetime.now(timezone.utc))},
        headers=acme.headers(),
    )
    lost = next(s for s in _masters(client, acme, "statuses") if s["behaviour"] == "lost")
    client.post(
        f"/api/v1/crm/leads/{lead['id']}/status",
        json={"status_id": lost["id"], "note": "Went with a competitor"},
        headers=acme.headers(),
    )
    assert client.get("/api/v1/crm/follow-ups?status=pending", headers=acme.headers()).json() == []
    row = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert row["lost_reason"] == "Went with a competitor"
    assert row["next_follow_up_at"] is None


def test_overdue_is_computed_server_side(client, acme):
    lead = _new_lead(client, acme)
    client.post(
        "/api/v1/crm/follow-ups",
        json={
            "lead_id": lead["id"],
            "due_at": _iso(datetime.now(timezone.utc) - timedelta(days=2)),
        },
        headers=acme.headers(),
    )
    rows = client.get("/api/v1/crm/follow-ups?window=overdue", headers=acme.headers()).json()
    assert len(rows) == 1 and rows[0]["is_overdue"] is True


# --------------------------------------------------------------------------- #
# Conversion
# --------------------------------------------------------------------------- #


def test_conversion_creates_a_customer_and_marks_the_lead_won(client, acme):
    lead = _new_lead(client, acme, company="Sharma Traders")
    response = client.post(
        f"/api/v1/crm/leads/{lead['id']}/convert",
        json={
            "plan": {
                "product_name": "Bizinteract",
                "plan_name": "Enterprise",
                "start_on": date.today().isoformat(),
                "amount": "25000.00",
            }
        },
        headers=acme.headers(),
    )
    assert response.status_code == 201
    customer = response.json()
    assert customer["name"] == lead["name"]
    assert customer["converted_from_lead_id"] == lead["id"]
    assert customer["primary_plan"]["product_name"] == "Bizinteract"

    after = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert after["customer_id"] == customer["id"]
    assert after["status_behaviour"] == "won"


def test_a_lead_converts_only_once(client, acme):
    lead = _new_lead(client, acme)
    assert client.post(
        f"/api/v1/crm/leads/{lead['id']}/convert", json={}, headers=acme.headers()
    ).status_code == 201
    second = client.post(
        f"/api/v1/crm/leads/{lead['id']}/convert", json={}, headers=acme.headers()
    )
    assert second.status_code == 409
    assert second.json()["detail"]["reason"] == "already_converted"


def test_a_converted_lead_cannot_be_deleted(client, acme):
    lead = _new_lead(client, acme)
    client.post(f"/api/v1/crm/leads/{lead['id']}/convert", json={}, headers=acme.headers())
    response = client.delete(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers())
    assert response.status_code == 409
    assert response.json()["detail"]["reason"] == "lead_converted"


def test_deleting_a_lead_keeps_the_reason_in_the_audit_log(client, acme):
    lead = _new_lead(client, acme)
    gone = client.delete(f"/api/v1/crm/leads/{lead['id']}", params={"reason": "Duplicate entry"}, headers=acme.headers())
    assert gone.status_code == 204
    from app.db.session import SessionLocal
    from app.models import AuditLog
    with SessionLocal() as db:
        log = db.query(AuditLog).filter_by(action="crm.lead.delete", target_id=lead["id"]).one()
        assert log.detail["reason"] == "Duplicate entry" and log.detail["name"] == lead["name"]


# --------------------------------------------------------------------------- #
# Customers, support and visits
# --------------------------------------------------------------------------- #


def _customer(client, tenant, **overrides) -> dict:
    payload = {"name": "Advotalk", "mobile": "919599322060", **overrides}
    response = client.post("/api/v1/crm/customers", json=payload, headers=tenant.headers())
    assert response.status_code == 201, response.text
    return response.json()


def test_customer_codes_are_generated_and_unique(client, acme):
    first, second = _customer(client, acme), _customer(client, acme, mobile="919599322061")
    assert first["code"] != second["code"]
    clash = client.post(
        "/api/v1/crm/customers",
        json={"name": "Duplicate", "mobile": "919599322062", "code": first["code"]},
        headers=acme.headers(),
    )
    assert clash.status_code == 409


def test_renewal_window_filters_the_customer_list(client, acme):
    customer = _customer(client, acme)
    client.post(
        f"/api/v1/crm/customers/{customer['id']}/plans",
        json={
            "product_name": "Bizinteract",
            "start_on": date.today().isoformat(),
            "renewal_on": (date.today() + timedelta(days=10)).isoformat(),
            "amount": "1000",
        },
        headers=acme.headers(),
    )
    due = client.get("/api/v1/crm/customers?renewal=due", headers=acme.headers()).json()
    assert [c["id"] for c in due] == [customer["id"]]
    assert client.get("/api/v1/crm/customers?renewal=expired", headers=acme.headers()).json() == []


def _item(client, acme, name="Bizinteract", code="BIZ-1", price="25000"):
    r = client.post(
        "/api/v1/erp/items",
        json={"code": code, "name": name, "item_type": "service", "sale_price": price,
              "gst_percent": "18"},
        headers=acme.headers(),
    )
    assert r.status_code in (200, 201), r.text
    return r.json()


def test_customer_plan_takes_an_item_and_a_typed_renewal_date(client, acme):
    item = _item(client, acme)
    customer = _customer(client, acme)
    row = client.post(
        f"/api/v1/crm/customers/{customer['id']}/plans",
        json={
            "product_id": item["id"], "start_on": "2026-01-01", "end_on": "2027-01-01",
            "amount": "25000",
        },
        headers=acme.headers(),
    ).json()
    assert row["product_id"] == item["id"] and row["product_name"] == "Bizinteract"
    # Nothing works the end date out any more: there is no plan term to read.
    assert row["end_on"] == "2027-01-01"
    # Renewal defaults to the end date rather than being left empty — an
    # unscheduled renewal is one that gets noticed after it lapses.
    assert row["renewal_on"] == "2027-01-01"
    typed = client.post(
        f"/api/v1/crm/customers/{customer['id']}/plans",
        json={"product_id": item["id"], "start_on": "2026-01-01", "end_on": "2027-01-01",
              "renewal_on": "2026-12-01"},
        headers=acme.headers(),
    ).json()
    assert typed["renewal_on"] == "2026-12-01"


def test_a_lead_can_be_interested_in_an_item(client, acme):
    item = _item(client, acme, name="Firewall", code="FW-1")
    lead = _new_lead(client, acme, product_id=item["id"])
    assert lead["product_id"] == item["id"] and lead["product_name"] == "Firewall"


def test_product_and_plan_masters_are_gone(client, acme):
    for kind in ("products", "plans"):
        r = client.get(f"/api/v1/crm/masters/{kind}", headers=acme.headers())
        assert r.status_code in (404, 422), (kind, r.status_code)


def test_logging_a_call_can_book_a_follow_up(client, acme):
    customer = _customer(client, acme)
    dispositions = _masters(client, acme, "dispositions")
    resolved = next(d for d in dispositions if d["closes_interaction"])
    due = datetime.now(timezone.utc) + timedelta(days=1)

    logged = client.post(
        "/api/v1/crm/interactions",
        json={
            "customer_id": customer["id"], "direction": "inbound",
            "disposition_id": resolved["id"], "remarks": "Asked about renewal",
            "follow_up_at": _iso(due), "follow_up_purpose": "Renewal quote",
        },
        headers=acme.headers(),
    )
    assert logged.status_code == 201
    body = logged.json()
    # A disposition that means "done" closes the call unless told otherwise.
    assert body["status"] == "closed"
    assert body["follow_up_id"]
    assert body["ticket_no"].startswith("TKT-")

    summary = client.get("/api/v1/crm/interactions/summary", headers=acme.headers()).json()
    assert summary["logged_today"] == 1 and summary["closed"] == 1


def test_visit_lifecycle_and_numbering(client, acme):
    customer = _customer(client, acme)
    service = next(v for v in _masters(client, acme, "visit-types") if v["name"] == "Service Visit")
    visit = client.post(
        "/api/v1/crm/visits",
        json={
            "customer_id": customer["id"], "visit_type_id": service["id"],
            "scheduled_at": _iso(datetime.now(timezone.utc) + timedelta(days=1)),
            "purpose": "Quarterly service",
        },
        headers=acme.headers(),
    )
    assert visit.status_code == 201
    row = visit.json()
    assert row["visit_no"] == "VST-0001"
    assert row["status"] == "scheduled"
    # A blank address falls back to the customer's, resolved at read time.
    assert row["mobile"] == customer["mobile"]

    started = client.post(
        f"/api/v1/crm/visits/{row['id']}/start", json={}, headers=acme.headers()
    ).json()
    assert started["status"] == "in_progress"

    closed = client.post(
        f"/api/v1/crm/visits/{row['id']}/close",
        json={"outcome": "Filter replaced"},
        headers=acme.headers(),
    ).json()
    assert closed["status"] == "completed" and closed["duration_minutes"] is not None


def test_a_visit_type_that_requires_otp_refuses_a_bare_check_in(client, acme):
    customer = _customer(client, acme)
    collection = next(v for v in _masters(client, acme, "visit-types") if v["requires_otp"])
    visit = client.post(
        "/api/v1/crm/visits",
        json={
            "customer_id": customer["id"], "visit_type_id": collection["id"],
            "scheduled_at": _iso(datetime.now(timezone.utc)),
        },
        headers=acme.headers(),
    ).json()

    blocked = client.post(f"/api/v1/crm/visits/{visit['id']}/start", json={},
                          headers=acme.headers())
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["reason"] == "otp_not_issued"

    otp = client.post(f"/api/v1/crm/visits/{visit['id']}/otp", headers=acme.headers()).json()["otp"]
    wrong = client.post(
        f"/api/v1/crm/visits/{visit['id']}/start", json={"otp": "000000"}, headers=acme.headers()
    )
    assert wrong.status_code == 403

    right = client.post(
        f"/api/v1/crm/visits/{visit['id']}/start", json={"otp": otp}, headers=acme.headers()
    ).json()
    assert right["status"] == "in_progress" and right["otp_verified"] is True


# --------------------------------------------------------------------------- #
# Quotations — the arithmetic
# --------------------------------------------------------------------------- #


def _quotation(client, tenant, lines, **overrides) -> dict:
    payload = {
        "quote_date": date.today().isoformat(),
        "customer_name": "Advotalk",
        "lines": lines,
        **overrides,
    }
    response = client.post("/api/v1/crm/quotations", json=payload, headers=tenant.headers())
    assert response.status_code == 201, response.text
    return response.json()


def test_line_totals_and_gst_split_within_the_state(client, acme):
    quote = _quotation(
        client, acme,
        [{"name": "Bizinteract Enterprise", "quantity": "2", "rate": "10000",
          "discount": "10", "discount_is_percent": True, "gst_percent": "18"}],
    )
    line = quote["lines"][0]
    # 2 × 10000 = 20000, less 10% = 18000 taxable, 18% GST = 3240.
    assert line["taxable_value"] == "18000.00"
    assert line["tax_amount"] == "3240.00"
    assert quote["grand_total"] == "21240.00"
    # No company state configured in the fixture, so this is treated as
    # intra-state — the common case, and visible on the document either way.
    assert quote["is_interstate"] is False
    assert quote["cgst"] == "1620.00" and quote["sgst"] == "1620.00"
    assert quote["igst"] == "0.00"


def test_igst_when_the_place_of_supply_differs(client, acme):
    client.put(
        "/api/v1/org/company",
        json={"state": "Maharashtra"},
        headers=acme.headers(),
    )
    quote = _quotation(
        client, acme,
        [{"name": "Consulting", "quantity": "1", "rate": "1000", "gst_percent": "18"}],
        state="Karnataka",
    )
    assert quote["is_interstate"] is True
    assert quote["igst"] == "180.00"
    assert quote["cgst"] == "0.00" and quote["sgst"] == "0.00"


def test_cgst_and_sgst_always_sum_to_the_tax_charged(client, acme):
    """An odd number of paise must not vanish in the halving."""
    quote = _quotation(
        client, acme,
        [{"name": "Odd", "quantity": "1", "rate": "99.99", "gst_percent": "5"}],
    )
    total_tax = float(quote["cgst"]) + float(quote["sgst"])
    assert round(total_tax, 2) == round(float(quote["lines"][0]["tax_amount"]), 2)


def test_a_discount_larger_than_the_line_is_clamped(client, acme):
    quote = _quotation(
        client, acme,
        [{"name": "Freebie", "quantity": "1", "rate": "500", "discount": "900",
          "discount_is_percent": False, "gst_percent": "18"}],
    )
    assert quote["lines"][0]["taxable_value"] == "0.00"
    assert quote["grand_total"] == "0.00"


def test_quotation_numbers_are_sequential_per_year(client, acme):
    first = _quotation(client, acme, [], quote_date="2026-04-01")
    second = _quotation(client, acme, [], quote_date="2026-05-01")
    next_year = _quotation(client, acme, [], quote_date="2027-01-05")
    assert first["number"] == "QT-2026-0001"
    assert second["number"] == "QT-2026-0002"
    assert next_year["number"] == "QT-2027-0001"


def test_valid_until_defaults_from_settings(client, acme):
    quote = _quotation(client, acme, [], quote_date="2026-09-01")
    # 15 days is the shipped default.
    assert quote["valid_until"] == "2026-09-16"


def test_an_answered_quotation_cannot_be_edited(client, acme):
    quote = _quotation(client, acme, [{"name": "Thing", "rate": "100"}])
    client.post(
        f"/api/v1/crm/quotations/{quote['id']}/status",
        json={"status": "accepted"},
        headers=acme.headers(),
    )
    blocked = client.put(
        f"/api/v1/crm/quotations/{quote['id']}",
        json={"quote_date": date.today().isoformat(), "lines": []},
        headers=acme.headers(),
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["reason"] == "quotation_decided"


def test_duplicate_copies_the_lines_into_a_fresh_draft(client, acme):
    original = _quotation(
        client, acme, [{"name": "Bizinteract", "quantity": "1", "rate": "1000", "gst_percent": "18"}]
    )
    copy = client.post(
        f"/api/v1/crm/quotations/{original['id']}/duplicate", headers=acme.headers()
    ).json()
    assert copy["number"] != original["number"]
    assert copy["status"] == "draft"
    assert [line["name"] for line in copy["lines"]] == ["Bizinteract"]


def test_a_sent_quotation_can_be_deleted_with_a_reason(client, acme):
    quote = _quotation(client, acme, [])
    client.post(
        f"/api/v1/crm/quotations/{quote['id']}/status",
        json={"status": "sent"},
        headers=acme.headers(),
    )
    links = client.get(f"/api/v1/crm/quotations/{quote['id']}/links", headers=acme.headers())
    assert links.status_code == 200, links.text
    assert links.json()["number"] == quote["number"] and links.json()["sales_orders"] == []
    gone = client.delete(f"/api/v1/crm/quotations/{quote['id']}", params={"reason": "Wrong rates"}, headers=acme.headers())
    assert gone.status_code == 204
    assert client.get(f"/api/v1/crm/quotations/{quote['id']}", headers=acme.headers()).status_code == 404
    from app.db.session import SessionLocal
    from app.models import AuditLog
    with SessionLocal() as db:
        log = db.query(AuditLog).filter_by(action="crm.quotation_deleted", target_id=quote["id"]).one()
        assert log.detail["reason"] == "Wrong rates" and log.detail["status"] == "sent"


def test_quotations_do_not_cross_the_tenant_boundary(client, acme, globex):
    quote = _quotation(client, acme, [])
    assert client.get(
        f"/api/v1/crm/quotations/{quote['id']}", headers=globex.headers()
    ).status_code == 404
    assert client.get("/api/v1/crm/quotations", headers=globex.headers()).json() == []


# --------------------------------------------------------------------------- #
# Dashboard
# --------------------------------------------------------------------------- #


def test_dashboard_counts_and_funnel(client, acme):
    for i in range(3):
        _new_lead(client, acme, mobile=f"91922200{i:04d}")
    converted = _new_lead(client, acme, mobile="919222009999")
    client.post(f"/api/v1/crm/leads/{converted['id']}/convert", json={}, headers=acme.headers())

    data = client.get("/api/v1/crm/dashboard", headers=acme.headers()).json()
    assert data["total_leads"] == 4
    assert data["converted_leads"] == 1
    assert data["conversion_rate"] == 25.0
    # Every day in the range is present, including the quiet ones.
    assert len(data["trend"]) == 30
    assert sum(point["new_leads"] for point in data["trend"]) == 4
    funnel = {stage["name"]: stage["count"] for stage in data["funnel"]}
    assert funnel["Pending"] == 3 and funnel["Won"] == 1
    assert any(owner["name"] == "Unassigned" for owner in data["owners"])


def test_dashboard_is_scoped_to_the_tenant(client, acme, globex):
    _new_lead(client, acme)
    data = client.get("/api/v1/crm/dashboard", headers=globex.headers()).json()
    assert data["total_leads"] == 0 and data["total_leads_all_time"] == 0


# --------------------------------------------------------------------------- #
# Reminders and public intake
# --------------------------------------------------------------------------- #


def test_reminder_wizard_saves_recipients_and_counts_sends(client, acme):
    reminder = client.post(
        "/api/v1/crm/reminders",
        json={
            "name": "Morning batch reminder",
            "message": "Your session starts at 7:00 am.",
            "audience": "list",
            "start_on": date.today().isoformat(),
            "end_on": (date.today() + timedelta(days=6)).isoformat(),
            "send_time": "10:00",
            "recipients": [
                {"name": "A", "email": "a@example.com"},
                {"name": "B", "email": "b@example.com"},
                # A repeated address is one person, not two emails.
                {"name": "B again", "email": "B@example.com"},
            ],
        },
        headers=acme.headers(),
    )
    assert reminder.status_code == 201
    body = reminder.json()
    assert body["recipient_count"] == 2
    assert body["scheduled_sends"] == 7
    assert body["is_active"] is False  # a saved draft never sends

    # A recipient with no email address is refused: reminders go out by email.
    bad = client.post(
        "/api/v1/crm/reminders",
        json={"name": "No address", "audience": "list", "start_on": date.today().isoformat(),
              "recipients": [{"name": "C"}]},
        headers=acme.headers(),
    )
    assert bad.status_code == 422


def test_weekday_filter_rejects_a_javascript_sunday(client, acme):
    response = client.post(
        "/api/v1/crm/reminders",
        json={"name": "Bad", "start_on": date.today().isoformat(), "weekdays": [0, 3]},
        headers=acme.headers(),
    )
    assert response.status_code == 422


def test_intake_is_closed_until_it_is_switched_on(client, acme):
    settings = client.get("/api/v1/crm/settings", headers=acme.headers()).json()
    assert settings["intake_url"] is None
    assert client.post(
        "/api/v1/crm/intake/anything",
        json={"name": "Walk-in", "mobile": "919000000031"},
        headers={"X-Org-Slug": acme.slug},
    ).status_code == 404


def test_intake_captures_a_lead_and_ignores_a_repeat(client, acme):
    client.put("/api/v1/crm/settings", json={"intake_enabled": True}, headers=acme.headers())
    url = client.get("/api/v1/crm/settings", headers=acme.headers()).json()["intake_url"]
    assert url
    path = url.split("/api/v1", 1)[1]

    payload = {"name": "Meta Lead", "mobile": "+91 90000-00041", "campaign": "Diwali offer"}
    first = client.post(f"/api/v1{path}", json=payload, headers={"X-Org-Slug": acme.slug})
    assert first.status_code == 200 and first.json()["ok"] is True

    # Meta redelivers. The second call must succeed and must not double the
    # pipeline — an error status there disables the whole subscription.
    second = client.post(f"/api/v1{path}", json=payload, headers={"X-Org-Slug": acme.slug})
    assert second.status_code == 200
    assert second.json()["lead_code"] == first.json()["lead_code"]

    rows = client.get("/api/v1/crm/leads", headers=acme.headers()).json()["rows"]
    assert len(rows) == 1
    assert rows[0]["mobile"] == "+919000000041"
    assert rows[0]["source_name"] == "Meta Ads"


def test_a_rotated_token_invalidates_the_old_capture_url(client, acme):
    client.put("/api/v1/crm/settings", json={"intake_enabled": True}, headers=acme.headers())
    old = client.get("/api/v1/crm/settings", headers=acme.headers()).json()["intake_url"]
    client.post("/api/v1/crm/settings/intake-token", headers=acme.headers())
    path = old.split("/api/v1", 1)[1]
    assert client.post(
        f"/api/v1{path}",
        json={"name": "Stale", "mobile": "919000000051"},
        headers={"X-Org-Slug": acme.slug},
    ).status_code == 404


def test_list_filters_by_industry_and_state(client, acme):
    industries = _masters(client, acme, "industries")
    states = _masters(client, acme, "states")
    assert len(industries) >= 2 and len(states) >= 2
    _new_lead(client, acme, mobile="919000000101",
              industry_id=industries[0]["id"], state_id=states[0]["id"])
    _new_lead(client, acme, mobile="919000000102",
              industry_id=industries[1]["id"], state_id=states[1]["id"])

    def count(**params) -> int:
        response = client.get("/api/v1/crm/leads", params=params, headers=acme.headers())
        assert response.status_code == 200, response.text
        return response.json()["total"]

    assert count() == 2
    assert count(industry_id=industries[0]["id"]) == 1
    assert count(state_id=states[1]["id"]) == 1
    assert count(industry_id=industries[0]["id"], state_id=states[1]["id"]) == 0


def test_follow_ups_filter_by_type_and_due_range(client, acme):
    lead = _new_lead(client, acme)
    now = datetime.now(timezone.utc)
    for days in (1, 5):
        client.post(
            "/api/v1/crm/follow-ups",
            json={"lead_id": lead["id"], "due_at": _iso(now + timedelta(days=days))},
            headers=acme.headers(),
        )

    def listed(**params):
        response = client.get("/api/v1/crm/follow-ups", params=params, headers=acme.headers())
        assert response.status_code == 200
        return response.json()

    assert len(listed(kind="lead")) == 2
    assert listed(kind="customer") == []
    in_range = listed(due_from=_iso(now), due_to=_iso(now + timedelta(days=2)))
    assert len(in_range) == 1
    assert len(listed(due_from=_iso(now + timedelta(days=3)))) == 1


def test_follow_ups_all_statuses_export_and_import(client, acme):
    lead = _new_lead(client, acme)
    now = datetime.now(timezone.utc)
    imported = client.post(
        "/api/v1/crm/follow-ups/import",
        json={"rows": [
            {"contact": lead["code"], "due_at": _iso(now + timedelta(days=1)), "purpose": "By code"},
            {"contact": lead["mobile"], "due_at": _iso(now + timedelta(days=2)), "purpose": "By mobile"},
            {"contact": "NOPE-404", "due_at": _iso(now + timedelta(days=3))},
        ]},
        headers=acme.headers(),
    )
    assert imported.status_code == 200
    body = imported.json()
    assert body["created"] == 2
    assert len(body["errors"]) == 1 and "Row 4" in body["errors"][0]

    first = client.get("/api/v1/crm/follow-ups", headers=acme.headers()).json()[0]
    client.delete(f"/api/v1/crm/follow-ups/{first['id']}", headers=acme.headers())
    every = client.get("/api/v1/crm/follow-ups", params={"status": "all"}, headers=acme.headers()).json()
    assert {row["status"] for row in every} == {"pending", "cancelled"}

    exported = client.get("/api/v1/crm/follow-ups/export", params={"status": "all"}, headers=acme.headers())
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    lines = exported.text.strip().splitlines()
    assert lines[0].startswith("Due,Contact type,Contact")
    assert len(lines) == 3


def test_follow_up_import_owner_column(client, acme):
    lead = _new_lead(client, acme)
    me = client.get("/api/v1/auth/me", headers=acme.headers()).json()
    due = _iso(datetime.now(timezone.utc) + timedelta(days=1))
    out = client.post(
        "/api/v1/crm/follow-ups/import",
        json={"rows": [
            {"contact": lead["code"], "due_at": due, "purpose": "Call: x", "owner": me["email"]},
            {"contact": lead["code"], "due_at": due, "owner": "Nobody Here"},
        ]},
        headers=acme.headers(),
    ).json()
    assert out["created"] == 1
    assert len(out["errors"]) == 1 and "Row 3" in out["errors"][0]
    rows = client.get("/api/v1/crm/follow-ups", headers=acme.headers()).json()
    assert rows[0]["owner_id"] == me["id"]


def test_a_visit_can_be_for_a_lead(client, acme):
    lead = _new_lead(client, acme)
    customer = _customer(client, acme)
    when = _iso(datetime.now(timezone.utc) + timedelta(days=1))

    visit = client.post(
        "/api/v1/crm/visits",
        json={"lead_id": lead["id"], "scheduled_at": when, "purpose": "Product demo"},
        headers=acme.headers(),
    )
    assert visit.status_code == 201
    row = visit.json()
    assert row["subject_kind"] == "lead"
    assert row["lead_id"] == lead["id"] and row["customer_id"] is None
    assert row["customer_name"] == lead["name"]
    assert row["mobile"] == lead["mobile"]

    # Exactly one subject: both, or neither, is refused.
    both = {"lead_id": lead["id"], "customer_id": customer["id"], "scheduled_at": when}
    assert client.post("/api/v1/crm/visits", json=both, headers=acme.headers()).status_code == 422
    neither = {"scheduled_at": when}
    assert client.post("/api/v1/crm/visits", json=neither, headers=acme.headers()).status_code == 422

    # Closing it can book the next follow-up against the lead.
    closed = client.post(
        f"/api/v1/crm/visits/{row['id']}/close",
        json={"outcome": "Liked it", "next_follow_up_at": _iso(datetime.now(timezone.utc) + timedelta(days=3))},
        headers=acme.headers(),
    )
    assert closed.status_code == 200
    after = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert after["next_follow_up_at"] is not None


def test_visits_export_follows_the_filters(client, acme):
    customer = _customer(client, acme)
    when = _iso(datetime.now(timezone.utc) + timedelta(days=1))
    for priority in ("high", "low"):
        client.post(
            "/api/v1/crm/visits",
            json={"customer_id": customer["id"], "scheduled_at": when, "priority": priority},
            headers=acme.headers(),
        )
    high = client.get("/api/v1/crm/visits", params={"priority": "high"}, headers=acme.headers()).json()
    assert [row["priority"] for row in high] == ["high"]

    exported = client.get("/api/v1/crm/visits/export", params={"priority": "high"}, headers=acme.headers())
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    lines = exported.text.strip().splitlines()
    assert lines[0].startswith("Visit No,Scheduled,Visit for,Name")
    assert len(lines) == 2 and ",high," in lines[1]


def test_follow_up_can_be_deleted_outright(client, acme):
    lead = _new_lead(client, acme)
    created = client.post(
        "/api/v1/crm/follow-ups",
        json={"lead_id": lead["id"], "due_at": _iso(datetime.now(timezone.utc) + timedelta(days=1))},
        headers=acme.headers(),
    ).json()
    gone = client.delete(f"/api/v1/crm/follow-ups/{created['id']}?permanent=true", headers=acme.headers())
    assert gone.status_code == 204
    rows = client.get("/api/v1/crm/follow-ups", headers=acme.headers()).json()
    assert all(r["id"] != created["id"] for r in rows)
    after = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert after["next_follow_up_at"] is None


def test_customer_delete_takes_its_visits_with_it(client, acme):
    customer = _customer(client, acme)
    service = next(v for v in _masters(client, acme, "visit-types") if v["name"] == "Service Visit")
    visit = client.post(
        "/api/v1/crm/visits",
        json={"customer_id": customer["id"], "visit_type_id": service["id"],
              "scheduled_at": _iso(datetime.now(timezone.utc) + timedelta(days=1))},
        headers=acme.headers(),
    ).json()
    assert client.delete(f"/api/v1/crm/customers/{customer['id']}", headers=acme.headers()).status_code == 204
    assert client.get(f"/api/v1/crm/customers/{customer['id']}", headers=acme.headers()).status_code == 404
    rows = client.get("/api/v1/crm/visits", headers=acme.headers()).json()
    assert all(r["id"] != visit["id"] for r in rows)


def test_visit_can_be_deleted(client, acme):
    customer = _customer(client, acme)
    service = next(v for v in _masters(client, acme, "visit-types") if v["name"] == "Service Visit")
    visit = client.post(
        "/api/v1/crm/visits",
        json={"customer_id": customer["id"], "visit_type_id": service["id"],
              "scheduled_at": _iso(datetime.now(timezone.utc) + timedelta(days=1))},
        headers=acme.headers(),
    ).json()
    gone = client.delete(f"/api/v1/crm/visits/{visit['id']}", params={"reason": "Booked twice"}, headers=acme.headers())
    assert gone.status_code == 204
    rows = client.get("/api/v1/crm/visits", headers=acme.headers()).json()
    assert all(r["id"] != visit["id"] for r in rows)
    from app.db.session import SessionLocal
    from app.models import AuditLog
    with SessionLocal() as db:
        log = db.query(AuditLog).filter_by(action="crm.visit_deleted", target_id=visit["id"]).one()
        assert log.detail["reason"] == "Booked twice" and log.detail["visit_no"] == visit["visit_no"]



def test_cancelling_a_visit_keeps_the_reason_in_its_notes(client, acme):
    customer = _customer(client, acme)
    service = next(v for v in _masters(client, acme, "visit-types") if v["name"] == "Service Visit")
    visit = client.post(
        "/api/v1/crm/visits",
        json={"customer_id": customer["id"], "visit_type_id": service["id"], "notes": "Bring the ladder",
              "scheduled_at": _iso(datetime.now(timezone.utc) + timedelta(days=1))},
        headers=acme.headers(),
    ).json()
    done = client.post(f"/api/v1/crm/visits/{visit['id']}/cancel", json={"reason": "  Customer is out of town "},
                       headers=acme.headers())
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "cancelled"
    assert done.json()["notes"] == "Bring the ladder\nCancelled: Customer is out of town"
    # Older apps send no body at all; that still cancels.
    other = client.post(
        "/api/v1/crm/visits",
        json={"customer_id": customer["id"], "visit_type_id": service["id"],
              "scheduled_at": _iso(datetime.now(timezone.utc) + timedelta(days=2))},
        headers=acme.headers(),
    ).json()
    bare = client.post(f"/api/v1/crm/visits/{other['id']}/cancel", headers=acme.headers())
    assert bare.status_code == 200 and bare.json()["status"] == "cancelled" and bare.json()["notes"] is None

def test_item_categories_are_a_master_list(client, acme):
    created = client.post(
        "/api/v1/crm/masters/item-categories", json={"name": "Cameras"}, headers=acme.headers()
    )
    assert created.status_code == 201, created.text
    assert [r["name"] for r in _masters(client, acme, "item-categories")] == ["Cameras"]


def test_item_companies_are_a_master_list(client, acme):
    created = client.post(
        "/api/v1/crm/masters/item-companies", json={"name": "Hikvision"}, headers=acme.headers()
    )
    assert created.status_code == 201, created.text
    assert [r["name"] for r in _masters(client, acme, "item-companies")] == ["Hikvision"]


def test_a_mobile_number_cannot_be_added_twice(client, acme):
    first = _new_lead(client, acme, mobile="+919811100001")
    # The same digits, written differently, are the same number.
    check = client.get(
        "/api/v1/crm/leads/check-mobile", params={"mobile": "91 98111-00001"},
        headers=acme.headers(),
    ).json()
    assert check["exists"] is True and check["code"] == first["code"]
    assert client.get(
        "/api/v1/crm/leads/check-mobile", params={"mobile": "+919811100002"},
        headers=acme.headers(),
    ).json() == {"exists": False}

    again = client.post(
        "/api/v1/crm/leads", json={"name": "Copy", "mobile": "+919811100001"},
        headers=acme.headers(),
    )
    assert again.status_code == 422
    assert again.json()["detail"]["reason"] == "duplicate_mobile"

    # The same number written another way is still the same number.
    for form in ("9811100001", "09811100001", "+91 98111-00001", "919811100001"):
        spelled = client.post("/api/v1/crm/leads", json={"name": "Copy", "mobile": form}, headers=acme.headers())
        assert spelled.status_code == 422, form

    other = _new_lead(client, acme, mobile="+919811100003")
    clash = client.patch(
        f"/api/v1/crm/leads/{other['id']}", json={"mobile": "+919811100001"},
        headers=acme.headers(),
    )
    assert clash.status_code == 422
    # Saving a lead without changing its own number is not a clash.
    ok = client.patch(
        f"/api/v1/crm/leads/{other['id']}", json={"mobile": "+919811100003", "name": "Renamed"},
        headers=acme.headers(),
    )
    assert ok.status_code == 200, ok.text


# ------------------------------------------------------------- email a lead --- #


def test_email_a_lead_sends_with_bcc_and_logs_it(client, acme, monkeypatch):
    from app.services import email, mailconfig

    lead = _new_lead(client, acme, mobile="919000000077")
    sent = {}

    def fake_send(to, subject, body, html=None, org_id=None, attachments=None, bcc=None):
        sent.update(to=to, subject=subject, body=body, bcc=bcc)
        return True

    monkeypatch.setattr(mailconfig, "resolve", lambda db=None, org_id=None: type("C", (), {"configured": True})())
    monkeypatch.setattr(email, "send", fake_send)
    response = client.post(
        f"/api/v1/crm/leads/{lead['id']}/email",
        json={"to": "buyer@example.com", "name": "Rohit", "subject": "Hello", "body": "Hi there",
              "bcc": ["boss@example.com", "boss@example.com", "acc@example.com"]},
        headers=acme.headers(),
    )
    assert response.status_code == 200, response.text
    assert sent == {"to": "buyer@example.com", "subject": "Hello", "body": "Hi there",
                    "bcc": ["boss@example.com", "acc@example.com"]}
    detail = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert any("Hello" in a["body"] and "buyer@example.com" in a["body"] for a in detail["activities"])


def test_email_is_refused_when_no_mail_connector_is_set_up(client, acme):
    lead = _new_lead(client, acme, mobile="919000000078")
    response = client.post(
        f"/api/v1/crm/leads/{lead['id']}/email",
        json={"to": "buyer@example.com", "subject": "Hello", "body": "Hi"},
        headers=acme.headers(),
    )
    assert response.status_code == 409
    assert "not set up" in response.json()["detail"]


def test_email_rejects_bad_addresses(client, acme):
    lead = _new_lead(client, acme, mobile="919000000079")
    for body in (
        {"to": "not-an-address", "subject": "s", "body": "b"},
        {"to": "ok@example.com", "subject": "s", "body": "b", "bcc": ["nope"]},
        {"to": "ok@example.com", "subject": "", "body": "b"},
    ):
        response = client.post(f"/api/v1/crm/leads/{lead['id']}/email", json=body, headers=acme.headers())
        assert response.status_code == 422, body


# ------------------------------------------------------------ Settings > Access --- #


def _set_access(client, acme, **body):
    return client.put(
        f"/api/v1/crm/access/{acme.employee.id}", json=body, headers=acme.headers()
    )


def test_access_lists_members_and_is_admin_only(client, acme):
    rows = client.get("/api/v1/crm/access", headers=acme.headers()).json()
    staff = next(r for r in rows if r["user_id"] == str(acme.employee.id))
    assert staff["lead_scope"] is None and staff["customer_scope"] is None
    assert next(r for r in rows if r["user_id"] == str(acme.owner.id))["is_admin"] is True
    assert client.get("/api/v1/crm/access", headers=acme.headers(acme.employee_token)).status_code == 403
    assert client.put(
        f"/api/v1/crm/access/{acme.employee.id}", json={"lead_scope": "all"},
        headers=acme.headers(acme.employee_token),
    ).status_code == 403


def test_all_leads_lets_an_employee_see_every_lead(client, acme):
    _new_lead(client, acme, name="Boss lead", mobile="919000000061", owner_id=str(acme.owner.id))
    staff = acme.headers(acme.employee_token)
    assert "Boss lead" not in {r["name"] for r in client.get("/api/v1/crm/leads", headers=staff).json()["rows"]}

    assert _set_access(client, acme, lead_scope="all").status_code == 200
    assert "Boss lead" in {r["name"] for r in client.get("/api/v1/crm/leads", headers=staff).json()["rows"]}

    # Back to the default by clearing it.
    assert _set_access(client, acme, lead_scope=None).json()["lead_scope"] is None
    assert "Boss lead" not in {r["name"] for r in client.get("/api/v1/crm/leads", headers=staff).json()["rows"]}


def test_seeing_all_leads_is_not_the_right_to_assign_them(client, acme):
    lead = _new_lead(client, acme, mobile="919000000062", owner_id=str(acme.employee.id))
    staff = acme.headers(acme.employee_token)
    body = {"lead_ids": [lead["id"]], "owner_id": str(acme.owner.id)}

    _set_access(client, acme, lead_scope="all")
    assert client.post("/api/v1/crm/leads/assign", json=body, headers=staff).status_code == 403
    assert client.patch(
        f"/api/v1/crm/leads/{lead['id']}", json={"owner_id": str(acme.owner.id)}, headers=staff
    ).status_code == 403

    _set_access(client, acme, lead_scope="all_assign")
    assert client.post("/api/v1/crm/leads/assign", json=body, headers=staff).json() == {"moved": 1}


def test_own_only_narrows_a_person_and_customers_have_their_own_setting(client, acme):
    _set_access(client, acme, lead_scope="own", customer_scope="all")
    row = next(r for r in client.get("/api/v1/crm/access", headers=acme.headers()).json()
               if r["user_id"] == str(acme.employee.id))
    assert (row["lead_scope"], row["customer_scope"]) == ("own", "all")
    assert _set_access(client, acme, lead_scope="everything").status_code == 422


def test_assignees_list_whole_workspace_and_owner_change_is_logged(client, acme):
    people = client.get("/api/v1/crm/assignees", headers=acme.headers(acme.employee_token))
    assert people.status_code == 200, people.text
    ids = {p["id"] for p in people.json()}
    assert str(acme.owner.id) in ids and str(acme.employee.id) in ids
    lead = _new_lead(client, acme, mobile="919000000091")
    patched = client.patch(
        f"/api/v1/crm/leads/{lead['id']}", json={"owner_id": str(acme.employee.id)}, headers=acme.headers(),
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["owner_id"] == str(acme.employee.id)
    detail = client.get(f"/api/v1/crm/leads/{lead['id']}", headers=acme.headers()).json()
    assert any(a["kind"] == "assignment" for a in detail["activities"])


def test_the_duplicate_lead_switch_decides_whether_a_known_number_is_refused(client, acme):
    first = _new_lead(client, acme, mobile="+919811100077")
    assert client.post("/api/v1/crm/leads", json={"name": "Again", "mobile": "9811100077"}, headers=acme.headers()).status_code == 422
    off = client.put("/api/v1/crm/settings", json={"block_duplicate_leads": False}, headers=acme.headers())
    assert off.status_code == 200 and off.json()["block_duplicate_leads"] is False
    allowed = client.post("/api/v1/crm/leads", json={"name": "Again", "mobile": "9811100077"}, headers=acme.headers())
    assert allowed.status_code == 201, allowed.text
    assert client.get("/api/v1/crm/leads/check-mobile", params={"mobile": "9811100077"}, headers=acme.headers()).json() == {"exists": False}
    client.put("/api/v1/crm/settings", json={"block_duplicate_leads": True}, headers=acme.headers())
    assert client.get("/api/v1/crm/leads/check-mobile", params={"mobile": "9811100077"}, headers=acme.headers()).json()["exists"] is True
    assert first["mobile"].endswith("9811100077")


def test_the_duplicate_customer_switches_decide_what_two_customers_may_share(client, acme):
    first = _customer(client, acme, name="Sharma Traders", company="Sharma Co", mobile="+919811100055")
    same = {"name": "sharma  TRADERS", "company": "SHARMA co", "mobile": "9811100055"}
    # Everything is allowed until a switch is turned off.
    assert client.post("/api/v1/crm/customers", json={**first, **same, "code": None}, headers=acme.headers()).status_code == 201
    for flag, field in (("allow_duplicate_customer_name", "name"), ("allow_duplicate_customer_company", "company"),
                        ("allow_duplicate_customer_mobile", "mobile")):
        assert client.put("/api/v1/crm/settings", json={flag: False}, headers=acme.headers()).status_code == 200
        body = {"name": "Someone Else", "company": "Other Co", "mobile": "9000000001", field: same[field]}
        r = client.post("/api/v1/crm/customers", json=body, headers=acme.headers())
        assert r.status_code == 409 and r.json()["detail"]["reason"] == "duplicate_customer", field
        client.put("/api/v1/crm/settings", json={flag: True}, headers=acme.headers())
        assert client.post("/api/v1/crm/customers", json={**body, "mobile": body["mobile"] if field != "mobile" else "9000000002"}, headers=acme.headers()).status_code == 201


def test_a_lead_added_with_no_owner_takes_the_one_the_assignment_rule_names(client, acme):
    me = client.get("/api/v1/auth/me", headers=acme.headers()).json()["id"]
    assert client.get("/api/v1/crm/lead-defaults", headers=acme.headers()).json()["owner_id"] is None
    assert _new_lead(client, acme, mobile="+919811100091")["owner_id"] is None
    client.put("/api/v1/crm/settings", json={"assignment_rule": "fixed", "default_owner_id": me}, headers=acme.headers())
    assert client.get("/api/v1/crm/lead-defaults", headers=acme.headers()).json()["owner_id"] == me
    assert _new_lead(client, acme, mobile="+919811100092")["owner_id"] == me


def test_a_lead_name_is_not_used_twice_unless_the_setting_allows_it(client, acme):
    _new_lead(client, acme, name="Sharma Traders", mobile="+919811100101")
    r = client.post("/api/v1/crm/leads", json={"name": " sharma  TRADERS", "mobile": "9811100102"}, headers=acme.headers())
    assert r.status_code == 422 and r.json()["detail"]["reason"] == "duplicate_name"
    other = _new_lead(client, acme, name="Different", mobile="+919811100103")
    clash = client.patch(f"/api/v1/crm/leads/{other['id']}", json={"name": "SHARMA traders"}, headers=acme.headers())
    assert clash.status_code == 422
    client.put("/api/v1/crm/settings", json={"allow_duplicate_lead_name": True}, headers=acme.headers())
    ok = client.post("/api/v1/crm/leads", json={"name": "Sharma Traders", "mobile": "9811100104"}, headers=acme.headers())
    assert ok.status_code == 201, ok.text


def test_import_reads_whatsapp_industry_value_and_owner_columns(client, acme):
    me = client.get("/api/v1/auth/me", headers=acme.headers()).json()
    rows = [
        {"name": "Imported One", "mobile": "9811100201", "whatsapp": "9811100299", "industry": "Manufacturing", "value": "₹1,50,000", "owner": me["email"]},
        {"name": "Imported Two", "mobile": "9811100202", "owner": "Nobody Here"},
        {"name": "Imported Three", "mobile": "9811100203", "value": "lots"},
    ]
    r = client.post("/api/v1/crm/leads/import", json={"rows": rows, "skip_duplicates": True}, headers=acme.headers())
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["created"] == 1 and len(out["errors"]) == 2
    assert "nobody called" in out["errors"][0] and "not a number" in out["errors"][1]
    rows_back = client.get("/api/v1/crm/leads", params={"page_size": 100}, headers=acme.headers()).json()["rows"]
    lead = next(x for x in rows_back if x["name"] == "Imported One")
    assert lead["owner_id"] == me["id"] and lead["whatsapp"].endswith("9811100299") and lead["value"] in ("150000.00", "150000")


def test_lead_import_books_a_follow_up_from_the_date_and_type_columns(client, acme):
    rows = [
        {"name": "Imp One", "mobile": "9876500001", "follow_up_date": "2030-12-05", "follow_up_type": "Call"},
        {"name": "Imp Two", "mobile": "9876500002", "follow_up_date": "06-12-2030 15:30", "follow_up_type": "Visit"},
        {"name": "Imp Three", "mobile": "9876500003", "follow_up_date": "not a date"},
        {"name": "Imp Four", "mobile": "9876500004"},
    ]
    r = client.post("/api/v1/crm/leads/import", json={"rows": rows}, headers=acme.headers())
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["created"] == 3 and len(out["errors"]) == 1 and "not a date" in out["errors"][0]
    fu = client.get("/api/v1/crm/follow-ups", params={"status": "pending"}, headers=acme.headers())
    assert fu.status_code == 200
    purposes = sorted((x["purpose"] or "") for x in fu.json() if x.get("subject_name", "").startswith("Imp"))
    assert purposes == ["Call", "Visit"]


def test_customer_access_decides_whose_customers_a_person_sees(client, acme):
    made = client.post("/api/v1/crm/customers", json={"name": "Boss Customer", "mobile": "9811100123", "manager_id": str(acme.owner.id)}, headers=acme.headers())
    assert made.status_code == 201, made.text
    staff = acme.headers(acme.employee_token)

    def names():
        return {r["name"] for r in client.get("/api/v1/crm/customers", headers=staff).json()}

    assert "Boss Customer" not in names()
    assert _set_access(client, acme, customer_scope="all").status_code == 200
    assert "Boss Customer" in names()
    assert client.get(f"/api/v1/crm/customers/{made.json()['id']}", headers=staff).status_code == 200
    assert _set_access(client, acme, customer_scope="own").status_code == 200
    assert "Boss Customer" not in names()
    assert client.get(f"/api/v1/crm/customers/{made.json()['id']}", headers=staff).status_code == 404


def test_a_customers_follow_up_follows_customer_access_not_lead_access(client, acme):
    made = client.post("/api/v1/crm/customers", json={"name": "FU Customer", "mobile": "9811100456", "manager_id": str(acme.owner.id)}, headers=acme.headers())
    assert made.status_code == 201, made.text
    booked = client.post("/api/v1/crm/follow-ups", json={"customer_id": made.json()["id"], "due_at": _iso(datetime.now(timezone.utc) + timedelta(days=1)),
                                                        "purpose": "Renewal call", "owner_id": str(acme.owner.id)}, headers=acme.headers())
    assert booked.status_code in (200, 201), booked.text
    staff = acme.headers(acme.employee_token)

    def purposes():
        return {r["purpose"] for r in client.get("/api/v1/crm/follow-ups", headers=staff).json()}

    assert "Renewal call" not in purposes()
    _set_access(client, acme, lead_scope="all")
    assert "Renewal call" not in purposes()          # Lead Access alone does not open customers' follow-ups
    _set_access(client, acme, customer_scope="all")
    assert "Renewal call" in purposes()


def test_due_reminder_emails_the_list_and_records_the_run(client, acme, monkeypatch):
    from app.services import crm as crm_service, email, mailconfig

    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(email, "send", lambda to, subject, body, **kw: sent.append((to, subject)) or True)
    monkeypatch.setattr(mailconfig, "resolve", lambda *a, **k: type("C", (), {"configured": True})())

    assert client.put("/api/v1/crm/settings", json={"reminders_enabled": True}, headers=acme.headers()).status_code == 200
    made = client.post(
        "/api/v1/crm/reminders",
        json={
            "name": "Renewal nudge", "message": "Your plan renews soon.", "audience": "list",
            "start_on": date.today().isoformat(), "send_time": "00:00", "is_active": True,
            "recipients": [{"name": "A", "email": "a@example.com"}, {"email": "b@example.com"}],
        },
        headers=acme.headers(),
    )
    assert made.status_code == 201

    assert crm_service.run_due_reminders()["reminders_fired"] >= 1
    assert sorted(to for to, _ in sent) == ["a@example.com", "b@example.com"]
    runs = client.get("/api/v1/crm/reminders/history", headers=acme.headers()).json()
    assert runs[0]["recipients"] == 2 and runs[0]["sent"] == 2 and runs[0]["failed"] == 0
