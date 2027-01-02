"""Timesheet derivation.

Worked minutes come from two sources that are added, never merged:

* **Tracked** — ``ActivitySegment.duration_s``, what the agent actually saw.
* **Entered** — ``TimeEntry.minutes``, typed in for work the agent could not
  see (a client meeting, a site visit, a phone call).

They are reported separately as well as summed, because "8h, of which 2h was
typed in by hand" is a materially different claim from "8h tracked", and a
manager approving payroll needs to see which they are signing.

Overtime is computed against the employee's ``WorkSchedule``, per day. Summing
a week and comparing to 40h would hide the case that matters: four normal days
and one fourteen-hour Thursday.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone

from fastapi import Request
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models import (
    ActivitySegment,
    AttendanceSettings,
    ApprovalStatus,
    Organization,
    TimeEntry,
    TimesheetApproval,
    User,
    WorkSchedule,
)
from app.services import reports
from app.services import workflow

PeriodType = str  # "daily" | "weekly" | "monthly"


# --------------------------------------------------------------------------- #
# Period arithmetic
# --------------------------------------------------------------------------- #


def period_bounds(day: date, period_type: PeriodType) -> tuple[date, date]:
    """Inclusive [start, end] for the period containing ``day``.

    Weeks start Monday — ISO, and what every Indian and European payroll
    expects. If a customer needs Sunday starts this is the one place to change.
    """
    if period_type == "daily":
        return day, day
    if period_type == "monthly":
        start = day.replace(day=1)
        next_month = (start + timedelta(days=32)).replace(day=1)
        return start, next_month - timedelta(days=1)
    start = day - timedelta(days=day.weekday())
    return start, start + timedelta(days=6)


def iter_days(start: date, end: date):
    current = start
    while current <= end:
        yield current
        current += timedelta(days=1)


# --------------------------------------------------------------------------- #
# Derivation
# --------------------------------------------------------------------------- #


@dataclass
class DayRow:
    day: date
    tracked_minutes: int = 0
    entered_minutes: int = 0
    active_minutes: int = 0
    idle_minutes: int = 0
    billable_minutes: int = 0
    expected_minutes: int = 0
    # The company's overtime policy (Settings → Attendance → Overtime). The defaults are the
    # behaviour from before there was one.
    ot_enabled: bool = True
    ot_min_minutes: int = 0
    ot_on_off_days: bool = True
    #: Minutes the counted overtime is rounded down to (0 = every minute).
    ot_round_minutes: int = 0
    is_working_day: bool = True
    first_activity: datetime | None = None
    last_activity: datetime | None = None

    @property
    def worked_minutes(self) -> int:
        return self.tracked_minutes + self.entered_minutes

    def _rounded(self, minutes: int) -> int:
        step = self.ot_round_minutes
        return minutes - (minutes % step) if step > 0 else minutes

    @property
    def overtime_minutes(self) -> int:
        # Only on a day the employee was expected to work; a Saturday shift is
        # counted whole rather than measured against a zero expectation.
        if not self.ot_enabled:
            return 0
        if not self.is_working_day:
            return self._rounded(self.worked_minutes) if self.ot_on_off_days else 0
        extra = max(0, self.worked_minutes - self.expected_minutes)
        return self._rounded(extra) if extra >= self.ot_min_minutes else 0

    @property
    def shortfall_minutes(self) -> int:
        if not self.is_working_day:
            return 0
        return max(0, self.expected_minutes - self.worked_minutes)

    def as_dict(self) -> dict:
        return {
            "date": self.day.isoformat(),
            "weekday": self.day.strftime("%a"),
            "is_working_day": self.is_working_day,
            "tracked_minutes": self.tracked_minutes,
            "entered_minutes": self.entered_minutes,
            "worked_minutes": self.worked_minutes,
            "active_minutes": self.active_minutes,
            "idle_minutes": self.idle_minutes,
            "billable_minutes": self.billable_minutes,
            "non_billable_minutes": max(0, self.worked_minutes - self.billable_minutes),
            "expected_minutes": self.expected_minutes,
            "overtime_minutes": self.overtime_minutes,
            "shortfall_minutes": self.shortfall_minutes,
            "first_activity": self.first_activity.isoformat() if self.first_activity else None,
            "last_activity": self.last_activity.isoformat() if self.last_activity else None,
        }


@dataclass
class Timesheet:
    user_id: uuid.UUID
    full_name: str
    email: str
    period_type: PeriodType
    period_start: date
    period_end: date
    timezone: str
    days: list[DayRow] = field(default_factory=list)
    approval: TimesheetApproval | None = None

    def _sum(self, attr: str) -> int:
        return sum(getattr(d, attr) for d in self.days)

    def as_dict(self) -> dict:
        approval = self.approval
        return {
            "user_id": str(self.user_id),
            "full_name": self.full_name,
            "email": self.email,
            "period_type": self.period_type,
            "period_start": self.period_start.isoformat(),
            "period_end": self.period_end.isoformat(),
            "timezone": self.timezone,
            "days": [d.as_dict() for d in self.days],
            "totals": {
                "tracked_minutes": self._sum("tracked_minutes"),
                "entered_minutes": self._sum("entered_minutes"),
                "worked_minutes": self._sum("worked_minutes"),
                "active_minutes": self._sum("active_minutes"),
                "idle_minutes": self._sum("idle_minutes"),
                "billable_minutes": self._sum("billable_minutes"),
                "non_billable_minutes": max(
                    0, self._sum("worked_minutes") - self._sum("billable_minutes")
                ),
                "expected_minutes": self._sum("expected_minutes"),
                "overtime_minutes": self._sum("overtime_minutes"),
                "shortfall_minutes": self._sum("shortfall_minutes"),
                "days_worked": sum(1 for d in self.days if d.worked_minutes > 0),
                "working_days": sum(1 for d in self.days if d.is_working_day),
            },
            "approval": {
                "id": str(approval.id),
                "status": approval.status,
                "submitted_at": approval.submitted_at.isoformat() if approval.submitted_at else None,
                "reviewed_at": approval.reviewed_at.isoformat() if approval.reviewed_at else None,
                "note": approval.note,
                "approved_worked_minutes": approval.approved_worked_minutes,
                "approved_overtime_minutes": approval.approved_overtime_minutes,
            }
            if approval
            else {"status": ApprovalStatus.DRAFT.value},
        }


def _schedule_for(db: Session, user: User) -> WorkSchedule | None:
    if user.schedule_id:
        schedule = db.get(WorkSchedule, user.schedule_id)
        if schedule is not None:
            return schedule
    return db.scalar(
        select(WorkSchedule).where(
            WorkSchedule.org_id == user.org_id, WorkSchedule.is_default.is_(True)
        )
    )


def build(
    db: Session,
    user: User,
    period_start: date,
    period_end: date,
    period_type: PeriodType,
    org_timezone: str,
) -> Timesheet:
    """One person's sheet for the period. See ``build_many`` for a whole team."""
    return build_many(db, [user], period_start, period_end, period_type, org_timezone)[user.id]


