"""Report dashboards: one page of figures and charts per Reports head.

Nothing here reads a table. Every tile and chart is a sum, count, average or grouping over the rows of a report the
head already has, so a dashboard figure always agrees with the report it opens, and the people scope and date range
that narrow a report narrow its dashboard the same way.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Callable

from sqlalchemy.orm import Session

from app.services import report_builder as rb

Row = dict
Where = Callable[[Row], bool] | None


@dataclass
class Tile:
    key: str
    label: str
    report: str
    agg: str = "count"  # count | sum | avg
    col: str | None = None
    where: Where = None
    date_col: str | None = None  # draws the tile's small trend line
    tone: str = "brand"
    icon: str = "chart"
    unit: str = ""  # replaces the type's own formatting with "n <unit>"


@dataclass
class Chart:
    key: str
    title: str
    report: str
    kind: str  # trend | donut | bars
    by: str | Callable[[Row], str] | None = None
    col: str | None = None  # summed; None counts rows
    cols: list[tuple[str, str]] = field(default_factory=list)  # donut over columns: (key, label)
    where: Where = None
    date_col: str | None = None
    top: int = 8
    wide: bool = False
    unit: str = ""


def _is(col: str, *values: str) -> Callable[[Row], bool]:
    wanted = {v.lower() for v in values}
    return lambda r: str(r.get(col) or "").strip().lower() in wanted


def _pos(col: str) -> Callable[[Row], bool]:
    return lambda r: (r.get(col) or 0) > 0


def _age(r: Row) -> str:
    days = r.get("days_overdue") or 0
    if days <= 0:
        return "Not due"
    if days <= 30:
        return "1-30 days"
    if days <= 60:
        return "31-60 days"
    if days <= 90:
        return "61-90 days"
    return "Over 90 days"


SPECS: dict[str, tuple[list[Tile], list[Chart]]] = {
    "hr": (
        [
            Tile("employees", "Active employees", "hr_employee_list", where=_is("status", "active"), icon="users"),
            Tile("joiners", "New joiners", "hr_new_joiners", date_col="joined_on", tone="good", icon="plus"),
            Tile("late", "Late marks", "late_early", where=_pos("late"), date_col="date", tone="warn", icon="clock"),
            Tile("leave", "Leave days", "leave_applications", "sum", "days", date_col="start", tone="violet",
                 icon="calendar", unit="days"),
            Tile("exits", "Exits", "hr_exits", date_col="last_working_day", tone="bad", icon="return"),
        ],
        [
            Chart("late", "Late and early marks", "late_early", "trend", date_col="date",
                  where=lambda r: (r.get("late") or 0) > 0 or (r.get("early_out") or 0) > 0, wide=True),
            Chart("dept", "Headcount by department", "hr_headcount", "donut", by="department", col="total"),
            Chart("present", "Present days by employee", "hr_attendance_summary", "bars", by="employee",
                  col="present", unit="days"),
            Chart("leave", "Leave by status", "leave_applications", "donut", by="status", col="days"),
            Chart("status", "Employees by status", "hr_employee_list", "donut", by="status"),
        ],
    ),
    "payroll": (
        [
            Tile("gross", "Gross pay", "payroll_salary_register", "sum", "gross", date_col="period", icon="card"),
            Tile("deductions", "Deductions", "payroll_salary_register", "sum", "deductions", date_col="period",
                 tone="warn", icon="return"),
            Tile("net", "Net pay", "payroll_salary_register", "sum", "net", date_col="period", tone="good",
                 icon="check"),
            Tile("employer", "Employer cost", "payroll_salary_register", "sum", "employer", date_col="period",
                 tone="violet", icon="building"),
            Tile("loans", "Loans outstanding", "payroll_loans", "sum", "outstanding", tone="bad", icon="sheet"),
        ],
        [
            Chart("net", "Net pay", "payroll_salary_register", "trend", date_col="period", col="net",
                  wide=True),
            Chart("statutory", "Statutory deductions", "payroll_statutory", "donut",
                  cols=[("pf", "PF"), ("esi", "ESI"), ("professional_tax", "Professional tax"), ("lwf", "LWF"),
                        ("tds", "TDS")]),
            Chart("dept", "Net pay by department", "payroll_salary_register", "bars", by="department", col="net"),
            Chart("earnings", "Earnings by component", "payroll_components", "donut", by="component", col="amount",
                  where=_is("kind", "earning")),
        ],
    ),
    "crm": (
        [
            Tile("leads", "Leads", "crm_leads", date_col="created", icon="star"),
            Tile("won", "Won", "crm_leads", where=_is("status", "won"), date_col="created", tone="good",
                 icon="check"),
            Tile("value", "Lead value", "crm_leads", "sum", "value", date_col="created", tone="violet", icon="card"),
            Tile("visits", "Visits", "crm_visits", date_col="date", tone="warn", icon="map"),
            Tile("quotes", "Quotations", "crm_quotations", "sum", "grand_total", date_col="date", icon="sheet"),
            Tile("customers", "Customers", "crm_customers", where=_is("status", "active"), tone="good",
                 icon="users"),
        ],
        [
            Chart("leads", "New leads", "crm_leads", "trend", date_col="created", wide=True),
            Chart("status", "Leads by status", "crm_leads", "donut", by="status"),
            Chart("owner", "Leads by owner", "crm_lead_summary", "bars", by="owner", col="total"),
            Chart("source", "Leads by source", "crm_leads", "donut", by="source"),
            Chart("visits", "Visits by salesperson", "crm_visits", "bars", by="salesperson"),
        ],
    ),
    "erp": (
        [
            Tile("sales", "Sales", "erp_sales_register", "sum", "total", date_col="date", icon="chart"),
            Tile("purchase", "Purchase", "erp_purchase_bills", "sum", "total", date_col="date", tone="warn",
                 icon="card"),
            Tile("received", "Received", "erp_vouchers", "sum", "receipt", date_col="date", tone="good",
                 icon="check"),
            Tile("paid", "Paid out", "erp_vouchers", "sum", "payment", date_col="date", tone="bad", icon="return"),
            Tile("collect", "To collect", "erp_receivables", "sum", "balance", tone="violet", icon="briefcase"),
            Tile("stock", "Stock value", "erp_stock_summary", "sum", "value", icon="folder"),
        ],
        [
            Chart("sales", "Sales", "erp_sales_register", "trend", date_col="date", col="total", wide=True),
            Chart("ageing", "Receivables by age", "erp_receivables", "donut", by=_age, col="balance"),
            Chart("customers", "Top customers", "erp_sales_register", "bars", by="customer", col="total"),
            Chart("suppliers", "Top suppliers", "erp_purchase_bills", "bars", by="supplier", col="total"),
            Chart("stock", "Stock value by category", "erp_stock_summary", "donut", by="category", col="value"),
        ],
    ),
    "dispatch": (
        [
            Tile("available", "Available stock", "dispatch_stock_summary", "sum", "available", icon="folder"),
            Tile("dispatched", "Dispatched", "dispatch_register", "sum", "qty", date_col="dispatch_date",
                 tone="good", icon="truck"),
            Tile("returns", "Return pending", "dispatch_return_pending", "sum", "qty", tone="warn", icon="return"),
            Tile("trc", "At TRC", "dispatch_trc_pending", "sum", "qty", tone="violet", icon="settings"),
            Tile("tat", "Average TAT", "dispatch_trc_tat", "avg", "tat_days", date_col="received_date",
                 tone="brand", icon="clock", unit="days"),
        ],
        [
            Chart("dispatched", "Spares dispatched", "dispatch_register", "trend", date_col="dispatch_date",
                  col="qty", wide=True),
            Chart("repair", "TRC repair status", "dispatch_trc_status", "donut", by="repair_status", col="qty"),
            Chart("condition", "Available stock by condition", "dispatch_stock_summary", "donut", by="condition",
                  col="available"),
            Chart("returns", "Return pending by company", "dispatch_return_pending", "bars", by="company_name",
                  col="qty"),
            Chart("spares", "Most dispatched spares", "dispatch_register", "bars", by="spare_name", col="qty"),
        ],
    ),
    "assets": (
        [
            Tile("assets", "Assets", "asset_register", icon="building"),
            Tile("assigned", "Assigned", "asset_register", where=_is("status", "assigned"), tone="good",
                 icon="users"),
            Tile("available", "Available", "asset_register", where=_is("status", "available"), tone="violet",
                 icon="check"),
            Tile("issued", "Issued in period", "asset_history", date_col="assigned_at", tone="warn", icon="return"),
        ],
        [
            Chart("issued", "Assets issued", "asset_history", "trend", date_col="assigned_at", wide=True),
            Chart("status", "Assets by status", "asset_register", "donut", by="status"),
            Chart("category", "Assets by category", "asset_register", "donut", by="category"),
            Chart("holder", "Assets held by", "asset_register", "bars", by="holder",
                  where=lambda r: bool(r.get("holder"))),
        ],
    ),
    "desk": (
        [
            Tile("tracked", "Tracked time", "time", "sum", "tracked", icon="clock"),
            Tile("active", "Active time", "time", "sum", "active", tone="good", icon="check"),
            Tile("idle", "Idle time", "time", "sum", "idle", tone="warn", icon="return"),
            Tile("present", "Present days", "attendance", where=_is("status", "present"), date_col="date",
                 tone="violet", icon="calendar", unit="days"),
        ],
        [
            Chart("present", "Present each day", "attendance", "trend", date_col="date",
                  where=_is("status", "present"), wide=True),
            Chart("split", "Productive time", "productivity", "donut",
                  cols=[("productive", "Productive"), ("neutral", "Neutral"), ("unproductive", "Unproductive")]),
            Chart("teams", "Tracked time by team", "team", "bars", by="team", col="tracked"),
            Chart("apps", "Top applications", "application", "bars", by="application", col="duration"),
            Chart("status", "Attendance by status", "attendance", "donut", by="status"),
        ],
    ),
}


# --------------------------------------------------------------------------- #


def _day(value) -> date | None:
    text = str(value or "")[:10]
    try:
        if len(text) == 7:  # a payroll period, "2026-12"
            return date(int(text[:4]), int(text[5:7]), 1)
        return date.fromisoformat(text)
    except ValueError:
        return None


def _buckets(start: date, end: date) -> tuple[list[tuple[str, str, str]], Callable[[date], str]]:
    """The x-axis slots for a range: one per day up to 45 days, else one per month. (key, label, title)."""
    if (end - start).days < 45:
        days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
        return [(d.isoformat(), d.strftime("%d"), d.strftime("%d %b %Y")) for d in days], lambda d: d.isoformat()
    slots, d = [], date(start.year, start.month, 1)
    while d <= end:
        slots.append((d.strftime("%Y-%m"), d.strftime("%b"), d.strftime("%b %Y")))
        d = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return slots, lambda d: d.strftime("%Y-%m")


def _agg(rows: list[Row], agg: str, col: str | None):
    if agg == "count" or not col:
        return len(rows)
    values = [r.get(col) or 0 for r in rows]
    if agg == "avg":
        return round(sum(values) / len(values), 1) if values else 0
    return sum(values)


def _type_of(report: rb.Report, col: str | None, agg: str) -> str:
    if agg == "count" or not col:
        return "number"
    return next((c.type for c in report.columns if c.key == col), "number")


def _series(rows: list[Row], date_col: str, agg: str, col: str | None, start: date, end: date) -> list[dict]:
    slots, key_of = _buckets(start, end)
    grouped: dict[str, list[Row]] = {}
    for r in rows:
        d = _day(r.get(date_col))
        if d is not None:
            grouped.setdefault(key_of(d), []).append(r)
    return [{"key": k, "label": label, "title": title, "value": _agg(grouped.get(k, []), agg, col)}
            for k, label, title in slots]


def build(db: Session, head: str, f: rb.Filters) -> dict:
    tiles, charts = SPECS[head]
    span = (f.end - f.start).days + 1
    prev_f = rb.Filters(org_id=f.org_id, start=f.start - timedelta(days=span), end=f.start - timedelta(days=1),
                        tz_name=f.tz_name, scope=f.scope)
    dated = {e["key"] for e in rb.CATALOGUE if e.get("dated", True)}
    cache: dict[tuple[str, bool], rb.Report | None] = {}

    def run(key: str, prev: bool = False) -> rb.Report | None:
        if (key, prev) not in cache:
            try:
                cache[(key, prev)] = rb.build(db, key, prev_f if prev else f)
            except Exception:  # a report the company cannot run (module not set up) leaves its tile out
                db.rollback()
                cache[(key, prev)] = None
        return cache[(key, prev)]

    out_tiles = []
    for t in tiles:
        report = run(t.report)
        if report is None:
            continue
        rows = [r for r in report.rows if t.where is None or t.where(r)]
        item = {"key": t.key, "label": t.label, "report": t.report, "tone": t.tone, "icon": t.icon, "unit": t.unit,
                "type": "number" if t.unit else _type_of(report, t.col, t.agg), "value": _agg(rows, t.agg, t.col),
                "prev": None, "spark": None}
        if t.report in dated:
            before = run(t.report, prev=True)
            if before is not None:
                item["prev"] = _agg([r for r in before.rows if t.where is None or t.where(r)], t.agg, t.col)
        if t.date_col:
            item["spark"] = [p["value"] for p in _series(rows, t.date_col, t.agg, t.col, f.start, f.end)]
        out_tiles.append(item)

    out_charts = []
    for c in charts:
        report = run(c.report)
        if report is None:
            continue
        rows = [r for r in report.rows if c.where is None or c.where(r)]
        agg = "sum" if c.col else "count"
        kind = "number" if c.unit else _type_of(report, c.col, agg)
        if c.kind == "trend":
            points = _series(rows, c.date_col or "date", agg, c.col, f.start, f.end)
        elif c.cols:
            points = [{"key": k, "label": label, "value": sum(r.get(k) or 0 for r in rows)} for k, label in c.cols]
            points = [p for p in points if p["value"]]
            kind = next((col.type for col in report.columns if col.key == c.cols[0][0]), "number")
        else:
            grouped: dict[str, list[Row]] = {}
            for r in rows:
                label = c.by(r) if callable(c.by) else str(r.get(c.by) or "").strip()
                grouped.setdefault(label or "Not set", []).append(r)
            points = sorted(({"key": k, "label": k, "value": _agg(v, agg, c.col)} for k, v in grouped.items()),
                            key=lambda p: p["value"], reverse=True)
            points = [p for p in points if p["value"]]
            if c.kind == "donut" and len(points) > 6:
                rest = sum(p["value"] for p in points[5:])
                points = points[:5] + [{"key": "other", "label": "Other", "value": rest}]
            elif c.kind == "bars":
                points = points[: c.top]
        out_charts.append({"key": c.key, "title": c.title, "report": c.report, "kind": c.kind, "type": kind,
                           "unit": c.unit, "wide": c.wide, "points": points,
                           "total": sum(p["value"] for p in points)})

    return {"head": head, "title": f"{rb.HEADS[head]} Dashboard", "start": f.start.isoformat(),
            "end": f.end.isoformat(), "prev_start": prev_f.start.isoformat(), "prev_end": prev_f.end.isoformat(),
            "tiles": out_tiles, "charts": out_charts}
