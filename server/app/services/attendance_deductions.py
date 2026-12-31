"""Absent days, half days and missing check-outs, turned into leave and loss of pay at payroll.

Every day of the month up to yesterday is classified afresh with :func:`attendance.classify` (the
nightly job's own rule) rather than read from the stored status, so a leave approved or a holiday
added after the night it ran is honoured, and a payroll computed before the job caught up is still
right. A regularised day keeps the status the approver gave it.

* **Absent** — a working day with no punch, no approved leave, no holiday: one day's loss of pay.
* **Half day** — worked less than the shift's half-day threshold, or half-day leave with no punch
  for the other half: half a day, from ``half_day_leave_type_id`` while it lasts, then loss of pay.
  Half-day leave plus a worked half costs nothing.
* **Missing check-out** — checked in, never out, not corrected: as ``missing_punch_as`` says.

Nothing is counted before an employee joined, or for today and later.
"""

from __future__ import annotations

import calendar
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AttendanceDeduction, AttendanceSettings, AttendanceStatus, Organization, PunchSource, User
from app.models.leave import LeaveType
from app.services import attendance as att
from app.services import leave as leave_svc

MILLI = 1000


@dataclass
class Tally:
    absent: list[date] = field(default_factory=list)
    half: list[date] = field(default_factory=list)
    missing: list[date] = field(default_factory=list)

    def split(self, missing_as: str) -> tuple[int, int]:
        """(drawable from leave, straight to loss of pay), in milli-days."""
        drawable = len(self.half) * 500
        lop = len(self.absent) * MILLI
        if missing_as == "half_day":
            drawable += len(self.missing) * 500
        elif missing_as == "absent":
            lop += len(self.missing) * MILLI
        return drawable, lop


def policy(db: Session, org_id: uuid.UUID) -> AttendanceSettings | None:
    row = db.get(AttendanceSettings, org_id)
    return row if row is not None and row.absence_deduction_enabled else None


def scan(db: Session, org: Organization, user_ids: list[uuid.UUID], year: int, month: int) -> dict[uuid.UUID, Tally]:
    """Absent, half and missing-check-out days per person, up to yesterday."""
    out = {uid: Tally() for uid in user_ids}
    if not user_ids:
        return out
    first = date(year, month, 1)
    last = min(date(year, month, calendar.monthrange(year, month)[1]), att.local_day(org) - timedelta(days=1))
    day = first
    context: att.DayContext | None = None
    while day <= last:
        # People, schedules and the shift rota are read once for the month, not per day.
        context = att.DayContext(db, org, day, user_ids, shared=context)
        for user in context.users:
            if user.joined_on and day < user.joined_on:
                continue
            record = context.records.get(user.id)
            regularized = record is not None and PunchSource.REGULARIZED.value in (
                record.check_in_source, record.check_out_source,
            )
            status = record.status if regularized else att.classify(context, user, record)
            tally = out.setdefault(user.id, Tally())
            if (not regularized and record is not None and record.check_in_at is not None
                    and record.check_out_at is None
                    and status in (AttendanceStatus.PRESENT.value, AttendanceStatus.HALF_DAY.value)):
                # A missed check-out shows as Half day, but payroll books it as the
                # company's "Missing check-out counts as" says.
                tally.missing.append(day)
            elif status == AttendanceStatus.ABSENT.value:
                tally.absent.append(day)
            elif status == AttendanceStatus.HALF_DAY.value:
                leave = context.leave.get(user.id)
                worked_half = leave is not None and leave.is_half_day and record is not None and record.check_in_at is not None
                if not worked_half:
                    tally.half.append(day)
        day += timedelta(days=1)
    return out


def _booked(db: Session, org_id: uuid.UUID, user_id: uuid.UUID, year: int, month: int) -> AttendanceDeduction | None:
    return db.scalar(select(AttendanceDeduction).where(
        AttendanceDeduction.org_id == org_id, AttendanceDeduction.user_id == user_id,
        AttendanceDeduction.year == year, AttendanceDeduction.month == month,
    ))


def release(db: Session, org_id: uuid.UUID, employee: User, year: int, month: int, *, actor: User) -> None:
    """Give back the leave the last booking took, keeping the row."""
    booked = _booked(db, org_id, employee.id, year, month)
    if booked is None or booked.from_leave_milli_days <= 0 or booked.leave_type_id is None or booked.leave_year is None:
        return
    leave_type = db.get(LeaveType, booked.leave_type_id)
    if leave_type is not None:
        leave_svc.adjust_balance(
            db, org_id=org_id, user_id=employee.id, leave_type=leave_type, year=booked.leave_year,
            delta_milli_days=booked.from_leave_milli_days,
            reason=f"Attendance deduction {month:02d}/{year} recomputed", actor=actor,
        )
    booked.from_leave_milli_days = 0
    db.flush()


def book(
    db: Session, org: Organization, employee: User, year: int, month: int, tally: Tally | None, *, actor: User,
) -> AttendanceDeduction | None:
    """Book this month's deduction for one person, after :func:`release`. Returns the row, or None when off."""
    booked = _booked(db, org.id, employee.id, year, month)
    rule = policy(db, org.id)
    if rule is None or tally is None:
        if booked is not None:
            db.delete(booked)
            db.flush()
        return None

    drawable, lop = tally.split(rule.missing_punch_as)
    taken = 0
    leave_year = None
    leave_type = db.get(LeaveType, rule.half_day_leave_type_id) if rule.half_day_leave_type_id else None
    if drawable > 0 and leave_type is not None and leave_type.is_active and not leave_type.is_comp_off:
        last = date(year, month, calendar.monthrange(year, month)[1])
        view = leave_svc.balance_view(db, user=employee, leave_type=leave_type, on=last,
                                      resolved=leave_svc.resolve_settings(db, org.id))
        leave_year = view.year
        taken = min(drawable, max(view.available_milli_days, 0))
        if taken > 0:
            leave_svc.adjust_balance(
                db, org_id=org.id, user_id=employee.id, leave_type=leave_type, year=leave_year,
                delta_milli_days=-taken,
                reason=f"Attendance deduction {month:02d}/{year}: half day / missing check-out", actor=actor,
            )

    if booked is None:
        booked = AttendanceDeduction(org_id=org.id, user_id=employee.id, year=year, month=month)
        db.add(booked)
    booked.absent_days = len(tally.absent)
    booked.half_days = len(tally.half)
    booked.missing_punch_days = len(tally.missing)
    booked.penalty_milli_days = drawable + lop
    booked.leave_type_id = leave_type.id if leave_type is not None else None
    booked.leave_year = leave_year
    booked.from_leave_milli_days = taken
    booked.lop_milli_days = drawable - taken + lop
    db.flush()
    return booked


def release_month(db: Session, org_id: uuid.UUID, year: int, month: int, *, actor: User) -> None:
    """A cancelled payroll gives back every attendance deduction it booked for the month."""
    for booked in db.scalars(select(AttendanceDeduction).where(
        AttendanceDeduction.org_id == org_id, AttendanceDeduction.year == year, AttendanceDeduction.month == month,
    )).all():
        employee = db.get(User, booked.user_id)
        if employee is not None:
            release(db, org_id, employee, year, month, actor=actor)
        db.delete(booked)
    db.flush()