def _chunks(items: list, size: int = 500):
    for i in range(0, len(items), size):
        yield items[i:i + size]


def build_many(
    db: Session,
    users: list[User],
    period_start: date,
    period_end: date,
    period_type: PeriodType,
    org_timezone: str,
) -> dict[uuid.UUID, Timesheet]:
    """Every listed person's sheet for the same period, keyed by user id.

    The same figures as building each sheet on its own, at four queries for the
    whole list instead of four per person: a team of six hundred used to cost
    some 2,400 round trips and seconds of waiting on the Team view and on the
    timesheet reports.
    """
    if not users:
        return {}
    ids = [u.id for u in users]
    org_id = users[0].org_id

    # Schedules: the default once, a person's own through the identity map.
    default_schedule = db.scalar(
        select(WorkSchedule).where(WorkSchedule.org_id == org_id, WorkSchedule.is_default.is_(True))
    )
    own_ids = {u.schedule_id for u in users if u.schedule_id}
    own = {w.id: w for w in db.scalars(select(WorkSchedule).where(WorkSchedule.id.in_(own_ids)))} if own_ids else {}
    policy = db.get(AttendanceSettings, org_id)

    # Each person's window in their own timezone; one query spans the widest.
    windows: dict[uuid.UUID, tuple] = {}
    for u in users:
        tz_name = u.timezone or org_timezone
        windows[u.id] = (tz_name, reports.tz_for(tz_name), *reports.range_bounds(period_start, period_end, tz_name))
    lo = min(w[2] for w in windows.values())
    hi = max(w[3] for w in windows.values())

    segments: dict[uuid.UUID, list] = {}
    for chunk in _chunks(ids):
        for user_id, started_at, ended_at, duration_s, active_s, idle_s, is_billable in db.execute(
            select(
                ActivitySegment.user_id, ActivitySegment.started_at, ActivitySegment.ended_at,
                ActivitySegment.duration_s, ActivitySegment.active_s, ActivitySegment.idle_s,
                ActivitySegment.is_billable,
            ).where(
                ActivitySegment.user_id.in_(chunk),
                ActivitySegment.started_at >= lo,
                ActivitySegment.started_at < hi,
            )
        ):
            segments.setdefault(user_id, []).append((started_at, ended_at, duration_s, active_s, idle_s, is_billable))

    entries: dict[uuid.UUID, list] = {}
    approvals: dict[uuid.UUID, TimesheetApproval] = {}
    for chunk in _chunks(ids):
        for user_id, entry_date, minutes, billable in db.execute(
            select(
                TimeEntry.user_id,
                TimeEntry.entry_date,
                func.coalesce(func.sum(TimeEntry.minutes), 0),
                func.coalesce(
                    func.sum(case((TimeEntry.is_billable.is_(True), TimeEntry.minutes), else_=0)),
                    0,
                ),
            )
            .where(
                TimeEntry.user_id.in_(chunk),
                TimeEntry.entry_date >= period_start,
                TimeEntry.entry_date <= period_end,
            )
            .group_by(TimeEntry.user_id, TimeEntry.entry_date)
        ):
            entries.setdefault(user_id, []).append((entry_date, minutes, billable))
        for approval in db.scalars(
            select(TimesheetApproval).where(
                TimesheetApproval.user_id.in_(chunk),
                TimesheetApproval.period_start == period_start,
                TimesheetApproval.period_type == period_type,
            )
        ):
            approvals.setdefault(approval.user_id, approval)

    out: dict[uuid.UUID, Timesheet] = {}
    for user in users:
        tz_name, tz, range_start, range_end = windows[user.id]
        schedule = own.get(user.schedule_id) if user.schedule_id else None
        if schedule is None:
            schedule = default_schedule

        sheet = Timesheet(
            user_id=user.id,
            full_name=user.full_name,
            email=user.email,
            period_type=period_type,
            period_start=period_start,
            period_end=period_end,
            timezone=tz_name,
        )

        rows: dict[date, DayRow] = {}
        for day in iter_days(period_start, period_end):
            is_working = schedule.works_on(day.weekday()) if schedule else day.weekday() < 5
            rows[day] = DayRow(
                day=day,
                is_working_day=is_working,
                ot_enabled=policy.overtime_enabled if policy else True,
                ot_min_minutes=policy.overtime_min_minutes if policy else 0,
                ot_on_off_days=(policy.overtime_on_off_days and (policy.overtime_mult_off_x100 > 0 or policy.overtime_mult_holiday_x100 > 0)) if policy else True,
                ot_round_minutes=policy.overtime_round_minutes if policy else 0,
                expected_minutes=(schedule.expected_minutes if schedule and is_working else 0)
                or (480 if is_working and schedule is None else 0),
            )

        # Tracked time, bucketed per calendar day in the employee's own timezone,
        # in Python: a SQL date_trunc at a timezone is Postgres-only and this has
        # to run on the SQLite dev database too.
        sums: dict[date, list] = {}
        for started_at, ended_at, duration_s, active_s, idle_s, is_billable in segments.get(user.id, ()):
            aware = started_at if started_at.tzinfo else started_at.replace(tzinfo=timezone.utc)
            if not (range_start <= aware < range_end):
                continue
            day = aware.astimezone(tz).date()
            if day not in rows:
                continue
            acc = sums.setdefault(day, [0, 0, 0, None, None, 0])
            acc[0] += int(duration_s or 0)
            acc[1] += int(active_s or 0)
            acc[2] += int(idle_s or 0)
            if acc[3] is None or started_at < acc[3]:
                acc[3] = started_at
            if ended_at is not None and (acc[4] is None or ended_at > acc[4]):
                acc[4] = ended_at
            if is_billable:
                acc[5] += int(duration_s or 0)
        for day, row in rows.items():
            acc = sums.get(day, [0, 0, 0, None, None, 0])
            row.tracked_minutes = round(acc[0] / 60)
            row.active_minutes = round(acc[1] / 60)
            row.idle_minutes = round(acc[2] / 60)
            row.first_activity = acc[3]
            row.last_activity = acc[4]
            row.billable_minutes = round(acc[5] / 60)

        # Manual entries, keyed on entry_date.
        for entry_date, minutes, billable in entries.get(user.id, ()):
            row = rows.get(entry_date)
            if row is not None:
                row.entered_minutes += int(minutes)
                row.billable_minutes += int(billable)

        sheet.days = [rows[day] for day in sorted(rows)]
        sheet.approval = approvals.get(user.id)
        out[user.id] = sheet
    return out


