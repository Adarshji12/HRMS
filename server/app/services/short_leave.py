"""Short leave: a couple of hours at the start or end of a day, a few a month, approved by a manager.

No balance and no pay effect. An approved one moves the line for that day: a late arrival is
late only after shift start + its minutes, an early leaving is early only before shift end − its
minutes (see :func:`attendance.day_out`). Pending and approved ones both use up the month's quota.
"""

from __future__ import annotations

import calendar
import uuid
from datetime import date, datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import ShortLeave, User
from app.services import leave as leave_svc

ACTIVE = ("pending", "approved")


def month_bounds(day: date) -> tuple[date, date]:
    return day.replace(day=1), day.replace(day=calendar.monthrange(day.year, day.month)[1])


def used_in_month(db: Session, user_id: uuid.UUID, day: date) -> int:
    start, end = month_bounds(day)
    return db.scalar(
        select(func.count()).select_from(ShortLeave).where(
            ShortLeave.user_id == user_id, ShortLeave.status.in_(ACTIVE),
            ShortLeave.date >= start, ShortLeave.date <= end,
        )
    ) or 0


def _refuse_closed_payroll(db: Session, org_id: uuid.UUID, day: date) -> None:
    from app.services import payroll_lock

    label = payroll_lock.closed_month(db, org_id, day)
    if label is not None:
        raise leave_svc.LeaveError("payroll_locked", payroll_lock.message(label), 409)


def apply(db: Session, *, employee: User, day: date, kind: str, reason: str | None) -> ShortLeave:
    _refuse_closed_payroll(db, employee.org_id, day)
    policy = leave_svc.resolve_settings(db, employee.org_id)
    if not policy.short_leave_enabled:
        raise leave_svc.LeaveError("short_leave_off", "Short leave is switched off for this company.")
    clash = db.scalar(
        select(ShortLeave.id).where(
            ShortLeave.user_id == employee.id, ShortLeave.date == day,
            ShortLeave.kind == kind, ShortLeave.status.in_(ACTIVE),
        )
    )
    if clash is not None:
        raise leave_svc.LeaveError("short_leave_duplicate", "A short leave for that day is already applied.", 409)
    if used_in_month(db, employee.id, day) >= policy.short_leave_per_month:
        raise leave_svc.LeaveError(
            "short_leave_quota",
            f"All {policy.short_leave_per_month} short leaves for {day:%B} are used.", 409,
        )
    row = ShortLeave(
        org_id=employee.org_id, user_id=employee.id, date=day, kind=kind,
        minutes=policy.short_leave_minutes, reason=(reason or "").strip() or None, status="pending",
    )
    db.add(row)
    db.flush()
    return row


def decide(db: Session, *, row: ShortLeave, reviewer: User, approve: bool, note: str | None) -> ShortLeave:
    _refuse_closed_payroll(db, row.org_id, row.date)
    if row.status != "pending":
        raise leave_svc.LeaveError("already_decided", "This short leave is already decided.", 409)
    if row.user_id == reviewer.id and not reviewer.role_enum.can_administer:
        raise leave_svc.LeaveError("self_review", "You cannot approve your own short leave.", 403)
    row.status = "approved" if approve else "rejected"
    row.decided_by_user_id = reviewer.id
    row.decided_at = datetime.now(timezone.utc)
    row.decision_note = (note or "").strip() or None
    db.flush()
    return row


def cancel(db: Session, *, row: ShortLeave) -> ShortLeave:
    _refuse_closed_payroll(db, row.org_id, row.date)
    if row.status not in ACTIVE:
        raise leave_svc.LeaveError("not_cancellable", "Only a pending or approved short leave can be cancelled.", 409)
    row.status = "cancelled"
    db.flush()
    return row
