"""Reports: one endpoint per shape, every report definition behind it.

Reports are grouped by head (HR, Payroll, CRM, ERP, Dispatch, Assets, Desk Monitor), each its own page under the
Reports menu. A head is open to whoever may open its menu (``/reports/<head>``; Desk Monitor's is ``/reports``) and
only while the company's plan includes the module it reports on.
"""

from __future__ import annotations

import csv
import io
import uuid
from datetime import date, datetime, timedelta

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession, visible_user_ids
from app.api.tenancy import CurrentTenant
from app.models import User
from app.services import report_builder as rb
from app.services import reports as agg

router = APIRouter(prefix="/reports", tags=["reports"])

MAX_DAYS = 366


def _filters(
    db,
    viewer: User,
    start: date | None,
    end: date | None,
    user_id: uuid.UUID | None,
    team_id: uuid.UUID | None,
    department_id: uuid.UUID | None,
) -> rb.Filters:
    tz_name = rb.org_timezone(db, viewer.org_id)
    end = end or datetime.now(agg.tz_for(tz_name)).date()
    start = start or end - timedelta(days=29)
    if end < start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "end is before start")
    if (end - start).days + 1 > MAX_DAYS:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, f"Range exceeds {MAX_DAYS} days"
        )

    scope = visible_user_ids(db, viewer)

    # Every narrowing filter intersects with the viewer's permitted scope — it
    # can never widen it. A manager filtering by another team still sees only
    # their own people.
    narrowing = []
    if user_id:
        narrowing.append({user_id})
    if team_id or department_id:
        stmt = select(User.id).where(User.org_id == viewer.org_id)
        if team_id:
            stmt = stmt.where(User.team_id == team_id)
        if department_id:
            stmt = stmt.where(User.department_id == department_id)
        narrowing.append(set(db.scalars(stmt).all()))

    for subset in narrowing:
        scope = sorted(subset if scope is None else subset & set(scope), key=str)

    return rb.Filters(
        org_id=viewer.org_id, start=start, end=end, tz_name=tz_name, scope=scope
    )


#: head -> (its menu, the plan module it reports on, who may open it when the role is not limited by menu)
_HEADS: dict[str, tuple[str, str | None, str]] = {
    "hr": ("/reports/hr", None, "team"),
    "payroll": ("/reports/payroll", "payroll", "admin"),
    "crm": ("/reports/crm", "crm", ""),
    "erp": ("/reports/erp", "erp", "team"),
    "dispatch": ("/reports/dispatch", "erp", "admin"),
    "assets": ("/reports/assets", "assets", "admin"),
    "desk": ("/reports", None, ""),
}


def _head_open(db, viewer: User, tenant, head: str) -> bool:
    from app.services import subscriptions as subs

    menu, module, level = _HEADS[head]
    if head == "desk" and "reports" in (viewer.hidden_pages or []):
        return False
    if module and not subs.entitlement(db, tenant).allows_module(module):
        return False
    rights = viewer.menu_rights
    if rights is not None:
        return bool((rights.get(menu) or {}).get("access"))
    if level == "admin":
        return viewer.role_enum.can_administer
    if level == "team":
        return viewer.sees_others
    return True


def _require_head(db, viewer: User, tenant, key: str) -> None:
    head = rb.head_of(key)
    if head is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Unknown report: {key}")
    if not _head_open(db, viewer, tenant, head):
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You do not have access to {rb.HEADS[head]} reports.")


@router.get("/catalogue")
def catalogue(viewer: CurrentUser, db: DbSession, tenant: CurrentTenant, head: str | None = None) -> list[dict]:
    """The reports this person may run; ``head`` narrows it to one Reports page."""
    if head is not None and head not in _HEADS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Unknown head: {head}")
    heads = [head] if head else list(_HEADS)
    open_heads = {h for h in heads if _head_open(db, viewer, tenant, h)}
    return [e for e in rb.CATALOGUE if e["head"] in open_heads]


@router.get("/dashboard")
def head_dashboard(
    viewer: CurrentUser,
    db: DbSession,
    tenant: CurrentTenant,
    head: str,
    start: date | None = None,
    end: date | None = None,
    user_id: uuid.UUID | None = None,
    team_id: uuid.UUID | None = None,
    department_id: uuid.UUID | None = None,
) -> dict:
    """One head's figures and charts, each worked out from the rows of one of its reports."""
    from app.services import report_dashboard

    if head not in _HEADS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Unknown head: {head}")
    if not _head_open(db, viewer, tenant, head):
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You do not have access to {rb.HEADS[head]} reports.")
    f = _filters(db, viewer, start, end, user_id, team_id, department_id)
    return report_dashboard.build(db, head, f)


