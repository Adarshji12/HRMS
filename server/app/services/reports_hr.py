"""HR head reports: employee list, headcount, attendance summary, joiners, exits, probation.

Only reports that ``report_builder.py`` does not already have — late/early,
regularization, leave balance, leave applications, holiday utilization and
onboarding status live there and are not repeated.

Attendance here is the HRMS attendance module's daily record (the status the
nightly job decided), never desktop-agent activity.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    AttendanceRecord,
    Department,
    Designation,
    EmployeeProfile,
    OffboardingFnf,
    OffboardingRequest,
    Organization,
    User,
)
from app.services.report_builder import Column, Filters, Report


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _title(code: str | None) -> str:
    return (code or "").replace("_", " ").title()


def _lookup(db: Session, model, org_id: uuid.UUID) -> dict[uuid.UUID, str]:
    return {r[0]: r[1] for r in db.execute(select(model.id, model.name).where(model.org_id == org_id))}


class _Ctx:
    """Name / department / designation / profile lookups shared by the employee-shaped reports."""

    def __init__(self, db: Session, f: Filters) -> None:
        self.all = {u.id: u for u in db.scalars(select(User).where(User.org_id == f.org_id)).all()}
        self.depts = _lookup(db, Department, f.org_id)
        self.desigs = _lookup(db, Designation, f.org_id)
        self.profiles = {p.user_id: p for p in db.scalars(
            select(EmployeeProfile).where(EmployeeProfile.org_id == f.org_id)).all()}
        self.scope = None if f.scope is None else set(f.scope)

    def in_scope(self, uid: uuid.UUID) -> bool:
        return self.scope is None or uid in self.scope

    def name(self, uid: uuid.UUID | None) -> str:
        u = self.all.get(uid) if uid else None
        return u.full_name if u else ""

    def base(self, u: User) -> dict:
        prof = self.profiles.get(u.id)
        return {
            "employee_code": u.employee_code or "",
            "employee": u.full_name,
            "department": self.depts.get(u.department_id, "") if u.department_id else "",
            "designation": self.desigs.get(u.designation_id, "") if u.designation_id else "",
            "branch": (prof.work_location or "") if prof else "",
            "manager": self.name(u.manager_id),
        }


def _status(u: User) -> str:
    return {"pending_setup": "Pre-joining"}.get(u.status, _title(u.status))


_BASE_COLUMNS = [
    Column("employee_code", "Code"), Column("employee", "Employee"),
    Column("department", "Department"), Column("designation", "Designation"),
    Column("branch", "Branch / location"), Column("manager", "Reports to"),
]


# --------------------------------------------------------------------------- #
# Reports
# --------------------------------------------------------------------------- #


_EMPLOYEE_COLUMNS = [
    *_BASE_COLUMNS,
    Column("email", "Email"), Column("phone", "Phone"),
    Column("employment_type", "Employment type"),
    Column("joined_on", "Joined", "date"), Column("status", "Status"),
]


def hr_employee_list_report(db: Session, f: Filters) -> Report:
    ctx = _Ctx(db, f)
    rows = []
    for u in sorted(ctx.all.values(), key=lambda u: u.full_name.lower()):
        if not ctx.in_scope(u.id):
            continue
        prof = ctx.profiles.get(u.id)
        rows.append({
            **ctx.base(u), "email": u.email, "phone": u.phone or "",
            "employment_type": _title(prof.employment_type) if prof else "",
            "joined_on": u.joined_on.isoformat() if u.joined_on else None,
            "status": _status(u),
        })
    return Report(
        "hr_employee_list", "Employee List",
        "Every employee as of today, with department, designation, location and "
        "manager. A current-state snapshot: the date range is not applied.",
        _EMPLOYEE_COLUMNS, rows,
    )


_HEADCOUNT_COLUMNS = [
    Column("department", "Department"), Column("active", "Active", "number"),
    Column("pre_joining", "Pre-joining", "number"), Column("inactive", "Inactive", "number"),
    Column("total", "Total", "number"),
]


def hr_headcount_report(db: Session, f: Filters) -> Report:
    ctx = _Ctx(db, f)
    agg: dict[str, dict] = {}
    for u in ctx.all.values():
        if not ctx.in_scope(u.id):
            continue
        dept = ctx.depts.get(u.department_id, "") if u.department_id else ""
        row = agg.setdefault(dept or "Unassigned", {"active": 0, "pre_joining": 0, "inactive": 0})
        bucket = {"active": "active", "pending_setup": "pre_joining"}.get(u.status, "inactive")
        row[bucket] += 1
    rows = [{"department": d, **c, "total": sum(c.values())}
            for d, c in sorted(agg.items(), key=lambda kv: (kv[0] == "Unassigned", kv[0].lower()))]
    keys = ("active", "pre_joining", "inactive", "total")
    return Report(
        "hr_headcount", "Headcount by Department",
        "Employees per department by lifecycle status, as of today. A current-state "
        "snapshot: the date range is not applied.",
        _HEADCOUNT_COLUMNS, rows, {k: sum(r[k] for r in rows) for k in keys},
    )


_ATTENDANCE_COLUMNS = [
    Column("employee_code", "Code"), Column("employee", "Employee"),
    Column("department", "Department"),
    Column("present", "Present", "number"), Column("half_day", "Half day", "number"),
    Column("absent", "Absent", "number"), Column("on_leave", "On leave", "number"),
    Column("holiday", "Holiday", "number"), Column("weekly_off", "Weekly off", "number"),
    Column("late", "Late days", "number"), Column("missing_punch", "Missing punch", "number"),
    Column("worked", "Worked", "duration"),
]

_DAY_KEYS = ("present", "half_day", "absent", "on_leave", "holiday", "weekly_off")


def hr_attendance_summary_report(db: Session, f: Filters) -> Report:
    """Per-employee day counts from the daily attendance records in the window.

    Late days are computed against the shift in force each day, the same way the
    Late/Early log does, rather than read from a stored flag.
    """
    from app.services import attendance as att

    ctx = _Ctx(db, f)
    users = [u for u in ctx.all.values() if ctx.in_scope(u.id)]
    ids = [u.id for u in users]
    rows = []
    if ids:
        org = db.get(Organization, f.org_id)
        resolver = att.ShiftResolver(db, f.org_id, ids)
        leave = att.approved_leave_sessions(db, f.org_id, ids, f.start, f.end)
        per: dict[uuid.UUID, dict] = {}
        for rec in db.scalars(select(AttendanceRecord).where(
                AttendanceRecord.org_id == f.org_id, AttendanceRecord.user_id.in_(ids),
                AttendanceRecord.date >= f.start, AttendanceRecord.date <= f.end)).all():
            c = per.setdefault(rec.user_id, {**{k: 0 for k in _DAY_KEYS},
                                             "late": 0, "missing_punch": 0, "worked": 0})
            if rec.status in _DAY_KEYS:
                c[rec.status] += 1
            c["worked"] += (rec.worked_minutes or 0) * 60
            view = att.day_out(rec, org, resolver.shift_for(rec.user_id, rec.date),
                               leave_sessions=leave.get((rec.user_id, rec.date), frozenset()))
            c["late"] += 1 if view.is_late else 0
            c["missing_punch"] += 1 if view.is_missing_punch else 0
        for u in sorted(users, key=lambda u: u.full_name.lower()):
            if u.id not in per:
                continue
            b = ctx.base(u)
            rows.append({"employee_code": b["employee_code"], "employee": b["employee"],
                         "department": b["department"], **per[u.id]})
    keys = (*_DAY_KEYS, "late", "missing_punch", "worked")
    return Report(
        "hr_attendance_summary", "Monthly Attendance Summary",
        "Days present, absent, on leave, holiday and weekly off per employee in the "
        "window, from the daily attendance records, with late days and worked hours.",
        _ATTENDANCE_COLUMNS, rows, {k: sum(r[k] for r in rows) for k in keys},
    )


_JOINER_COLUMNS = [
    Column("joined_on", "Joined", "date"), *_BASE_COLUMNS,
    Column("employment_type", "Employment type"),
    Column("probation_end_on", "Probation ends", "date"),
    Column("confirmation", "Confirmation"), Column("status", "Status"),
]


def hr_new_joiners_report(db: Session, f: Filters) -> Report:
    ctx = _Ctx(db, f)
    rows = []
    for u in ctx.all.values():
        if not ctx.in_scope(u.id) or u.joined_on is None or not (f.start <= u.joined_on <= f.end):
            continue
        prof = ctx.profiles.get(u.id)
        rows.append({
            "joined_on": u.joined_on.isoformat(), **ctx.base(u),
            "employment_type": _title(prof.employment_type) if prof else "",
            "probation_end_on": prof.probation_end_on.isoformat() if prof and prof.probation_end_on else None,
            "confirmation": _title(prof.confirmation_status) if prof else "",
            "status": _status(u),
        })
    rows.sort(key=lambda r: (r["joined_on"], r["employee"]))
    return Report(
        "hr_new_joiners", "New Joiners",
        "Employees whose joining date falls in the window.",
        _JOINER_COLUMNS, rows,
    )


_EXIT_COLUMNS = [
    *_BASE_COLUMNS[:4],
    Column("reason", "Reason"), Column("notice_date", "Notice", "date"),
    Column("last_working_day", "Last working day", "date"), Column("status", "Exit status"),
    Column("fnf_status", "F&F status"), Column("fnf_net", "F&F net payable", "money"),
]


def hr_exits_report(db: Session, f: Filters) -> Report:
    """Exits whose last working day (or notice date, while that is unset) falls in the window."""
    ctx = _Ctx(db, f)
    fnfs = {x.request_id: x for x in db.scalars(
        select(OffboardingFnf).where(OffboardingFnf.org_id == f.org_id)).all()}
    rows = []
    for req in db.scalars(select(OffboardingRequest).where(
            OffboardingRequest.org_id == f.org_id,
            OffboardingRequest.status != "cancelled")).all():
        day = req.last_working_day or req.notice_date
        if not ctx.in_scope(req.user_id) or not (f.start <= day <= f.end):
            continue
        u = ctx.all.get(req.user_id)
        base = ctx.base(u) if u else {c.key: "" for c in _BASE_COLUMNS}
        fnf = fnfs.get(req.id)
        rows.append({
            **{c.key: base[c.key] for c in _BASE_COLUMNS[:4]},
            "reason": _title(req.reason), "notice_date": req.notice_date.isoformat(),
            "last_working_day": req.last_working_day.isoformat() if req.last_working_day else None,
            "status": _title(req.status),
            "fnf_status": _title(fnf.status) if fnf else "Not started",
            "fnf_net": fnf.net_payable_paise if fnf else 0,
        })
    rows.sort(key=lambda r: (r["last_working_day"] or r["notice_date"], r["employee"]))
    return Report(
        "hr_exits", "Exits",
        "Resignations, terminations and contract ends whose last working day (or "
        "notice date, if no last day is set yet) falls in the window. Cancelled "
        "exits are excluded.",
        _EXIT_COLUMNS, rows, {"fnf_net": sum(r["fnf_net"] for r in rows)},
    )


_PROBATION_COLUMNS = [
    *_BASE_COLUMNS, Column("joined_on", "Joined", "date"),
    Column("probation_end_on", "Probation ends", "date"),
    Column("confirmation", "Confirmation"), Column("confirmed_on", "Confirmed on", "date"),
]


def hr_probation_report(db: Session, f: Filters) -> Report:
    ctx = _Ctx(db, f)
    rows = []
    for prof in ctx.profiles.values():
        end = prof.probation_end_on
        u = ctx.all.get(prof.user_id)
        if u is None or end is None or not ctx.in_scope(u.id) or not (f.start <= end <= f.end):
            continue
        rows.append({
            **ctx.base(u), "joined_on": u.joined_on.isoformat() if u.joined_on else None,
            "probation_end_on": end.isoformat(), "confirmation": _title(prof.confirmation_status),
            "confirmed_on": prof.confirmed_on.isoformat() if prof.confirmed_on else None,
        })
    rows.sort(key=lambda r: (r["probation_end_on"], r["employee"]))
    return Report(
        "hr_probation", "Probation Due",
        "Employees whose probation ends in the window, and where their confirmation stands.",
        _PROBATION_COLUMNS, rows,
    )


CATALOGUE = [
    {"key": "hr_employee_list", "title": "Employee List", "group": "Employees"},
    {"key": "hr_headcount", "title": "Headcount by Department", "group": "Employees"},
    {"key": "hr_new_joiners", "title": "New Joiners", "group": "Employees"},
    {"key": "hr_probation", "title": "Probation Due", "group": "Employees"},
    {"key": "hr_exits", "title": "Exits", "group": "Employees"},
    {"key": "hr_attendance_summary", "title": "Monthly Attendance Summary", "group": "Attendance"},
]

BUILDERS = {
    "hr_employee_list": hr_employee_list_report,
    "hr_headcount": hr_headcount_report,
    "hr_new_joiners": hr_new_joiners_report,
    "hr_probation": hr_probation_report,
    "hr_exits": hr_exits_report,
    "hr_attendance_summary": hr_attendance_summary_report,
}