def org_timezone(db: Session, org_id: uuid.UUID) -> str:
    org = db.get(Organization, org_id)
    return org.timezone if org else "UTC"


def get_or_create_approval(
    db: Session,
    user: User,
    period_start: date,
    period_end: date,
    period_type: PeriodType,
) -> TimesheetApproval:
    approval = db.scalar(
        select(TimesheetApproval).where(
            TimesheetApproval.user_id == user.id,
            TimesheetApproval.period_start == period_start,
            TimesheetApproval.period_type == period_type,
        )
    )
    if approval is None:
        approval = TimesheetApproval(
            org_id=user.org_id,
            user_id=user.id,
            period_type=period_type,
            period_start=period_start,
            period_end=period_end,
        )
        db.add(approval)
        db.flush()
    return approval


def decide(
    db: Session,
    *,
    viewer: User,
    target: User,
    period_start: date,
    period_end: date,
    period_type: PeriodType,
    approve: bool,
    note: str | None,
    tz_name: str,
    request: Request | None = None,
) -> TimesheetApproval:
    """Sign off a period, or return it for changes. Does not commit.

    **This used to live in the router**, which is why it was the one approval
    flow with no already-decided guard: there was nowhere the rule was written
    down to be compared against the other five. It is now
    ``services.workflow``'s, declared in ``workflow.TIMESHEET``.

    Approval freezes the totals. That is deliberately duplicated from the
    derived figures: this is the number payroll was run against, and it must not
    move when a segment is later corrected or a retention job deletes old
    activity.
    """
    def freeze() -> None:
        sheet = build(db, target, period_start, period_end, period_type, tz_name)
        totals = sheet.as_dict()["totals"]
        approval.approved_worked_minutes = totals["worked_minutes"]
        approval.approved_billable_minutes = totals["billable_minutes"]
        approval.approved_overtime_minutes = totals["overtime_minutes"]

    approval = get_or_create_approval(db, target, period_start, period_end, period_type)
    workflow.decide(
        db, policy=workflow.TIMESHEET, record=approval, reviewer=viewer,
        approve=approve, note=note, request=request, on_approve=freeze,
        detail={"period": f"{period_start}..{period_end}",
                "worked_minutes": approval.approved_worked_minutes},
    )
    return approval
