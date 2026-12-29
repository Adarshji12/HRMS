"""CRM reports: builders called directly against a real database."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest

from app.db.session import SessionLocal
from app.models.crm import (
    CrmCustomer,
    CrmFollowUp,
    CrmInteraction,
    CrmLead,
    CrmLeadStatus,
    CrmQuotation,
    CrmVisit,
)
from app.services import reports_crm as rc
from app.services.report_builder import Filters


@pytest.fixture
def acme(tenants):
    return tenants[0]


@pytest.fixture
def globex(tenants):
    return tenants[1]


NOW = datetime.now(timezone.utc)
TODAY = NOW.date()


def _filters(t, scope=None) -> Filters:
    return Filters(org_id=t.id, start=TODAY - timedelta(days=7), end=TODAY + timedelta(days=7),
                   tz_name="UTC", scope=scope)


def _seed(t):
    with SessionLocal() as db:
        open_s = CrmLeadStatus(org_id=t.id, name="New", behaviour="default", sort_order=0)
        won_s = CrmLeadStatus(org_id=t.id, name="Won", behaviour="won", sort_order=9)
        db.add_all([open_s, won_s])
        db.flush()
        cust = CrmCustomer(org_id=t.id, code="C-1", name="Ravi", mobile="9000000001",
                           manager_id=t.employee.id, status="active")
        db.add(cust)
        db.flush()
        l1 = CrmLead(org_id=t.id, code="L-1", name="Asha", mobile="9000000002",
                     status_id=open_s.id, owner_id=t.owner.id, value=Decimal("1500.50"))
        l2 = CrmLead(org_id=t.id, code="L-2", name="Bala", mobile="9000000003",
                     status_id=won_s.id, owner_id=t.employee.id, value=Decimal("200"))
        db.add_all([l1, l2])
        db.flush()
        db.add_all([
            CrmFollowUp(org_id=t.id, lead_id=l1.id, owner_id=t.owner.id,
                        due_at=NOW - timedelta(days=1), status="pending"),
            CrmFollowUp(org_id=t.id, lead_id=l2.id, owner_id=t.employee.id,
                        due_at=NOW + timedelta(days=1), status="pending"),
            CrmFollowUp(org_id=t.id, customer_id=cust.id, owner_id=t.employee.id,
                        due_at=NOW - timedelta(days=2), status="done",
                        completed_at=NOW - timedelta(days=2)),
            CrmVisit(org_id=t.id, visit_no="V-1", customer_id=cust.id,
                     assigned_to=t.employee.id, scheduled_at=NOW, status="completed",
                     started_at=NOW, completed_at=NOW + timedelta(minutes=45),
                     outcome="Demo given"),
            CrmQuotation(org_id=t.id, number="Q-1", customer_id=cust.id, customer_name="Ravi",
                         quote_date=TODAY, status="sent", taxable_value=Decimal("1000"),
                         cgst=Decimal("90"), sgst=Decimal("90"), grand_total=Decimal("1180"),
                         created_by=t.employee.id),
            CrmQuotation(org_id=t.id, number="Q-OLD", customer_name="Old",
                         quote_date=TODAY - timedelta(days=60), grand_total=Decimal("5")),
            CrmInteraction(org_id=t.id, ticket_no="T-1", customer_id=cust.id,
                           direction="inbound", disposition_name="Query",
                           staff_id=t.owner.id, status="open"),
        ])
        db.commit()


def test_catalogue_matches_builders():
    assert [c["key"] for c in rc.CATALOGUE] == list(rc.BUILDERS)
    assert all(k.startswith("crm_") for k in rc.BUILDERS)


def test_every_builder_runs_on_an_empty_org(acme):
    with SessionLocal() as db:
        for key, fn in rc.BUILDERS.items():
            rep = fn(db, _filters(acme))
            assert rep.key == key
            assert rep.rows == []
            assert rep.columns


def test_leads_register_and_summary(acme, globex):
    _seed(acme)
    _seed(globex)
    with SessionLocal() as db:
        rep = rc.crm_leads_report(db, _filters(acme))
        assert {r["code"] for r in rep.rows} == {"L-1", "L-2"}
        asha = next(r for r in rep.rows if r["code"] == "L-1")
        assert asha["status"] == "New"
        assert asha["owner"] == acme.owner.full_name
        assert rep.totals["value"] == 170050

        mine = rc.crm_leads_report(db, _filters(acme, scope=[acme.employee.id]))
        assert [r["code"] for r in mine.rows] == ["L-2"]

        summ = rc.crm_lead_summary_report(db, _filters(acme))
        assert summ.totals["total"] == 2 and summ.totals["won"] == 1
        staff = next(r for r in summ.rows if r["owner"] == acme.employee.full_name)
        assert staff["won"] == 1 and staff["conversion"] == 100.0


def test_follow_ups_flag_missed(acme):
    _seed(acme)
    with SessionLocal() as db:
        rep = rc.crm_follow_ups_report(db, _filters(acme))
        assert sorted(r["status"] for r in rep.rows) == ["Done", "Due", "Missed"]
        missed = next(r for r in rep.rows if r["status"] == "Missed")
        assert missed["for"] == "Lead" and missed["name"] == "Asha"
        scoped = rc.crm_follow_ups_report(db, _filters(acme, scope=[acme.owner.id]))
        assert len(scoped.rows) == 1


def test_visits_quotations_customers_support(acme):
    _seed(acme)
    with SessionLocal() as db:
        v = rc.crm_visits_report(db, _filters(acme))
        assert v.rows[0]["visit_no"] == "V-1"
        assert v.rows[0]["on_site"] == 45 * 60
        assert v.rows[0]["status"] == "Completed"

        q = rc.crm_quotations_report(db, _filters(acme))
        assert [r["number"] for r in q.rows] == ["Q-1"]
        assert q.rows[0]["tax"] == 18000 and q.totals["grand_total"] == 118000

        c = rc.crm_customers_report(db, _filters(acme))
        assert c.rows[0]["manager"] == acme.employee.full_name
        assert rc.crm_customers_report(db, _filters(acme, scope=[acme.owner.id])).rows == []

        s = rc.crm_support_calls_report(db, _filters(acme))
        assert s.rows[0]["ticket_no"] == "T-1" and s.rows[0]["direction"] == "Inbound"
        assert s.rows[0]["staff"] == acme.owner.full_name
