"""Payroll head reports: salary register, pay runs, components, statutory, loans.

Read-only projections over ``pay_runs`` / ``payslips`` / ``payslip_lines`` and
``loans`` / ``loan_instalments``. All money is already integer paise in those
tables, so nothing is converted here.

A pay run is *for* a month (``period_year`` / ``period_month``), so the payslip
reports include every run whose month overlaps the window. Cancelled runs are
left out — their payslips were never handed to anybody.
"""

from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Department,
    Loan,
    LoanInstalment,
    PayRun,
    Payslip,
    PayslipLine,
    User,
)
from app.services.report_builder import Column, Filters, Report


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _title(code: str | None) -> str:
    return (code or "").replace("_", " ").title()


def _people(db: Session, org_id: uuid.UUID) -> dict[uuid.UUID, User]:
    return {u.id: u for u in db.scalars(select(User).where(User.org_id == org_id)).all()}


def _departments(db: Session, org_id: uuid.UUID) -> dict[uuid.UUID, str]:
    return {r[0]: r[1] for r in db.execute(
        select(Department.id, Department.name).where(Department.org_id == org_id))}


def _month_key(d: date) -> int:
    return d.year * 100 + d.month


def _runs(db: Session, f: Filters) -> list[PayRun]:
    """Runs whose month overlaps the window, oldest first, cancelled excluded."""
    lo, hi = _month_key(f.start), _month_key(f.end)
    runs = db.scalars(
        select(PayRun).where(PayRun.org_id == f.org_id, PayRun.status != "cancelled")
        .order_by(PayRun.period_year, PayRun.period_month)
    ).all()
    return [r for r in runs if lo <= r.period_year * 100 + r.period_month <= hi]


def _payslips(db: Session, f: Filters, run_ids: list[uuid.UUID]) -> list[Payslip]:
    if not run_ids:
        return []
    stmt = select(Payslip).where(Payslip.org_id == f.org_id, Payslip.run_id.in_(run_ids))
    stmt = f.apply_user(stmt, Payslip.user_id)
    return list(db.scalars(stmt).all())


def _emp(people: dict, uid: uuid.UUID | None) -> tuple[str, str]:
    u = people.get(uid) if uid else None
    return (u.full_name if u else "", (u.employee_code or "") if u else "")


# --------------------------------------------------------------------------- #
# Reports
# --------------------------------------------------------------------------- #


_REGISTER_COLUMNS = [
    Column("period", "Month"), Column("employee_code", "Code"), Column("employee", "Employee"),
    Column("department", "Department"), Column("paid_days", "Paid days", "number"),
    Column("lop_days", "LOP days", "number"),
    Column("gross", "Gross", "money"), Column("deductions", "Deductions", "money"),
    Column("net", "Net pay", "money"), Column("employer", "Employer contribution", "money"),
    Column("status", "Run status"),
]


def payroll_salary_register_report(db: Session, f: Filters) -> Report:
    runs = {r.id: r for r in _runs(db, f)}
    people = _people(db, f.org_id)
    depts = _departments(db, f.org_id)
    rows = []
    for p in _payslips(db, f, list(runs)):
        run = runs[p.run_id]
        name, code = _emp(people, p.user_id)
        user = people.get(p.user_id)
        rows.append({
            "period": run.period_label, "employee_code": code, "employee": name,
            "department": depts.get(user.department_id, "") if user and user.department_id else "",
            "paid_days": p.payable_milli_days / 1000,
            "lop_days": round((p.lop_milli_days or 0) / 1000, 3),
            "gross": p.gross, "deductions": p.total_deductions, "net": p.net,
            "employer": p.employer_contributions, "status": _title(run.status),
        })
    rows.sort(key=lambda r: (r["period"], r["employee"]))
    totals = {k: sum(r[k] for r in rows) for k in ("gross", "deductions", "net", "employer")}
    return Report(
        "payroll_salary_register", "Salary Register",
        "One row per payslip in pay runs for months overlapping the window "
        "(cancelled runs excluded): gross, deductions and net pay as frozen on the payslip.",
        _REGISTER_COLUMNS, rows, totals,
    )


_RUN_COLUMNS = [
    Column("period", "Month"), Column("pay_date", "Pay date", "date"), Column("status", "Status"),
    Column("employees", "Employees", "number"), Column("gross", "Gross", "money"),
    Column("deductions", "Deductions", "money"), Column("net", "Net pay", "money"),
    Column("approved_by", "Approved by"), Column("paid_at", "Paid on", "date"),
    Column("payment_reference", "Payment ref"),
]


