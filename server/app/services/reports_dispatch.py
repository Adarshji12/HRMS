"""Reports for the Dispatch head: stock, dispatches, returns and the TRC.

The Dispatch registers (Stock, Dispatch Detail, Return Detail, Handover to TRC,
Receive from TRC) are org-wide — nobody owns an entry — so ``f.scope`` is not
applied here. Quantities and ageing are worked out the same way the registers
work them out: available stock reuses ``spare_dispatches._moves`` and
``BACK_IN_STOCK`` rather than a second copy of that rule.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.erp import ErpSpareDispatch, ErpSpareReturn, ErpTrcHandover, ErpTrcReceipt
from app.services.erp.spare_dispatches import _is_returned, _moves, _returned_keys
from app.services.report_builder import Column, Filters, Report

ZERO = Decimal("0")

_LABELS = {
    "repaired": "Repaired",
    "replaced": "Replaced",
    "not_repairable": "Not Repairable",
    "part_pending": "Part Pending",
    "component_level_ok": "Component Level OK",
    "in_transit": "In Transit",
    "delivered": "Delivered",
    "returned": "Returned",
    "ready": "Ready",
    "collected": "Collected",
    "courier": "Courier",
    "by_hand": "By Hand",
    "fresh": "Fresh",
    "ok": "OK",
    "damaged": "Damaged",
}


def _label(code: str | None, blank: str = "") -> str:
    if not code:
        return blank
    return _LABELS.get(code, code.replace("_", " ").title())


def _num(value) -> float:
    return float(value or 0)


def _iso(day: date | None) -> str | None:
    return day.isoformat() if day else None


def _today(f: Filters) -> date:
    try:
        return datetime.now(ZoneInfo(f.tz_name)).date()
    except Exception:  # unknown zone name: fall back to the server's day
        return date.today()


def _days(start: date | None, end: date) -> int | None:
    return None if start is None else max((end - start).days, 0)


def _in_range(day: date | None, f: Filters) -> bool:
    return day is not None and f.start <= day <= f.end


def _created_day(row) -> date | None:
    return row.created_at.date() if row.created_at else None


# --------------------------------------------------------------------------- #
# Stock
# --------------------------------------------------------------------------- #


def dispatch_stock_summary_report(db: Session, f: Filters) -> Report:
    sent, back = _moves(db, f.org_id)
    rows = []
    for s in db.scalars(
        select(ErpSpareDispatch)
        .where(ErpSpareDispatch.org_id == f.org_id, ErpSpareDispatch.kind == "stock")
        .order_by(ErpSpareDispatch.spare_name, ErpSpareDispatch.serial_number)
    ).all():
        received = s.qty or ZERO
        d, b = sent.get(s.id, ZERO), back.get(s.id, ZERO)
        rows.append({
            "spare_code": s.spare_code or "",
            "spare_name": s.spare_name or "",
            "serial_number": s.serial_number or "",
            "part_number": s.part_number or "",
            "category": s.category or "",
            "condition": _label(s.stock_condition),
            "received": _num(received),
            "dispatched": _num(d),
            "back": _num(b),
            "available": _num(received - d + b),
        })
    return Report(
        "dispatch_stock_summary", "Stock Summary",
        "Every Stock entry as it stands now: received, dispatched, back from the TRC (repaired, "
        "component level OK or replaced) and available. A current snapshot — the date range is not used.",
        [
            Column("spare_code", "Spare Code"), Column("spare_name", "Spare"),
            Column("serial_number", "Serial No"), Column("part_number", "Part No"),
            Column("category", "Category"), Column("condition", "Condition"),
            Column("received", "Received", "number"), Column("dispatched", "Dispatched", "number"),
            Column("back", "Back from TRC", "number"), Column("available", "Available", "number"),
        ],
        rows,
        totals={k: sum(r[k] for r in rows) for k in ("received", "dispatched", "back", "available")},
    )


# --------------------------------------------------------------------------- #
# Dispatches and returns
# --------------------------------------------------------------------------- #


def dispatch_register_report(db: Session, f: Filters) -> Report:
    keys = _returned_keys(db, f.org_id)
    today = _today(f)
    rows = []
    for d in db.scalars(
        select(ErpSpareDispatch)
        .where(ErpSpareDispatch.org_id == f.org_id, ErpSpareDispatch.kind == "dispatch")
        .order_by(ErpSpareDispatch.dispatch_date, ErpSpareDispatch.created_at)
    ).all():
        day = d.dispatch_date or _created_day(d)
        if not _in_range(day, f):
            continue
        returned = _is_returned(d, keys) or d.delivery_status == "returned"
        rows.append({
            "dispatch_date": _iso(day),
            "dc_number": d.dc_number or "",
            "rma_no": d.rma_no or "",
            "incident_id": d.incident_id or "",
            "company_name": d.company_name or "",
            "location": d.location or "",
            "spare_name": d.spare_name or "",
            "serial_number": d.serial_number or "",
            "qty": _num(d.qty),
            "send_mode": _label(d.send_mode),
            "docket_no": d.docket_no or "",
            "delivery_status": _label(d.delivery_status),
            "returned": "Yes" if returned else "",
            "ageing": None if returned or d.dispatch_date is None else _days(d.dispatch_date, today),
        })
    return Report(
        "dispatch_register", "Dispatch Register",
        "Dispatch Detail entries whose dispatch date (else the day entered) falls in the range. "
        "Returned means a Return Detail entry names its RMA No or Incident ID; ageing is days since "
        "dispatch while not returned.",
        [
            Column("dispatch_date", "Dispatch Date", "date"), Column("dc_number", "D.C No"),
            Column("rma_no", "RMA No"), Column("incident_id", "Incident ID"),
            Column("company_name", "Company"), Column("location", "Location"),
            Column("spare_name", "Spare"), Column("serial_number", "Serial No"),
            Column("qty", "Qty", "number"), Column("send_mode", "Send Mode"),
            Column("docket_no", "Docket No"), Column("delivery_status", "Delivery Status"),
            Column("returned", "Returned"), Column("ageing", "Ageing (days)", "number"),
        ],
        rows,
        totals={"qty": sum(r["qty"] for r in rows)},
    )


def dispatch_return_pending_report(db: Session, f: Filters) -> Report:
    today = _today(f)
    rows = []
    for r in db.scalars(
        select(ErpSpareReturn).where(ErpSpareReturn.org_id == f.org_id)
        .order_by(ErpSpareReturn.booking_date, ErpSpareReturn.created_at)
    ).all():
        if r.collect_status == "collected":
            continue
        booked = r.booking_date or _created_day(r)
        rows.append({
            "booking_date": _iso(booked),
            "pickup_challan": r.pickup_challan or "",
            "dc_number": r.dc_number or "",
            "rma_no": r.rma_no or "",
            "company_name": r.company_name or "",
            "location": r.location or "",
            "spare_name": r.spare_name or "",
            "serial_number": r.serial_number or "",
            "qty": _num(r.qty),
            "collect_status": _label(r.collect_status, "Not Set"),
            "days_pending": _days(booked, today),
        })
    rows.sort(key=lambda x: x["days_pending"] or 0, reverse=True)
    return Report(
        "dispatch_return_pending", "Return Pending Pick-up",
        "Return Detail entries not yet collected (Ready, or no status set), oldest first. "
        "Days pending counts from the booking date. A current snapshot — the date range is not used.",
        [
            Column("booking_date", "Booking Date", "date"), Column("pickup_challan", "Pick Up Challan"),
            Column("dc_number", "D.C No"), Column("rma_no", "RMA No"),
            Column("company_name", "Company"), Column("location", "Location"),
            Column("spare_name", "Spare"), Column("serial_number", "Serial No"),
            Column("qty", "Qty", "number"), Column("collect_status", "Collect Status"),
            Column("days_pending", "Days Pending", "number"),
        ],
        rows,
        totals={"qty": sum(r["qty"] for r in rows)},
    )


# --------------------------------------------------------------------------- #
# TRC
# --------------------------------------------------------------------------- #


def dispatch_trc_pending_report(db: Session, f: Filters) -> Report:
    """Handovers the TRC has not sent back yet.

    A handover opens its Receive from TRC entry; it is pending while that entry has neither a
    repair status nor a received date. A handover whose Receive entry was deleted is pending
    while it has no returned date and no repair status of its own.
    """
    today = _today(f)
    receipts = {
        r.handover_id: r for r in db.scalars(
            select(ErpTrcReceipt).where(ErpTrcReceipt.org_id == f.org_id, ErpTrcReceipt.handover_id.is_not(None))
        ).all()
    }
    rows = []
    for h in db.scalars(
        select(ErpTrcHandover).where(ErpTrcHandover.org_id == f.org_id).order_by(ErpTrcHandover.created_at)
    ).all():
        rc = receipts.get(h.id)
        if rc is not None:
            if rc.repair_status or rc.received_date:
                continue
            handed = rc.handover_date or _created_day(h)
        else:
            if h.returned_date or h.repair_status:
                continue
            handed = _created_day(h)
        rows.append({
            "handover_date": _iso(handed),
            "pickup_challan": h.pickup_challan or "",
            "dc_number": h.dc_number or "",
            "rma_no": h.rma_no or "",
            "company_name": h.company_name or "",
            "spare_name": h.spare_name or "",
            "serial_number": h.serial_number or "",
            "qty": _num(h.qty),
            "reported_fault": h.reported_fault or "",
            "days_at_trc": _days(handed, today),
        })
    rows.sort(key=lambda x: x["days_at_trc"] or 0, reverse=True)
    return Report(
        "dispatch_trc_pending", "TRC Pending",
        "Spares handed over to the TRC and not received back yet, longest first. "
        "A current snapshot — the date range is not used.",
        [
            Column("handover_date", "Handover Date", "date"), Column("pickup_challan", "Pick Up Challan"),
            Column("dc_number", "D.C No"), Column("rma_no", "RMA No"),
            Column("company_name", "Company"), Column("spare_name", "Spare"),
            Column("serial_number", "Serial No"), Column("qty", "Qty", "number"),
            Column("reported_fault", "Reported Fault"), Column("days_at_trc", "Days at TRC", "number"),
        ],
        rows,
        totals={"qty": sum(r["qty"] for r in rows)},
    )


def _received_in_range(db: Session, f: Filters) -> list[ErpTrcReceipt]:
    return [
        r for r in db.scalars(
            select(ErpTrcReceipt).where(ErpTrcReceipt.org_id == f.org_id, ErpTrcReceipt.received_date.is_not(None))
            .order_by(ErpTrcReceipt.received_date, ErpTrcReceipt.created_at)
        ).all()
        if _in_range(r.received_date, f)
    ]


def dispatch_trc_status_report(db: Session, f: Filters) -> Report:
    groups: dict[str | None, list[ErpTrcReceipt]] = defaultdict(list)
    receipts = _received_in_range(db, f)
    for r in receipts:
        groups[r.repair_status].append(r)
    total = len(receipts)
    rows = []
    for status, items in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        tats = [t for t in (_days(r.handover_date, r.received_date) for r in items) if t is not None]
        rows.append({
            "repair_status": _label(status, "Not Set"),
            "count": len(items),
            "qty": sum(_num(r.qty) for r in items),
            "share": round(100 * len(items) / total, 1) if total else 0.0,
            "avg_tat": round(sum(tats) / len(tats), 1) if tats else None,
        })
    return Report(
        "dispatch_trc_status", "TRC Repair Status",
        "Spares received back from the TRC in the range (by received date), grouped by repair status, "
        "with the average turnaround from handover to receipt.",
        [
            Column("repair_status", "Repair Status"), Column("count", "Spares", "number"),
            Column("qty", "Qty", "number"), Column("share", "Share", "percent"),
            Column("avg_tat", "Avg TAT (days)", "number"),
        ],
        rows,
        totals={"count": total, "qty": sum(r["qty"] for r in rows)},
    )


def dispatch_trc_tat_report(db: Session, f: Filters) -> Report:
    rows = []
    for r in _received_in_range(db, f):
        rows.append({
            "received_date": _iso(r.received_date),
            "handover_date": _iso(r.handover_date),
            "tat_days": _days(r.handover_date, r.received_date),
            "rma_no": r.rma_no or "",
            "company_name": r.company_name or "",
            "spare_name": r.spare_name or "",
            "serial_number": r.serial_number or "",
            "qty": _num(r.qty),
            "repair_status": _label(r.repair_status, "Not Set"),
            "received_by": r.received_by or "",
        })
    return Report(
        "dispatch_trc_tat", "TRC Turnaround",
        "Each spare received back from the TRC in the range (by received date), with the days "
        "from handover to receipt.",
        [
            Column("received_date", "Received Date", "date"), Column("handover_date", "Handover Date", "date"),
            Column("tat_days", "TAT (days)", "number"), Column("rma_no", "RMA No"),
            Column("company_name", "Company"), Column("spare_name", "Spare"),
            Column("serial_number", "Serial No"), Column("qty", "Qty", "number"),
            Column("repair_status", "Repair Status"), Column("received_by", "Received By"),
        ],
        rows,
        totals={"qty": sum(r["qty"] for r in rows)},
    )


CATALOGUE = [
    {"key": "dispatch_stock_summary", "title": "Stock Summary", "group": "Stock"},
    {"key": "dispatch_register", "title": "Dispatch Register", "group": "Dispatch"},
    {"key": "dispatch_return_pending", "title": "Return Pending Pick-up", "group": "Returns"},
    {"key": "dispatch_trc_pending", "title": "TRC Pending", "group": "TRC"},
    {"key": "dispatch_trc_status", "title": "TRC Repair Status", "group": "TRC"},
    {"key": "dispatch_trc_tat", "title": "TRC Turnaround", "group": "TRC"},
]

BUILDERS = {
    "dispatch_stock_summary": dispatch_stock_summary_report,
    "dispatch_register": dispatch_register_report,
    "dispatch_return_pending": dispatch_return_pending_report,
    "dispatch_trc_pending": dispatch_trc_pending_report,
    "dispatch_trc_status": dispatch_trc_status_report,
    "dispatch_trc_tat": dispatch_trc_tat_report,
}
