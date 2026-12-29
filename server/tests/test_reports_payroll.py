"""Payroll head reports, called straight on the builders."""

from __future__ import annotations

import uuid
from datetime import date

from app.db.session import SessionLocal
from app.models import Loan, LoanInstalment, PayRun, Payslip, PayslipLine
from app.services import reports_payroll as rp
from app.services.report_builder import Filters


def _seed(tenant):
    with SessionLocal() as db:
        run = PayRun(id=uuid.uuid4(), org_id=tenant.id, period_year=2026, period_month=11,
                     status="approved", pay_date=date(2026, 12, 1), total_gross=8_000_000,
                     total_deductions=600_000, total_net=7_400_000, employee_count=2)
        cancelled = PayRun(id=uuid.uuid4(), org_id=tenant.id, period_year=2026, period_month=10,
                           status="cancelled")
        db.add_all([run, cancelled])
        db.flush()
        for user, gross, ded in ((tenant.owner, 5_000_000, 400_000), (tenant.employee, 3_000_000, 200_000)):
            slip = Payslip(id=uuid.uuid4(), org_id=tenant.id, run_id=run.id, user_id=user.id,
                           gross=gross, total_deductions=ded, net=gross - ded,
                           employer_contributions=180_000, month_days=30, lop_milli_days=500)
            db.add(slip)
            db.flush()
            db.add_all([
                PayslipLine(org_id=tenant.id, payslip_id=slip.id, kind="earning", code="BASIC",
                            name="Basic", amount=gross),
                PayslipLine(org_id=tenant.id, payslip_id=slip.id, kind="deduction", code="PF",
                            name="Provident fund", amount=180_000, source="pf"),
                PayslipLine(org_id=tenant.id, payslip_id=slip.id, kind="deduction", code="TDS",
                            name="Income tax", amount=ded - 180_000, source="tds"),
            ])
        db.add(Payslip(org_id=tenant.id, run_id=cancelled.id, user_id=tenant.employee.id,
                       gross=1, total_deductions=0, net=1))
        loan = Loan(id=uuid.uuid4(), org_id=tenant.id, user_id=tenant.employee.id,
                    loan_type="salary_advance", principal=3_000_000, approved_principal=3_000_000,
                    instalment_count=3, status="active", requested_on=date(2026, 10, 20),
                    disbursed_on=date(2026, 10, 25))
        db.add(loan)
        db.flush()
        for seq, (due, status) in enumerate(((date(2026, 11, 1), "paid"),
                                             (date(2026, 12, 1), "pending"),
                                             (date(2027, 1, 1), "pending")), start=1):
            db.add(LoanInstalment(org_id=tenant.id, loan_id=loan.id, sequence=seq, due_on=due,
                                  amount=1_000_000, status=status,
                                  paid_amount=1_000_000 if status == "paid" else None,
                                  paid_on=due if status == "paid" else None))
        db.commit()


def _f(tenant, scope=None, start=date(2026, 10, 1), end=date(2026, 12, 31)):
    return Filters(org_id=tenant.id, start=start, end=end, tz_name="Asia/Kolkata", scope=scope)


def test_catalogue_and_builders_line_up():
    assert [c["key"] for c in rp.CATALOGUE] == list(rp.BUILDERS)
    assert all(k.startswith("payroll_") for k in rp.BUILDERS)


def test_every_builder_runs_on_an_empty_org(tenants):
    acme, _ = tenants
    with SessionLocal() as db:
        for key, fn in rp.BUILDERS.items():
            rep = fn(db, _f(acme))
            assert rep.key == key and rep.rows == []
            rep.as_dict()


def test_salary_register_and_run_summary(tenants):
    acme, globex = tenants
    _seed(acme)
    with SessionLocal() as db:
        reg = rp.payroll_salary_register_report(db, _f(acme))
        assert len(reg.rows) == 2  # cancelled run's payslip left out
        assert reg.totals["gross"] == 8_000_000 and reg.totals["net"] == 7_400_000
        assert {r["status"] for r in reg.rows} == {"Approved"}
        assert reg.rows[0]["period"] == "2026-11" and reg.rows[0]["paid_days"] == 29.5

        scoped = rp.payroll_salary_register_report(db, _f(acme, scope=[acme.employee.id]))
        assert [r["employee"] for r in scoped.rows] == [acme.employee.full_name]

        runs = rp.payroll_run_summary_report(db, _f(acme))
        assert [r["period"] for r in runs.rows] == ["2026-11"]
        assert runs.rows[0]["employees"] == 2 and runs.rows[0]["gross"] == 8_000_000
        mine = rp.payroll_run_summary_report(db, _f(acme, scope=[acme.employee.id]))
        assert mine.rows[0]["employees"] == 1 and mine.rows[0]["net"] == 2_800_000

        # Out of range, and another tenant, see nothing.
        assert rp.payroll_salary_register_report(db, _f(acme, start=date(2027, 1, 1),
                                                         end=date(2027, 1, 31))).rows == []
        assert rp.payroll_salary_register_report(db, _f(globex)).rows == []


def test_components_and_statutory(tenants):
    acme, _ = tenants
    _seed(acme)
    with SessionLocal() as db:
        comp = rp.payroll_components_report(db, _f(acme))
        by = {r["code"]: r for r in comp.rows}
        assert by["BASIC"]["amount"] == 8_000_000 and by["BASIC"]["kind"] == "Earning"
        assert by["PF"]["employees"] == 2 and by["PF"]["amount"] == 360_000
        assert comp.rows[0]["code"] == "BASIC"  # earnings first

        stat = rp.payroll_statutory_report(db, _f(acme))
        assert stat.totals["pf"] == 360_000 and stat.totals["tds"] == 240_000
        assert stat.totals["esi"] == 0


def test_loans_and_recovery(tenants):
    acme, _ = tenants
    _seed(acme)
    with SessionLocal() as db:
        loans = rp.payroll_loans_report(db, _f(acme))
        row, = loans.rows
        assert row["loan_type"] == "Salary Advance" and row["status"] == "Active"
        assert row["recovered"] == 1_000_000 and row["outstanding"] == 2_000_000
        assert row["paid_instalments"] == 1
        assert rp.payroll_loans_report(db, _f(acme, scope=[acme.owner.id])).rows == []

        rec = rp.payroll_loan_recovery_report(db, _f(acme))
        assert [r["instalment"] for r in rec.rows] == ["1 of 3", "2 of 3"]
        assert rec.totals == {"amount": 2_000_000, "paid_amount": 1_000_000}
        assert [r["status"] for r in rec.rows] == ["Paid", "Pending"]
