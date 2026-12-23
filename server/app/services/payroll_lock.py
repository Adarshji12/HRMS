"""A month whose payroll is approved or paid is closed to backdated attendance and leave changes.

Payroll read that month's leave, corrections and short leave when it was computed. Changing any of
them afterwards would leave the payslip saying one thing and the records another, with no way to
tell which was right. A correction after that belongs in a later month.
"""

from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.payrun import PayRun

CLOSED = ("approved", "paid")


def _months(start: date, end: date) -> list[tuple[int, int]]:
    out, y, m = [], start.year, start.month
    while (y, m) <= (end.year, end.month):
        out.append((y, m))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def closed_month(db: Session, org_id: uuid.UUID, start: date, end: date | None = None) -> str | None:
    """The label of the first closed payroll month in the range, or None if all are open."""
    for year, month in _months(start, end or start):
        run = db.scalar(
            select(PayRun).where(
                PayRun.org_id == org_id, PayRun.period_year == year, PayRun.period_month == month,
                PayRun.status.in_(CLOSED),
            )
        )
        if run is not None:
            return date(year, month, 1).strftime("%B %Y")
    return None


def message(label: str) -> str:
    return f"Payroll for {label} is approved, so that month is locked. Make the correction in the next month."
