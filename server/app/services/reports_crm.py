"""CRM reports: leads, follow-ups, visits, quotations, customers, support calls.

Every builder follows the report_builder shape (columns + rows + totals). Person
scoping (``f.scope``) runs on whoever the record belongs to: the lead owner, the
follow-up owner, the visit's assigned employee, the quotation's creator, the
customer's account manager and the support call's staff member.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.models.crm import (
    CrmCity,
    CrmCustomer,
    CrmFollowUp,
    CrmInteraction,
    CrmLead,
    CrmLeadSource,
    CrmLeadStatus,
    CrmQuotation,
    CrmState,
    CrmVisit,
    FollowUpStatus,
)
from app.services import reports as agg
from app.services.report_builder import Column, Filters, Report


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _paise(x) -> int:
    return int(round(Decimal(x or 0) * 100))


def _label(code: str | None) -> str:
    return (code or "").replace("_", " ").title()


def _names(db: Session, org_id: uuid.UUID) -> dict[uuid.UUID, str]:
    return {
        uid: name
        for uid, name in db.execute(
            select(User.id, User.full_name).where(User.org_id == org_id))
    }


def _lookup(db: Session, model, org_id: uuid.UUID) -> dict[uuid.UUID, str]:
    return {
        rid: name
        for rid, name in db.execute(select(model.id, model.name).where(model.org_id == org_id))
    }


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _local(dt: datetime | None, f: Filters) -> datetime | None:
    dt = _aware(dt)
    return dt.astimezone(agg.tz_for(f.tz_name)) if dt else None


def _d(dt: datetime | None, f: Filters) -> str:
    loc = _local(dt, f)
    return loc.date().isoformat() if loc else ""


def _t(dt: datetime | None, f: Filters) -> str:
    loc = _local(dt, f)
    return loc.strftime("%H:%M") if loc else ""


def _scoped(stmt, column, f: Filters):
    if f.scope is not None:
        return stmt.where(column.in_(f.scope))
    return stmt


# --------------------------------------------------------------------------- #
# Leads
# --------------------------------------------------------------------------- #


def crm_leads_report(db: Session, f: Filters) -> Report:
    start, end = f.window
    names = _names(db, f.org_id)
    statuses = _lookup(db, CrmLeadStatus, f.org_id)
    sources = _lookup(db, CrmLeadSource, f.org_id)
    states = _lookup(db, CrmState, f.org_id)
    cities = _lookup(db, CrmCity, f.org_id)

    stmt = (
        select(CrmLead)
        .where(CrmLead.org_id == f.org_id, CrmLead.created_at >= start,
               CrmLead.created_at < end)
        .order_by(CrmLead.created_at.desc())
    )
    stmt = _scoped(stmt, CrmLead.owner_id, f)

    rows, total_value = [], 0
    for lead in db.scalars(stmt).all():
        value = _paise(lead.value)
        total_value += value
        rows.append({
            "code": lead.code,
            "created": _d(lead.created_at, f),
            "name": lead.name,
            "company": lead.company or "",
            "mobile": lead.mobile,
            "status": statuses.get(lead.status_id, "") if lead.status_id else "",
            "source": sources.get(lead.source_id, "") if lead.source_id else "",
            "owner": names.get(lead.owner_id, "") if lead.owner_id else "Unassigned",
            "city": cities.get(lead.city_id, "") if lead.city_id else "",
            "state": states.get(lead.state_id, "") if lead.state_id else "",
            "value": value,
            "next_follow_up": _d(lead.next_follow_up_at, f),
            "converted": _d(lead.converted_at, f),
        })
    return Report(
        key="crm_leads", title="Leads register",
        description="Leads created in the period, with stage, source and owner.",
        columns=[
            Column("code", "Lead #"), Column("created", "Created", "date"),
            Column("name", "Name"), Column("company", "Company"), Column("mobile", "Mobile"),
            Column("status", "Status"), Column("source", "Source"), Column("owner", "Owner"),
            Column("city", "City"), Column("state", "State"),
            Column("value", "Value", "money"),
            Column("next_follow_up", "Next follow-up", "date"),
            Column("converted", "Converted on", "date"),
        ],
        rows=rows, totals={"value": total_value},
    )


def crm_lead_summary_report(db: Session, f: Filters) -> Report:
    """One row per owner, with a count per pipeline outcome."""
    start, end = f.window
    names = _names(db, f.org_id)
    behaviours = {
        s.id: s.behaviour
        for s in db.scalars(select(CrmLeadStatus).where(CrmLeadStatus.org_id == f.org_id))
    }
    stmt = select(CrmLead).where(
        CrmLead.org_id == f.org_id, CrmLead.created_at >= start, CrmLead.created_at < end)
    stmt = _scoped(stmt, CrmLead.owner_id, f)

    agg_rows: dict = defaultdict(lambda: {"total": 0, "open": 0, "won": 0, "lost": 0, "value": 0})
    for lead in db.scalars(stmt).all():
        r = agg_rows[lead.owner_id]
        r["total"] += 1
        b = behaviours.get(lead.status_id, "in_progress")
        if b == "won":
            r["won"] += 1
        elif b == "lost":
            r["lost"] += 1
        else:
            r["open"] += 1
        r["value"] += _paise(lead.value)

    rows = []
    for owner_id, r in agg_rows.items():
        closed = r["won"] + r["lost"]
        rows.append({
            "owner": names.get(owner_id, "") if owner_id else "Unassigned",
            "total": r["total"], "open": r["open"], "won": r["won"], "lost": r["lost"],
            "conversion": round(100 * r["won"] / r["total"], 1) if r["total"] else 0.0,
            "win_rate": round(100 * r["won"] / closed, 1) if closed else 0.0,
            "value": r["value"],
        })
    rows.sort(key=lambda r: r["total"], reverse=True)
    totals = {k: sum(r[k] for r in rows) for k in ("total", "open", "won", "lost", "value")}
    return Report(
        key="crm_lead_summary", title="Lead summary by owner",
        description="Leads created in the period, counted per owner by pipeline outcome. "
                    "Conversion = won / all leads; win rate = won / (won + lost).",
        columns=[
            Column("owner", "Owner"), Column("total", "Leads", "number"),
            Column("open", "Open", "number"), Column("won", "Won", "number"),
            Column("lost", "Lost", "number"), Column("conversion", "Conversion", "percent"),
            Column("win_rate", "Win rate", "percent"), Column("value", "Value", "money"),
        ],
        rows=rows, totals=totals,
    )


# --------------------------------------------------------------------------- #
# Follow-ups and visits
# --------------------------------------------------------------------------- #


def crm_follow_ups_report(db: Session, f: Filters) -> Report:
    start, end = f.window
    now = datetime.now(timezone.utc)
    names = _names(db, f.org_id)
    leads = {
        lid: (code, name) for lid, code, name in db.execute(
            select(CrmLead.id, CrmLead.code, CrmLead.name).where(CrmLead.org_id == f.org_id))
    }
    customers = {
        cid: (code, name) for cid, code, name in db.execute(
            select(CrmCustomer.id, CrmCustomer.code, CrmCustomer.name)
            .where(CrmCustomer.org_id == f.org_id))
    }
    stmt = (
        select(CrmFollowUp)
        .where(CrmFollowUp.org_id == f.org_id, CrmFollowUp.due_at >= start,
               CrmFollowUp.due_at < end)
        .order_by(CrmFollowUp.due_at)
    )
    stmt = _scoped(stmt, CrmFollowUp.owner_id, f)

    rows = []
    for fu in db.scalars(stmt).all():
        due = _aware(fu.due_at)
        if fu.status == FollowUpStatus.PENDING.value:
            state = "Missed" if due < now else "Due"
        elif fu.status == FollowUpStatus.DONE.value:
            state = "Done"
        else:
            state = _label(fu.status)
        if fu.lead_id:
            kind, (ref, who) = "Lead", leads.get(fu.lead_id, ("", ""))
        else:
            kind, (ref, who) = "Customer", customers.get(fu.customer_id, ("", ""))
        rows.append({
            "due_date": _d(fu.due_at, f), "due_time": _t(fu.due_at, f),
            "for": kind, "ref": ref, "name": who,
            "purpose": fu.purpose or "",
            "owner": names.get(fu.owner_id, "") if fu.owner_id else "",
            "status": state,
            "completed": _d(fu.completed_at, f),
            "outcome": fu.outcome or "",
        })
    return Report(
        key="crm_follow_ups", title="Follow-ups",
        description="Follow-ups due in the period. Pending ones past their due time "
                    "show as Missed.",
        columns=[
            Column("due_date", "Due date", "date"), Column("due_time", "Due time", "time"),
            Column("for", "For"), Column("ref", "Ref #"), Column("name", "Name"),
            Column("purpose", "Purpose"), Column("owner", "Owner"),
            Column("status", "Status"), Column("completed", "Completed", "date"),
            Column("outcome", "Outcome"),
        ],
        rows=rows,
    )


def crm_visits_report(db: Session, f: Filters) -> Report:
    start, end = f.window
    names = _names(db, f.org_id)
    leads = {
        lid: name for lid, name in db.execute(
            select(CrmLead.id, CrmLead.name).where(CrmLead.org_id == f.org_id))
    }
    customers = {
        cid: name for cid, name in db.execute(
            select(CrmCustomer.id, CrmCustomer.name).where(CrmCustomer.org_id == f.org_id))
    }
    stmt = (
        select(CrmVisit)
        .where(CrmVisit.org_id == f.org_id, CrmVisit.scheduled_at >= start,
               CrmVisit.scheduled_at < end)
        .order_by(CrmVisit.scheduled_at)
    )
    stmt = _scoped(stmt, CrmVisit.assigned_to, f)

    rows, total_s = [], 0
    for v in db.scalars(stmt).all():
        mins = v.duration_minutes
        on_site = mins * 60 if mins is not None else 0
        total_s += on_site
        rows.append({
            "visit_no": v.visit_no,
            "date": _d(v.scheduled_at, f), "time": _t(v.scheduled_at, f),
            "for": "Lead" if v.lead_id else "Customer",
            "name": leads.get(v.lead_id, "") if v.lead_id else customers.get(v.customer_id, ""),
            "type": v.visit_type_name or "",
            "salesperson": names.get(v.assigned_to, "") if v.assigned_to else "",
            "priority": _label(v.priority),
            "status": _label(v.status),
            "otp": "Yes" if v.otp_verified_at else "",
            "on_site": on_site,
            "outcome": v.outcome or "",
        })
    return Report(
        key="crm_visits", title="Visits",
        description="Field visits scheduled in the period, with who went and what came of it.",
        columns=[
            Column("visit_no", "Visit #"), Column("date", "Date", "date"),
            Column("time", "Time", "time"), Column("for", "For"), Column("name", "Name"),
            Column("type", "Type"), Column("salesperson", "Salesperson"),
            Column("priority", "Priority"), Column("status", "Status"),
            Column("otp", "OTP verified"), Column("on_site", "Time on site", "duration"),
            Column("outcome", "Outcome"),
        ],
        rows=rows, totals={"on_site": total_s},
    )


# --------------------------------------------------------------------------- #
# Sales and customers
# --------------------------------------------------------------------------- #


def crm_quotations_report(db: Session, f: Filters) -> Report:
    names = _names(db, f.org_id)
    stmt = (
        select(CrmQuotation)
        .where(CrmQuotation.org_id == f.org_id, CrmQuotation.quote_date >= f.start,
               CrmQuotation.quote_date <= f.end)
        .order_by(CrmQuotation.quote_date.desc(), CrmQuotation.number.desc())
    )
    stmt = _scoped(stmt, CrmQuotation.created_by, f)

    rows = []
    keys = ("taxable", "tax", "grand_total")
    totals = dict.fromkeys(keys, 0)
    for q in db.scalars(stmt).all():
        row = {
            "number": q.number, "date": q.quote_date.isoformat(),
            "valid_until": q.valid_until.isoformat() if q.valid_until else "",
            "customer": q.customer_name or "", "company": q.company or "",
            "city": q.city or "",
            "taxable": _paise(q.taxable_value),
            "tax": _paise(q.cgst) + _paise(q.sgst) + _paise(q.igst),
            "grand_total": _paise(q.grand_total),
            "status": _label(q.status),
            "created_by": names.get(q.created_by, "") if q.created_by else "",
        }
        for k in keys:
            totals[k] += row[k]
        rows.append(row)
    return Report(
        key="crm_quotations", title="Quotations",
        description="Quotations dated in the period, with value and status.",
        columns=[
            Column("number", "Quotation #"), Column("date", "Date", "date"),
            Column("valid_until", "Valid until", "date"), Column("customer", "Customer"),
            Column("company", "Company"), Column("city", "City"),
            Column("taxable", "Taxable", "money"), Column("tax", "GST", "money"),
            Column("grand_total", "Total", "money"), Column("status", "Status"),
            Column("created_by", "Created by"),
        ],
        rows=rows, totals=totals,
    )


def crm_customers_report(db: Session, f: Filters) -> Report:
    """Current customer book — a snapshot, so the date range is ignored."""
    names = _names(db, f.org_id)
    states = _lookup(db, CrmState, f.org_id)
    cities = _lookup(db, CrmCity, f.org_id)
    sources = _lookup(db, CrmLeadSource, f.org_id)
    stmt = (
        select(CrmCustomer).where(CrmCustomer.org_id == f.org_id).order_by(CrmCustomer.name)
    )
    stmt = _scoped(stmt, CrmCustomer.manager_id, f)

    rows = []
    for c in db.scalars(stmt).all():
        rows.append({
            "code": c.code, "name": c.name, "company": c.company or "",
            "mobile": c.mobile, "email": c.email or "",
            "type": c.customer_type or "", "gstin": c.gstin or "",
            "source": sources.get(c.source_id, "") if c.source_id else "",
            "city": cities.get(c.city_id, "") if c.city_id else "",
            "state": states.get(c.state_id, "") if c.state_id else "",
            "manager": names.get(c.manager_id, "") if c.manager_id else "",
            "status": _label(c.status),
            "since": _d(c.created_at, f),
        })
    return Report(
        key="crm_customers", title="Customers",
        description="All customers as of today, with account manager and status. "
                    "Not filtered by date.",
        columns=[
            Column("code", "Code"), Column("name", "Name"), Column("company", "Company"),
            Column("mobile", "Mobile"), Column("email", "Email"), Column("type", "Type"),
            Column("gstin", "GSTIN"), Column("source", "Source"), Column("city", "City"),
            Column("state", "State"), Column("manager", "Account manager"),
            Column("status", "Status"), Column("since", "Customer since", "date"),
        ],
        rows=rows,
    )


def crm_support_calls_report(db: Session, f: Filters) -> Report:
    start, end = f.window
    names = _names(db, f.org_id)
    customers = {
        cid: (code, name) for cid, code, name in db.execute(
            select(CrmCustomer.id, CrmCustomer.code, CrmCustomer.name)
            .where(CrmCustomer.org_id == f.org_id))
    }
    stmt = (
        select(CrmInteraction)
        .where(CrmInteraction.org_id == f.org_id, CrmInteraction.created_at >= start,
               CrmInteraction.created_at < end)
        .order_by(CrmInteraction.created_at.desc())
    )
    stmt = _scoped(stmt, CrmInteraction.staff_id, f)

    rows = []
    for i in db.scalars(stmt).all():
        code, name = customers.get(i.customer_id, ("", ""))
        rows.append({
            "ticket_no": i.ticket_no,
            "date": _d(i.created_at, f), "time": _t(i.created_at, f),
            "customer_code": code, "customer": name,
            "direction": _label(i.direction),
            "disposition": i.disposition_name or "",
            "staff": names.get(i.staff_id, "") if i.staff_id else "",
            "status": _label(i.status),
            "closed": _d(i.closed_at, f),
            "remarks": i.remarks or "",
        })
    return Report(
        key="crm_support_calls", title="Support calls",
        description="Customer calls logged at the support desk in the period.",
        columns=[
            Column("ticket_no", "Ticket #"), Column("date", "Date", "date"),
            Column("time", "Time", "time"), Column("customer_code", "Customer code"),
            Column("customer", "Customer"), Column("direction", "Direction"),
            Column("disposition", "Disposition"), Column("staff", "Handled by"),
            Column("status", "Status"), Column("closed", "Closed", "date"),
            Column("remarks", "Remarks"),
        ],
        rows=rows,
    )


CATALOGUE = [
    {"key": "crm_leads", "title": "Leads register", "group": "Leads"},
    {"key": "crm_lead_summary", "title": "Lead summary by owner", "group": "Leads"},
    {"key": "crm_follow_ups", "title": "Follow-ups", "group": "Activity"},
    {"key": "crm_visits", "title": "Visits", "group": "Activity"},
    {"key": "crm_quotations", "title": "Quotations", "group": "Sales"},
    {"key": "crm_customers", "title": "Customers", "group": "Customers"},
    {"key": "crm_support_calls", "title": "Support calls", "group": "Customers"},
]

BUILDERS = {
    "crm_leads": crm_leads_report,
    "crm_lead_summary": crm_lead_summary_report,
    "crm_follow_ups": crm_follow_ups_report,
    "crm_visits": crm_visits_report,
    "crm_quotations": crm_quotations_report,
    "crm_customers": crm_customers_report,
    "crm_support_calls": crm_support_calls_report,
}