@router.get("/{key}")
def run_report(
    key: str,
    viewer: CurrentUser,
    db: DbSession,
    tenant: CurrentTenant,
    start: date | None = None,
    end: date | None = None,
    user_id: uuid.UUID | None = None,
    team_id: uuid.UUID | None = None,
    department_id: uuid.UUID | None = None,
) -> dict:
    _require_head(db, viewer, tenant, key)
    f = _filters(db, viewer, start, end, user_id, team_id, department_id)
    try:
        report = rb.build(db, key, f)
    except KeyError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Unknown report: {key}") from None
    return {
        **report.as_dict(),
        "start": f.start.isoformat(),
        "end": f.end.isoformat(),
        "timezone": f.tz_name,
    }


@router.get("/{key}/export.csv")
def export_report(
    key: str,
    viewer: CurrentUser,
    db: DbSession,
    tenant: CurrentTenant,
    start: date | None = None,
    end: date | None = None,
    user_id: uuid.UUID | None = None,
    team_id: uuid.UUID | None = None,
    department_id: uuid.UUID | None = None,
) -> StreamingResponse:
    _require_head(db, viewer, tenant, key)
    f = _filters(db, viewer, start, end, user_id, team_id, department_id)
    try:
        report = rb.build(db, key, f)
    except KeyError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Unknown report: {key}") from None

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow([c.label for c in report.columns])

    for row in report.rows:
        line = []
        for column in report.columns:
            value = row.get(column.key)
            if value is None:
                line.append("")
            elif column.type == "duration":
                # Decimal hours, not "7h 30m": a spreadsheet cannot sum the
                # latter, and summing is the whole point of exporting.
                line.append(round(value / 3600, 2))
            elif column.type == "money":
                line.append(round(value / 100, 2))
            elif column.type == "time":
                line.append(str(value).replace("T", " ")[:19])
            else:
                line.append(value)
        writer.writerow(line)

    buf.seek(0)
    filename = f"{key}-report-{f.start.isoformat()}-to-{f.end.isoformat()}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _cell(value, kind: str):
    """One value as a spreadsheet should hold it: numbers stay numbers so the sheet can sum them."""
    if value is None:
        return ""
    if kind == "duration":
        return round(value / 3600, 2)
    if kind == "money":
        return round(value / 100, 2)
    if kind == "time":
        return str(value).replace("T", " ")[:19]
    return value


@router.get("/{key}/export.xlsx")
def export_report_xlsx(
    key: str,
    viewer: CurrentUser,
    db: DbSession,
    tenant: CurrentTenant,
    start: date | None = None,
    end: date | None = None,
    user_id: uuid.UUID | None = None,
    team_id: uuid.UUID | None = None,
    department_id: uuid.UUID | None = None,
) -> StreamingResponse:
    """The report as an Excel sheet: a bold header row, the rows, and the Total row when the report has one."""
    from openpyxl import Workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    _require_head(db, viewer, tenant, key)
    f = _filters(db, viewer, start, end, user_id, team_id, department_id)
    try:
        report = rb.build(db, key, f)
    except KeyError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Unknown report: {key}") from None

    wb = Workbook()
    ws = wb.active
    ws.title = "".join("-" if ch in '\\/*?:[]' else ch for ch in report.title)[:31] or "Report"
    ws.append([c.label for c in report.columns])
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for row in report.rows:
        ws.append([_cell(row.get(c.key), c.type) for c in report.columns])
    if report.totals:
        ws.append([("Total" if i == 0 else _cell(report.totals.get(c.key), c.type) if c.key in report.totals else "")
                   for i, c in enumerate(report.columns)])
        for cell in ws[ws.max_row]:
            cell.font = Font(bold=True)
    for i, c in enumerate(report.columns, start=1):
        width = max([len(str(c.label))] + [len(str(_cell(r.get(c.key), c.type))) for r in report.rows[:200]])
        ws.column_dimensions[get_column_letter(i)].width = min(max(width + 2, 10), 50)
    ws.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    filename = f"{key}-report-{f.start.isoformat()}-to-{f.end.isoformat()}.xlsx"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