def payroll_run_summary_report(db: Session, f: Filters) -> Report:
    """Stored run totals for the whole company; recomputed from payslips for a scoped viewer."""
    runs = _runs(db, f)
    people = _people(db, f.org_id)
    scoped: dict[uuid.UUID, list[Payslip]] = {}
    if f.scope is not None:
        for p in _payslips(db, f, [r.id for r in runs]):
            scoped.setdefault(p.run_id, []).append(p)
    rows = []
    for run in runs:
        if f.scope is None:
            emp, gross, ded, net = run.employee_count, run.total_gross, run.total_deductions, run.total_net
        else:
            slips = scoped.get(run.id, [])
            if not slips:
                continue
            emp = len(slips)
            gross = sum(p.gross for p in slips)
            ded = sum(p.total_deductions for p in slips)
            net = sum(p.net for p in slips)
        rows.append({
            "period": run.period_label,
            "pay_date": run.pay_date.isoformat() if run.pay_date else None,
            "status": _title(run.status), "employees": emp,
            "gross": gross, "deductions": ded, "net": net,
            "approved_by": _emp(people, run.approved_by)[0],
            "paid_at": run.paid_at.date().isoformat() if run.paid_at else None,
            "payment_reference": run.payment_reference or "",
        })
    totals = {k: sum(r[k] for r in rows) for k in ("gross", "deductions", "net")}
    return Report(
        "payroll_run_summary", "Pay Run Summary",
        "Each pay run for a month overlapping the window, with its head count and "
        "totals. Cancelled runs are excluded.",
        _RUN_COLUMNS, rows, totals,
    )


_COMPONENT_COLUMNS = [
    Column("kind", "Type"), Column("code", "Code"), Column("component", "Component"),
    Column("employees", "Employees", "number"), Column("amount", "Amount", "money"),
]

_KIND_ORDER = {"earning": 0, "deduction": 1, "employer": 2}


def payroll_components_report(db: Session, f: Filters) -> Report:
    runs = _runs(db, f)
    slips = {p.id: p for p in _payslips(db, f, [r.id for r in runs])}
    agg: dict[tuple[str, str], dict] = {}
    if slips:
        for line in db.scalars(
            select(PayslipLine).where(PayslipLine.org_id == f.org_id,
                                      PayslipLine.payslip_id.in_(list(slips)))
        ).all():
            key = (line.kind, line.code)
            row = agg.setdefault(key, {"kind": line.kind, "code": line.code,
                                       "component": line.name, "users": set(), "amount": 0})
            row["users"].add(slips[line.payslip_id].user_id)
            row["amount"] += line.amount
    rows = [{
        "kind": {"employer": "Employer contribution"}.get(r["kind"], _title(r["kind"])),
        "code": r["code"], "component": r["component"],
        "employees": len(r["users"]), "amount": r["amount"],
    } for r in sorted(agg.values(), key=lambda r: (_KIND_ORDER.get(r["kind"], 9), r["code"]))]
    return Report(
        "payroll_components", "Component Summary",
        "Every earning, deduction and employer contribution paid in pay runs for "
        "months overlapping the window, summed across payslips.",
        _COMPONENT_COLUMNS, rows,
    )


_STAT_SOURCES = ("pf", "esi", "professional_tax", "lwf", "tds")
_STAT_COLUMNS = [
    Column("period", "Month"), Column("employee_code", "Code"), Column("employee", "Employee"),
    Column("gross", "Gross", "money"),
    Column("pf", "PF", "money"), Column("esi", "ESI", "money"),
    Column("professional_tax", "Professional tax", "money"), Column("lwf", "LWF", "money"),
    Column("tds", "TDS", "money"), Column("employer", "Employer contribution", "money"),
]


def payroll_statutory_report(db: Session, f: Filters) -> Report:
    runs = {r.id: r for r in _runs(db, f)}
    slips = {p.id: p for p in _payslips(db, f, list(runs))}
    people = _people(db, f.org_id)
    by_slip: dict[uuid.UUID, dict[str, int]] = {}
    if slips:
        for line in db.scalars(
            select(PayslipLine).where(PayslipLine.org_id == f.org_id,
                                      PayslipLine.payslip_id.in_(list(slips)),
                                      PayslipLine.kind == "deduction",
                                      PayslipLine.source.in_(_STAT_SOURCES))
        ).all():
            d = by_slip.setdefault(line.payslip_id, {})
            d[line.source] = d.get(line.source, 0) + line.amount
    rows = []
    for sid, p in slips.items():
        name, code = _emp(people, p.user_id)
        amounts = by_slip.get(sid, {})
        rows.append({
            "period": runs[p.run_id].period_label, "employee_code": code, "employee": name,
            "gross": p.gross, **{s: amounts.get(s, 0) for s in _STAT_SOURCES},
            "employer": p.employer_contributions,
        })
    rows.sort(key=lambda r: (r["period"], r["employee"]))
    keys = ("gross", *_STAT_SOURCES, "employer")
    return Report(
        "payroll_statutory", "Statutory Deductions",
        "PF, ESI, professional tax, LWF and TDS deducted per employee per month, for "
        "pay runs overlapping the window.",
        _STAT_COLUMNS, rows, {k: sum(r[k] for r in rows) for k in keys},
    )


_LOAN_COLUMNS = [
    Column("employee_code", "Code"), Column("employee", "Employee"), Column("loan_type", "Type"),
    Column("requested_on", "Requested", "date"), Column("requested", "Requested amount", "money"),
    Column("approved", "Approved amount", "money"), Column("disbursed_on", "Disbursed", "date"),
    Column("instalments", "Instalments", "number"), Column("paid_instalments", "Paid", "number"),
    Column("recovered", "Recovered", "money"), Column("outstanding", "Outstanding", "money"),
    Column("status", "Status"),
]


