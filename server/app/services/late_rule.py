"""The monthly late rule: a few free lates, then each one costs leave, then pay.

Late arrivals and early departures are counted together for the calendar month, from the same
verdicts the attendance screens show (:func:`attendance.history`), so a regularised or on-leave
day is never counted. Nothing is taken during the month; the deduction is booked when the month's
payroll is computed, and every recompute gives the last booking back before booking again.
"""

from __future__ import annotations

import calendar
import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AttendanceSettings, LateDeduction, Organization, User
from app.models.leave import LeaveType
from app.services import attendance as att
from app.services import leave as leave_svc

MILLI = 1000


@dataclass
class LateMonth:
    user_id: uuid.UUID
    late_count: int
    free_count: int
    penalty_milli_days: int


def rule_for(db: Session, org_id: uuid.UUID) -> AttendanceSettings | None:
    row = db.get(AttendanceSettings, org_id)
    return row if row is not None and row.late_rule_enabled else None


def month_bounds(year: int, month: int) -> tuple[date, date]:
    return date(year, month, 1), date(year, month, calendar.monthrange(year, month)[1])


def counts(db: Session, org: Organization, user_ids: list[uuid.UUID], year: int, month: int) -> dict[uuid.UUID, int]:
    """Late arrivals plus early departures per person in the month."""
    start, end = month_bounds(year, month)
    out = {uid: 0 for uid in user_ids}
    for day in att.history(db, org, user_ids, start, end, include_user=True):
        out[day.user_id] = out.get(day.user_id, 0) + int(day.is_late) + int(day.is_early_out)
    return out


def summarise(db: Session, org: Organization, user_ids: list[uuid.UUID], year: int, month: int) -> list[LateMonth]:
    row = db.get(AttendanceSettings, org.id)
    enabled = row is not None and row.late_rule_enabled
    free = row.late_free_per_month if row is not None else 5
    penalty = row.late_penalty_milli_days if row is not None else 500
    result = []
    for uid, n in counts(db, org, user_ids, year, month).items():
        extra = max(0, n - free) if enabled else 0
        result.append(LateMonth(user_id=uid, late_count=n, free_count=free, penalty_milli_days=extra * penalty))
    return result


def _give_back(db: Session, booked: LateDeduction, employee: User, actor: User) -> None:
    if booked.from_leave_milli_days <= 0 or booked.leave_type_id is None or booked.leave_year is None:
        return
    leave_type = db.get(LeaveType, booked.leave_type_id)
    if leave_type is None:
        return
    leave_svc.adjust_balance(
        db, org_id=employee.org_id, user_id=employee.id, leave_type=leave_type, year=booked.leave_year,
        delta_milli_days=booked.from_leave_milli_days,
        reason=f"Late deduction {booked.month:02d}/{booked.year} recomputed", actor=actor,
    )


def release(db: Session, org: Organization, employee: User, year: int, month: int, *, actor: User) -> None:
    """Give back the leave the last booking took, keeping the row, so a later booking starts clean."""
    booked = db.scalar(
        select(LateDeduction).where(
            LateDeduction.org_id == org.id, LateDeduction.user_id == employee.id,
            LateDeduction.year == year, LateDeduction.month == month,
        )
    )
    if booked is not None:
        _give_back(db, booked, employee, actor)
        booked.from_leave_milli_days = 0
        db.flush()


def apply_for_month(db: Session, org: Organization, employee: User, year: int, month: int, *, actor: User) -> int:
    """Book this month's late deduction for one person. Returns the loss of pay it adds, in milli-days."""
    booked = db.scalar(
        select(LateDeduction).where(
            LateDeduction.org_id == org.id, LateDeduction.user_id == employee.id,
            LateDeduction.year == year, LateDeduction.month == month,
        )
    )
    if booked is not None:
        _give_back(db, booked, employee, actor)

    rule = rule_for(db, org.id)
    if rule is None:
        if booked is not None:
            db.delete(booked)
            db.flush()
        return 0

    late_count = counts(db, org, [employee.id], year, month).get(employee.id, 0)
    penalty = max(0, late_count - rule.late_free_per_month) * rule.late_penalty_milli_days

    taken = 0
    leave_year = None
    leave_type = db.get(LeaveType, rule.late_leave_type_id) if rule.late_leave_type_id else None
    if penalty > 0 and leave_type is not None and leave_type.is_active and not leave_type.is_comp_off:
        _, last = month_bounds(year, month)
        resolved = leave_svc.resolve_settings(db, org.id)
        view = leave_svc.balance_view(db, user=employee, leave_type=leave_type, on=last, resolved=resolved)
        leave_year = view.year
        taken = min(penalty, max(view.available_milli_days, 0))
        if taken > 0:
            leave_svc.adjust_balance(
                db, org_id=org.id, user_id=employee.id, leave_type=leave_type, year=leave_year,
                delta_milli_days=-taken,
                reason=f"Late deduction {month:02d}/{year}: {late_count} late", actor=actor,
            )

    if booked is None:
        booked = LateDeduction(org_id=org.id, user_id=employee.id, year=year, month=month)
        db.add(booked)
    booked.late_count = late_count
    booked.free_count = rule.late_free_per_month
    booked.penalty_milli_days = penalty
    booked.leave_type_id = leave_type.id if leave_type is not None else None
    booked.leave_year = leave_year
    booked.from_leave_milli_days = taken
    booked.lop_milli_days = penalty - taken
    db.flush()
    return penalty - taken


def release_month(db: Session, org_id: uuid.UUID, year: int, month: int, *, actor: User) -> None:
    """A cancelled payroll gives back every late deduction it booked for the month."""
    for booked in db.scalars(
        select(LateDeduction).where(
            LateDeduction.org_id == org_id, LateDeduction.year == year, LateDeduction.month == month,
        )
    ).all():
        employee = db.get(User, booked.user_id)
        if employee is not None:
            _give_back(db, booked, employee, actor)
        db.delete(booked)
    db.flush()
