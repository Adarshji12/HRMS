"""HR head reports, called straight on the builders."""

from __future__ import annotations

import uuid
from datetime import date, datetime, time, timezone

from app.db.session import SessionLocal
from app.models import (
    AttendanceRecord,
    Department,
    Designation,
    EmployeeProfile,
    OffboardingRequest,
    User,
)
from app.services import report_builder as rb
from app.services import reports_hr as rh
from app.services.report_builder import Filters


def _seed(tenant):
    with SessionLocal() as db:
        dept = Department(id=uuid.uuid4(), org_id=tenant.id, name="Engineering")
        desig = Designation(id=uuid.uuid4(), org_id=tenant.id, name="Developer")
        db.add_all([dept, desig])
        db.flush()
        staff = db.get(User, tenant.employee.id)
        staff.department_id = dept.id
        staff.designation_id = desig.id
        staff.manager_id = tenant.owner.id
        staff.employee_code = "E001"
        staff.joined_on = date(2026, 11, 3)
        owner = db.get(User, tenant.owner.id)
        owner.joined_on = date(2020, 1, 1)
        db.add(EmployeeProfile(user_id=staff.id, org_id=tenant.id, work_location="Pune",
                               employment_type="full_time", probation_end_on=date(2026, 12, 15),
                               confirmation_status="probation"))
        for d, status, cin in ((date(2026, 11, 3), "present", time(3, 30)),
                               (date(2026, 11, 4), "present", time(3, 30)),
                               (date(2026, 11, 5), "absent", None),
                               (date(2026, 11, 6), "on_leave", None),
                               (date(2026, 11, 8), "weekly_off", None)):
            db.add(AttendanceRecord(
                org_id=tenant.id, user_id=staff.id, date=d, status=status,
                check_in_at=datetime.combine(d, cin, tzinfo=timezone.utc) if cin else None,
                check_out_at=datetime.combine(d, time(12, 30), tzinfo=timezone.utc) if cin else None,
                worked_minutes=540 if cin else 0,
            ))
        db.add(OffboardingRequest(org_id=tenant.id, user_id=owner.id, reason="resignation",
                                  notice_date=date(2026, 11, 1), last_working_day=date(2026, 11, 30),
                                  status="initiated"))
        db.commit()


def _f(tenant, scope=None, start=date(2026, 11, 1), end=date(2026, 11, 30)):
    return Filters(org_id=tenant.id, start=start, end=end, tz_name="Asia/Kolkata", scope=scope)


def test_catalogue_lines_up_and_does_not_duplicate_the_engine():
    assert [c["key"] for c in rh.CATALOGUE] == list(rh.BUILDERS)
    assert all(k.startswith("hr_") for k in rh.BUILDERS)
    # The engine's own HR reports (late/early, leave, onboarding ...) are not repeated here.
    built_in = {c["key"] for c in rb.CATALOGUE if not c["key"].startswith(("hr_", "payroll_"))}
    assert not built_in & set(rh.BUILDERS)
    assert {"late_early", "leave_balance", "onboarding_status"} <= built_in


def test_every_builder_runs(tenants):
    acme, _ = tenants
    with SessionLocal() as db:
        for key, fn in rh.BUILDERS.items():
            rep = fn(db, _f(acme))
            assert rep.key == key
            rep.as_dict()


def test_employee_list_and_headcount(tenants):
    acme, globex = tenants
    _seed(acme)
    with SessionLocal() as db:
        emp = rh.hr_employee_list_report(db, _f(acme))
        by = {r["employee"]: r for r in emp.rows}
        assert set(by) == {acme.owner.full_name, acme.employee.full_name}
        staff = by[acme.employee.full_name]
        assert staff["department"] == "Engineering" and staff["designation"] == "Developer"
        assert staff["branch"] == "Pune" and staff["manager"] == acme.owner.full_name
        assert staff["employment_type"] == "Full Time" and staff["status"] == "Active"
        assert staff["employee_code"] == "E001"

        scoped = rh.hr_employee_list_report(db, _f(acme, scope=[acme.employee.id]))
        assert [r["employee"] for r in scoped.rows] == [acme.employee.full_name]

        head = rh.hr_headcount_report(db, _f(acme))
        assert {r["department"]: r["total"] for r in head.rows} == {"Engineering": 1, "Unassigned": 1}
        assert head.totals["active"] == 2
        assert len(rh.hr_employee_list_report(db, _f(globex)).rows) == 2  # globex's own two only


def test_attendance_summary_counts_daily_records(tenants):
    acme, _ = tenants
    _seed(acme)
    with SessionLocal() as db:
        rep = rh.hr_attendance_summary_report(db, _f(acme))
        row, = rep.rows
        assert row["employee"] == acme.employee.full_name
        assert (row["present"], row["absent"], row["on_leave"], row["weekly_off"]) == (2, 1, 1, 1)
        assert row["worked"] == 2 * 540 * 60 and row["late"] == 0
        assert rh.hr_attendance_summary_report(db, _f(acme, scope=[acme.owner.id])).rows == []


def test_joiners_exits_and_probation(tenants):
    acme, _ = tenants
    _seed(acme)
    with SessionLocal() as db:
        joiners = rh.hr_new_joiners_report(db, _f(acme))
        assert [r["employee"] for r in joiners.rows] == [acme.employee.full_name]
        assert joiners.rows[0]["confirmation"] == "Probation"

        exits = rh.hr_exits_report(db, _f(acme))
        row, = exits.rows
        assert row["employee"] == acme.owner.full_name and row["reason"] == "Resignation"
        assert row["fnf_status"] == "Not started" and row["last_working_day"] == "2026-11-30"
        assert rh.hr_exits_report(db, _f(acme, start=date(2026, 12, 1), end=date(2026, 12, 31))).rows == []

        assert rh.hr_probation_report(db, _f(acme)).rows == []
        prob = rh.hr_probation_report(db, _f(acme, start=date(2026, 12, 1), end=date(2026, 12, 31)))
        assert [r["probation_end_on"] for r in prob.rows] == ["2026-12-15"]