def payroll_loans_report(db: Session, f: Filters) -> Report:
    people = _people(db, f.org_id)
    stmt = select(Loan).where(Loan.org_id == f.org_id, Loan.requested_on >= f.start,
                              Loan.requested_on <= f.end).order_by(Loan.requested_on.desc())
    stmt = f.apply_user(stmt, Loan.user_id)
    loans = list(db.scalars(stmt).all())
    inst: dict[uuid.UUID, list[LoanInstalment]] = {}
    if loans:
        for i in db.scalars(select(LoanInstalment).where(
                LoanInstalment.org_id == f.org_id,
                LoanInstalment.loan_id.in_([l.id for l in loans]))).all():
            inst.setdefault(i.loan_id, []).append(i)
    rows = []
    for loan in loans:
        items = inst.get(loan.id, [])
        name, code = _emp(people, loan.user_id)
        rows.append({
            "employee_code": code, "employee": name, "loan_type": _title(loan.loan_type),
            "requested_on": loan.requested_on.isoformat(), "requested": loan.principal,
            "approved": loan.approved_principal or 0,
            "disbursed_on": loan.disbursed_on.isoformat() if loan.disbursed_on else None,
            "instalments": loan.instalment_count,
            "paid_instalments": sum(1 for i in items if i.status == "paid"),
            # Paid only: a waived instalment settles the schedule but recovered nothing.
            "recovered": sum(i.paid_amount or 0 for i in items if i.status == "paid"),
            "outstanding": sum(i.amount for i in items if i.status == "pending"),
            "status": _title(loan.status),
        })
    keys = ("requested", "approved", "recovered", "outstanding")
    return Report(
        "payroll_loans", "Loans & Advances",
        "Loans and salary advances requested in the window, with what has been "
        "recovered and what is still outstanding today.",
        _LOAN_COLUMNS, rows, {k: sum(r[k] for r in rows) for k in keys},
    )


_RECOVERY_COLUMNS = [
    Column("due_on", "Due month", "date"), Column("employee_code", "Code"),
    Column("employee", "Employee"), Column("loan_type", "Loan type"),
    Column("instalment", "Instalment"), Column("amount", "Due", "money"),
    Column("paid_amount", "Paid", "money"), Column("paid_on", "Paid on", "date"),
    Column("status", "Status"), Column("reference", "Reference"),
]


def payroll_loan_recovery_report(db: Session, f: Filters) -> Report:
    people = _people(db, f.org_id)
    stmt = (
        select(LoanInstalment, Loan)
        .join(Loan, Loan.id == LoanInstalment.loan_id)
        .where(LoanInstalment.org_id == f.org_id, Loan.org_id == f.org_id,
               LoanInstalment.due_on >= date(f.start.year, f.start.month, 1),
               LoanInstalment.due_on <= f.end)
        .order_by(LoanInstalment.due_on, LoanInstalment.sequence)
    )
    stmt = f.apply_user(stmt, Loan.user_id)
    rows = []
    for i, loan in db.execute(stmt).all():
        name, code = _emp(people, loan.user_id)
        rows.append({
            "due_on": i.due_on.isoformat(), "employee_code": code, "employee": name,
            "loan_type": _title(loan.loan_type),
            "instalment": f"{i.sequence} of {loan.instalment_count}",
            "amount": i.amount,
            "paid_amount": (i.paid_amount or 0) if i.status == "paid" else 0,
            "paid_on": i.paid_on.isoformat() if i.paid_on else None,
            "status": _title(i.status), "reference": i.reference or "",
        })
    rows.sort(key=lambda r: (r["due_on"], r["employee"]))
    return Report(
        "payroll_loan_recovery", "Loan Recovery Schedule",
        "Loan instalments falling due in months overlapping the window, and whether "
        "each was paid, waived or is still pending.",
        _RECOVERY_COLUMNS, rows,
        {"amount": sum(r["amount"] for r in rows), "paid_amount": sum(r["paid_amount"] for r in rows)},
    )


CATALOGUE = [
    {"key": "payroll_salary_register", "title": "Salary Register", "group": "Salary"},
    {"key": "payroll_run_summary", "title": "Pay Run Summary", "group": "Salary"},
    {"key": "payroll_components", "title": "Component Summary", "group": "Salary"},
    {"key": "payroll_statutory", "title": "Statutory Deductions", "group": "Statutory"},
    {"key": "payroll_loans", "title": "Loans & Advances", "group": "Loans"},
    {"key": "payroll_loan_recovery", "title": "Loan Recovery Schedule", "group": "Loans"},
]

BUILDERS = {
    "payroll_salary_register": payroll_salary_register_report,
    "payroll_run_summary": payroll_run_summary_report,
    "payroll_components": payroll_components_report,
    "payroll_statutory": payroll_statutory_report,
    "payroll_loans": payroll_loans_report,
    "payroll_loan_recovery": payroll_loan_recovery_report,
}
