"""Payroll checkpoint 2 — computing a month's pay, and paying it.

This moves real money and touches three other modules, so the tests are weighted
towards six things:

1. **Proration preserves the total.** Prorated components still sum to the
   prorated gross, exactly, for every payable-day count.
2. **Compute is a replace.** Recomputing does not leave a stale payslip or a
   duplicate line.
3. **Approval freezes.** After it, nothing recomputes.
4. **Paying applies side effects once**, through the ids the lines recorded —
   loan instalments settle, expense claims reimburse, and a loan that finishes
   closes itself.
5. **Employees with no structure are skipped and reported**, never paid ₹0.
6. **A draft payslip is invisible to the employee**; an approved one is not.

Amounts are integer paise. ₹50,000 is `5000000`.
"""

from __future__ import annotations

import calendar
from datetime import date

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import (
    ClaimStatus,
    ExpenseClaim,
    InstalmentStatus,
    Loan,
    LoanInstalment,
    LoanStatus,
    PayRun,
    Payslip,
    PayslipLine,
    User,
)
from app.services import payrun as svc


# --------------------------------------------------------------------------- #
# Fixtures built through the real API
# --------------------------------------------------------------------------- #


def _catalogue(client, tenant) -> dict[str, dict]:
    made = {}
    for body in (
        {"code": "BASIC", "name": "Basic", "calculation": "percent_of_gross",
         "rate_bps": 4000, "is_basic": True, "is_pf_wage": True, "sort_order": 10},
        {"code": "HRA", "name": "House Rent Allowance", "is_basic": False,
         "is_pf_wage": False, "calculation": "percent_of_basic", "rate_bps": 5000,
         "sort_order": 20},
        {"code": "SPL", "name": "Special Allowance", "calculation": "balance",
         "is_basic": False, "is_pf_wage": False, "rate_bps": 0, "sort_order": 90},
    ):
        response = client.post("/api/v1/payroll/components", json=body,
                               headers=tenant.headers())
        assert response.status_code == 201, response.text
        made[body["code"]] = response.json()
    return made


def _salary(client, tenant, user_id, catalogue, *, gross=5000000,
            effective="2026-01-01"):
    response = client.post(
        f"/api/v1/payroll/{user_id}",
        json={"effective_from": effective, "gross_monthly": gross,
              "components": [{"component_id": catalogue[code]["id"]}
                             for code in ("BASIC", "HRA", "SPL")]},
        headers=tenant.headers(),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _run(client, tenant, *, year=2026, month=6, **overrides):
    body = {"period_year": year, "period_month": month} | overrides
    response = client.post("/api/v1/payruns", json=body, headers=tenant.headers())
    assert response.status_code == 201, response.text
    return response.json()


def _computed(client, tenant, run_id, overrides=None):
    response = client.post(
        f"/api/v1/payruns/{run_id}/compute",
        json={"overrides": overrides or []},
        headers=tenant.headers(),
    )
    assert response.status_code == 200, response.text
    return response.json()


def _ready(client, tenant, *, gross=5000000):
    """Catalogue, salary for the employee, and an open run for June 2026."""
    catalogue = _catalogue(client, tenant)
    _salary(client, tenant, tenant.employee.id, catalogue, gross=gross)
    return catalogue, _run(client, tenant)


# --------------------------------------------------------------------------- #
# 1. Proration
# --------------------------------------------------------------------------- #


def test_proration_preserves_the_total_for_every_payable_day_count():
    """Rounding each component and summing would leave the components
    disagreeing with the gross — the discrepancy an employee notices and finance
    cannot explain."""
    for month_days in (28, 29, 30, 31):
        for payable in range(0, month_days + 1):
            for amounts in (
                [2000000, 1000000, 160000, 1840000],
                [333333, 1, 999999],
                [5000000],
            ):
                out = svc.prorate(amounts, payable_days=payable, month_days=month_days)
                total = sum(amounts)
                if payable >= month_days:
                    expected = total
                elif payable <= 0:
                    expected = 0
                else:
                    expected = (total * payable + month_days // 2) // month_days
                assert sum(out) == expected, (month_days, payable, amounts)
                assert all(value >= 0 for value in out)


def test_a_full_month_is_the_identity():
    """The common case does no arithmetic and so cannot introduce an error."""
    amounts = [2000000, 1000000, 1840000]
    assert svc.prorate(amounts, payable_days=31, month_days=31) == amounts
    assert svc.prorate(amounts, payable_days=40, month_days=31) == amounts


# --------------------------------------------------------------------------- #
# 2. Computing
# --------------------------------------------------------------------------- #


def test_a_run_computes_one_payslip_per_covered_employee(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)
    run = _run(client, acme)

    body = _computed(client, acme, run["id"])
    assert body["status"] == "computed"
    assert body["employee_count"] == 1
    assert body["total_gross"] == 5000000
    assert body["total_net"] == 5000000

    slip = body["payslips"][0]
    assert slip["user_name"] == acme.employee.full_name
    assert slip["gross"] == 5000000
    assert slip["full_gross"] == 5000000
    assert slip["payable_days"] == 30      # June
    assert slip["month_days"] == 30

    detail = client.get(f"/api/v1/payruns/payslips/{slip['id']}",
                        headers=acme.headers()).json()
    by_code = {line["code"]: line["amount"] for line in detail["lines"]}
    assert by_code == {"BASIC": 2000000, "HRA": 1000000, "SPL": 2000000}
    assert sum(by_code.values()) == 5000000


def test_an_employee_without_a_structure_is_skipped_and_reported(client, tenants):
    """Skipping is right — a zero payslip reads as a decision — but silence
    about it is not."""
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)

    body = _computed(client, acme, run["id"])
    assert body["employee_count"] == 1
    skipped = {row["full_name"] for row in body["skipped"]}
    assert acme.owner.full_name in skipped
    assert all("no salary structure" in row["reason"] for row in body["skipped"])


def test_the_structure_in_force_for_the_period_is_the_one_used(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue,
            gross=5000000, effective="2026-01-01")
    _salary(client, acme, acme.employee.id, catalogue,
            gross=8000000, effective="2026-09-01")

    june = _computed(client, acme, _run(client, acme, month=6)["id"])
    assert june["total_gross"] == 5000000

    october = _computed(client, acme, _run(client, acme, month=10)["id"])
    assert october["total_gross"] == 8000000


def test_recomputing_replaces_rather_than_accumulates(client, tenants):
    """Merging would leave a payslip for somebody who has since left and a line
    for a loan that closed."""
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)

    _computed(client, acme, run["id"])
    _computed(client, acme, run["id"])
    body = _computed(client, acme, run["id"])

    assert body["employee_count"] == 1
    assert len(body["payslips"]) == 1
    with SessionLocal() as db:
        assert len(list(db.scalars(select(Payslip)))) == 1
        assert len(list(db.scalars(select(PayslipLine)))) == 3


def test_a_second_run_for_the_same_month_is_refused(client, tenants):
    acme, _ = tenants
    _run(client, acme, month=6)
    again = client.post("/api/v1/payruns",
                        json={"period_year": 2026, "period_month": 6},
                        headers=acme.headers())
    assert again.status_code == 409
    assert again.json()["detail"]["reason"] == "run_exists"


# --------------------------------------------------------------------------- #
# 3. Loss of pay
# --------------------------------------------------------------------------- #


def test_an_lop_override_prorates_and_is_recorded_as_manual(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)
    run = _run(client, acme)   # June, 30 days

    body = _computed(client, acme, run["id"], overrides=[
        {"user_id": str(acme.employee.id), "lop_milli_days": 2000},   # two days
    ])
    slip = body["payslips"][0]
    assert slip["lop_milli_days"] == 2000
    assert slip["payable_days"] == 28
    assert slip["full_gross"] == 5000000
    # 5000000 * 28 / 30, rounded once on the total.
    assert slip["gross"] == 4666667
    # And the payslip says a human decided, rather than implying it was derived.
    assert "hand" in (slip["note"] or "")

    detail = client.get(f"/api/v1/payruns/payslips/{slip['id']}",
                        headers=acme.headers()).json()
    assert sum(line["amount"] for line in detail["lines"]
               if line["kind"] == "earning") == slip["gross"]


def test_unpaid_leave_is_derived_from_the_leave_module(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)

    # An unpaid leave type, and an approved application inside June.
    unpaid = client.post(
        "/api/v1/leave/types",
        # A yearly accrual so a balance exists to apply against. Real
        # leave-without-pay is usually uncapped, which this module models as a
        # granted balance rather than a special case — the point of the test is
        # the payroll side, so the leave side is set up the ordinary way.
        json={"name": "Leave without pay", "code": "LWP", "is_paid": False,
              "accrual_type": "yearly", "accrual_rate_milli_days": 30000},
        headers=acme.headers(),
    )
    assert unpaid.status_code in (200, 201), unpaid.text
    type_id = unpaid.json()["id"]

    # Grant the balance explicitly rather than waiting on the accrual job — the
    # point of this test is the payroll side, and a scheduled accrual is not
    # something a test should be sequencing around.
    granted = client.post(
        "/api/v1/leave/balances/adjust",
        json={"user_id": str(acme.employee.id), "leave_type_id": type_id,
              "year": 2026, "delta_milli_days": 10000,
              "reason": "Opening balance for the test"},
        headers=acme.headers(),
    )
    assert granted.status_code == 200, granted.text

    applied = client.post(
        "/api/v1/leave/applications",
        json={"leave_type_id": type_id, "start_date": "2026-06-10",
              "end_date": "2026-06-11", "reason": "Personal"},
        headers=acme.headers(acme.employee_token),
    )
    assert applied.status_code in (200, 201), applied.text
    application = applied.json()
    decided = client.post(
        f"/api/v1/leave/applications/{application['id']}/decision",
        json={"approve": True},
        headers=acme.headers(),
    )
    assert decided.status_code == 200, decided.text

    body = _computed(client, acme, _run(client, acme, month=6)["id"])
    slip = body["payslips"][0]
    # Two working days docked, derived — no override was passed.
    assert slip["lop_milli_days"] == 2000
    assert slip["payable_days"] == 28
    # Derived, so the note explains it rather than saying a human entered it.
    assert slip["note"] == "Loss of pay 2 day(s): 2 unpaid leave."


# --------------------------------------------------------------------------- #
# 4. Loans and expenses on the payslip
# --------------------------------------------------------------------------- #


def _loan(client, tenant, *, principal=1000000, months=4, first_due="2026-06-01"):
    loan = client.post(
        "/api/v1/loans",
        json={"loan_type": "salary_advance", "principal": principal,
              "instalment_count": months},
        headers=tenant.headers(tenant.employee_token),
    ).json()
    client.post(f"/api/v1/loans/{loan['id']}/review", json={"status": "approved"},
                headers=tenant.headers())
    return client.post(
        f"/api/v1/loans/{loan['id']}/disburse",
        json={"disbursed_on": "2026-05-10", "first_due_on": first_due},
        headers=tenant.headers(),
    ).json()


def test_a_loan_instalment_appears_as_a_traceable_deduction(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)
    loan = _loan(client, acme, principal=1000000, months=4)

    body = _computed(client, acme, _run(client, acme, month=6)["id"])
    slip = body["payslips"][0]
    assert slip["total_deductions"] == 250000
    assert slip["net"] == 4750000

    detail = client.get(f"/api/v1/payruns/payslips/{slip['id']}",
                        headers=acme.headers()).json()
    line = next(row for row in detail["lines"] if row["kind"] == "deduction")
    assert line["source"] == "loan"
    # Traceable: the line points at the instalment, not just an amount.
    assert line["source_id"] == loan["instalments"][0]["id"]
    assert line["detail"] == "Instalment 1 of 4"


def test_an_approved_expense_claim_is_added_as_a_reimbursement(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)

    category = client.post("/api/v1/expenses/categories",
                           json={"name": "Travel", "requires_receipt": False},
                           headers=acme.headers()).json()
    claim = client.post("/api/v1/expenses", json={"title": "Client visit"},
                        headers=acme.headers(acme.employee_token)).json()
    client.post(f"/api/v1/expenses/{claim['id']}/lines",
                json={"category_id": category["id"], "spent_on": "2026-06-05",
                      "description": "Taxi", "amount": 120000},
                headers=acme.headers(acme.employee_token))
    client.post(f"/api/v1/expenses/{claim['id']}/submit",
                headers=acme.headers(acme.employee_token))
    client.post(f"/api/v1/expenses/{claim['id']}/review",
                json={"status": "approved"}, headers=acme.headers())

    body = _computed(client, acme, _run(client, acme, month=6)["id"])
    slip = body["payslips"][0]
    assert slip["gross"] == 5120000     # salary plus the reimbursement

    detail = client.get(f"/api/v1/payruns/payslips/{slip['id']}",
                        headers=acme.headers()).json()
    line = next(row for row in detail["lines"] if row["source"] == "expense")
    assert line["amount"] == 120000
    assert line["source_id"] == claim["id"]
    assert line["detail"] == "Client visit"


# --------------------------------------------------------------------------- #
# 5. Approving and paying
# --------------------------------------------------------------------------- #


def test_approval_freezes_the_run(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)
    _computed(client, acme, run["id"])

    approved = client.post(f"/api/v1/payruns/{run['id']}/approve",
                           headers=acme.headers()).json()
    assert approved["status"] == "approved"

    again = client.post(f"/api/v1/payruns/{run['id']}/compute", json={"overrides": []},
                        headers=acme.headers())
    assert again.status_code == 409
    assert again.json()["detail"]["reason"] == "frozen"


def test_an_empty_run_cannot_be_approved(client, tenants):
    acme, _ = tenants
    run = _run(client, acme)
    _computed(client, acme, run["id"])
    response = client.post(f"/api/v1/payruns/{run['id']}/approve",
                           headers=acme.headers())
    assert response.status_code == 422
    assert response.json()["detail"]["reason"] == "empty_run"


def test_paying_settles_the_loan_instalment_and_the_expense_claim(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)
    loan = _loan(client, acme, principal=1000000, months=4)

    category = client.post("/api/v1/expenses/categories",
                           json={"name": "Travel", "requires_receipt": False},
                           headers=acme.headers()).json()
    claim = client.post("/api/v1/expenses", json={"title": "Client visit"},
                        headers=acme.headers(acme.employee_token)).json()
    client.post(f"/api/v1/expenses/{claim['id']}/lines",
                json={"category_id": category["id"], "spent_on": "2026-06-05",
                      "description": "Taxi", "amount": 120000},
                headers=acme.headers(acme.employee_token))
    client.post(f"/api/v1/expenses/{claim['id']}/submit",
                headers=acme.headers(acme.employee_token))
    client.post(f"/api/v1/expenses/{claim['id']}/review",
                json={"status": "approved"}, headers=acme.headers())

    run = _run(client, acme, month=6)
    _computed(client, acme, run["id"])
    client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers())

    # Not yet: approval is not payment.
    with SessionLocal() as db:
        assert db.get(LoanInstalment,
                      __import__("uuid").UUID(loan["instalments"][0]["id"])
                      ).status == InstalmentStatus.PENDING.value
        assert db.get(ExpenseClaim, __import__("uuid").UUID(claim["id"])
                      ).status == ClaimStatus.APPROVED.value

    paid = client.post(f"/api/v1/payruns/{run['id']}/pay",
                       json={"paid_on": "2026-07-01",
                             "payment_reference": "SAL-2026-06"},
                       headers=acme.headers()).json()
    assert paid["status"] == "paid"

    with SessionLocal() as db:
        instalment = db.get(LoanInstalment,
                            __import__("uuid").UUID(loan["instalments"][0]["id"]))
        assert instalment.status == InstalmentStatus.PAID.value
        assert instalment.paid_amount == 250000
        assert instalment.reference == "SAL-2026-06"

        settled = db.get(ExpenseClaim, __import__("uuid").UUID(claim["id"]))
        assert settled.status == ClaimStatus.REIMBURSED.value
        assert settled.payment_reference == "SAL-2026-06"


def test_paying_the_last_instalment_closes_the_loan(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)
    loan = _loan(client, acme, principal=200000, months=1)

    run = _run(client, acme, month=6)
    _computed(client, acme, run["id"])
    client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers())
    client.post(f"/api/v1/payruns/{run['id']}/pay", json={},
                headers=acme.headers())

    with SessionLocal() as db:
        assert db.get(Loan, __import__("uuid").UUID(loan["id"])
                      ).status == LoanStatus.CLOSED.value


def test_deleting_a_paid_run_reopens_what_it_settled(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=5000000)
    loan = _loan(client, acme, principal=200000, months=1)

    run = _run(client, acme, month=6)
    _computed(client, acme, run["id"])
    client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers())
    client.post(f"/api/v1/payruns/{run['id']}/pay", json={}, headers=acme.headers())

    listed = client.get("/api/v1/payruns", headers=acme.headers()).json()
    assert any(r["id"] == run["id"] and r["can_delete"] for r in listed)

    response = _delete(client, acme, run["id"])
    assert response.status_code == 204
    assert all(r["id"] != run["id"] for r in client.get("/api/v1/payruns", headers=acme.headers()).json())

    with SessionLocal() as db:
        instalment = db.get(LoanInstalment, __import__("uuid").UUID(loan["instalments"][0]["id"]))
        assert instalment.status == InstalmentStatus.PENDING.value
        assert instalment.paid_amount is None
        assert db.get(Loan, __import__("uuid").UUID(loan["id"])).status == LoanStatus.ACTIVE.value

    # The month is free to run again from scratch.
    again = _run(client, acme, month=6)
    assert again["status"] == "draft"


def test_deleting_an_unpaid_run_removes_it(client, tenants):
    acme, _ = tenants
    _, run = _ready(client, acme)
    _computed(client, acme, run["id"])
    assert client.post(f"/api/v1/payruns/{run['id']}/delete-otp",
                       headers=acme.headers(acme.employee_token)).status_code == 403
    assert client.post(f"/api/v1/payruns/{run['id']}/delete", json={"otp": "1234"},
                       headers=acme.headers(acme.employee_token)).status_code == 403
    assert _delete(client, acme, run["id"]).status_code == 204
    assert client.get(f"/api/v1/payruns/{run['id']}", headers=acme.headers()).status_code == 404


def _delete(client, who, run_id, otp="1234"):
    """Ask for the delete OTP (the temporary code while mail is not set up), then delete with it."""
    asked = client.post(f"/api/v1/payruns/{run_id}/delete-otp", headers=who.headers())
    assert asked.status_code == 200, asked.text
    return client.post(f"/api/v1/payruns/{run_id}/delete", json={"otp": otp}, headers=who.headers())


def test_deleting_a_run_needs_the_otp(client, tenants):
    acme, _ = tenants
    _, run = _ready(client, acme)
    url = f"/api/v1/payruns/{run['id']}"
    # No OTP asked for, or none typed: refused.
    assert client.post(f"{url}/delete", json={"otp": "1234"}, headers=acme.headers()).json()["detail"]["reason"] == "otp_required"
    asked = client.post(f"{url}/delete-otp", headers=acme.headers()).json()
    assert asked["mode"] == "fixed" and asked["sent_to"] is None  # mail is not set up in tests
    assert client.post(f"{url}/delete", json={"otp": ""}, headers=acme.headers()).json()["detail"]["reason"] == "otp_required"
    # Wrong codes count down, then lock the code.
    for left in (4, 3, 2, 1):
        wrong = client.post(f"{url}/delete", json={"otp": "9999"}, headers=acme.headers()).json()["detail"]
        assert wrong["reason"] == "otp_wrong" and f"{left} tr" in wrong["message"]
    client.post(f"{url}/delete", json={"otp": "9999"}, headers=acme.headers())
    assert client.post(f"{url}/delete", json={"otp": "1234"}, headers=acme.headers()).json()["detail"]["reason"] == "otp_locked"
    assert client.get(url, headers=acme.headers()).status_code == 200
    # A fresh code works once.
    assert _delete(client, acme, run["id"]).status_code == 204


def test_the_delete_otp_email_is_a_payroll_setting(client, tenants):
    acme, _ = tenants
    url = "/api/v1/payruns/delete-otp/settings"
    assert client.get(url, headers=acme.headers()).json() == {"email": None, "smtp_ready": False}
    assert client.put(url, json={"email": "not-an-email"}, headers=acme.headers()).status_code == 422
    saved = client.put(url, json={"email": " owner@acme.test "}, headers=acme.headers()).json()
    assert saved["email"] == "owner@acme.test"
    assert client.get(url, headers=acme.headers(acme.employee_token)).status_code == 403


def test_an_instalment_settled_by_hand_before_payment_is_left_alone(client, tenants):
    """Somebody recorded it deliberately and this run has no better
    information."""
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    loan = _loan(client, acme, principal=1000000, months=4)

    run = _run(client, acme, month=6)
    _computed(client, acme, run["id"])
    client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers())

    client.post(f"/api/v1/loans/instalments/{loan['instalments'][0]['id']}/repay",
                json={"paid_amount": 250000, "reference": "CASH-1"},
                headers=acme.headers())
    client.post(f"/api/v1/payruns/{run['id']}/pay", json={"payment_reference": "SAL"},
                headers=acme.headers())

    with SessionLocal() as db:
        instalment = db.get(LoanInstalment,
                            __import__("uuid").UUID(loan["instalments"][0]["id"]))
        assert instalment.reference == "CASH-1"


def test_an_unapproved_run_cannot_be_paid(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)
    _computed(client, acme, run["id"])
    response = client.post(f"/api/v1/payruns/{run['id']}/pay", json={},
                           headers=acme.headers())
    assert response.status_code == 409
    assert response.json()["detail"]["reason"] == "not_approved"


def test_a_paid_run_cannot_be_cancelled(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)
    _computed(client, acme, run["id"])
    client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers())
    client.post(f"/api/v1/payruns/{run['id']}/pay", json={}, headers=acme.headers())

    response = client.post(f"/api/v1/payruns/{run['id']}/cancel",
                           headers=acme.headers())
    assert response.status_code == 409
    assert response.json()["detail"]["reason"] == "already_paid"


def test_cancelling_removes_the_payslips(client, tenants):
    """They were never handed to anybody; leaving them puts a payslip in
    somebody's history for money they never received."""
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)
    _computed(client, acme, run["id"])

    body = client.post(f"/api/v1/payruns/{run['id']}/cancel",
                       headers=acme.headers()).json()
    assert body["status"] == "cancelled"
    assert body["employee_count"] == 0
    with SessionLocal() as db:
        assert db.scalars(select(Payslip)).all() == []


def test_a_cancelled_month_can_be_run_again(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)
    _computed(client, acme, run["id"])
    client.post(f"/api/v1/payruns/{run['id']}/cancel", headers=acme.headers())

    again = client.post("/api/v1/payruns", headers=acme.headers(),
                        json={"period_year": run["period_year"], "period_month": run["period_month"]})
    assert again.status_code == 201, again.text
    body = again.json()
    assert body["status"] == "draft" and body["employee_count"] == 0 and body["id"] == run["id"]
    assert body["can_compute"] is True
    # ...and it computes like any new month.
    assert _computed(client, acme, run["id"])["employee_count"] == 1
    # A live run still blocks a second one.
    blocked = client.post("/api/v1/payruns", headers=acme.headers(),
                          json={"period_year": run["period_year"], "period_month": run["period_month"]})
    assert blocked.status_code == 409


# --------------------------------------------------------------------------- #
# 6. Access
# --------------------------------------------------------------------------- #


def test_an_employee_cannot_see_a_draft_payslip_but_can_see_an_approved_one(
    client, tenants
):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)
    body = _computed(client, acme, run["id"])
    slip_id = body["payslips"][0]["id"]

    assert client.get(f"/api/v1/payruns/payslips/{slip_id}",
                      headers=acme.headers(acme.employee_token)).status_code == 403
    assert client.get("/api/v1/payruns/payslips/mine",
                      headers=acme.headers(acme.employee_token)).json() == []

    client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers())

    assert client.get(f"/api/v1/payruns/payslips/{slip_id}",
                      headers=acme.headers(acme.employee_token)).status_code == 200
    mine = client.get("/api/v1/payruns/payslips/mine",
                      headers=acme.headers(acme.employee_token)).json()
    assert [row["id"] for row in mine] == [slip_id]


def test_an_employee_cannot_reach_the_runs_at_all(client, tenants):
    acme, _ = tenants
    run = _run(client, acme)
    assert client.get("/api/v1/payruns",
                      headers=acme.headers(acme.employee_token)).status_code == 403
    assert client.post(f"/api/v1/payruns/{run['id']}/compute", json={"overrides": []},
                       headers=acme.headers(acme.employee_token)).status_code == 403


def test_an_employee_cannot_read_a_colleagues_payslip(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.owner.id, catalogue)
    run = _run(client, acme)
    body = _computed(client, acme, run["id"])
    client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers())

    slip_id = body["payslips"][0]["id"]
    assert client.get(f"/api/v1/payruns/payslips/{slip_id}",
                      headers=acme.headers(acme.employee_token)).status_code == 403


def test_pay_runs_do_not_cross_tenants(client, tenants):
    acme, globex = tenants
    run = _run(client, acme)
    assert client.get(f"/api/v1/payruns/{run['id']}",
                      headers=globex.headers()).status_code == 404
    assert client.get("/api/v1/payruns", headers=globex.headers()).json() == []


def test_pay_runs_are_gated_by_the_payroll_module(client, tenants, platform_token):
    acme, _ = tenants
    client.put(
        f"/api/v1/platform/companies/{acme.id}/modules",
        json={"grants": [{"key": "payroll", "enabled": False}]},
        headers={"Authorization": f"Bearer {platform_token}"},
    )
    response = client.get("/api/v1/payruns", headers=acme.headers())
    assert response.status_code == 402
    assert response.json()["detail"]["module"] == "payroll"


def test_a_structure_a_payslip_used_cannot_be_deleted(client, tenants):
    """The guard checkpoint 1 promised and checkpoint 2 made necessary.

    `payslips.structure_id` is SET NULL, so the delete would otherwise succeed
    and the payslip would quietly lose the ability to say which revision
    produced it — a loss that only shows up months later.
    """
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    structure = _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme)
    _computed(client, acme, run["id"])

    refused = client.delete(f"/api/v1/payroll/structures/{structure['id']}",
                            headers=acme.headers())
    assert refused.status_code == 409
    assert refused.json()["detail"]["reason"] == "structure_in_use"

    # A revision nothing has been computed from is still removable.
    spare = _salary(client, acme, acme.employee.id, catalogue,
                    effective="2027-01-01")
    assert client.delete(f"/api/v1/payroll/structures/{spare['id']}",
                         headers=acme.headers()).status_code == 204


# --------------------------------------------------------------------------- #
# Late rule: free lates, then leave, then loss of pay
# --------------------------------------------------------------------------- #


def _late_month(client, tenant, *, lates: int, cl_milli: int) -> str:
    """A 09:00 shift, ``lates`` late arrivals in June 2026, a CL balance, and the rule on (5 free, 0.5 each)."""
    import uuid
    from datetime import datetime, timedelta, timezone

    from app.models import AttendanceRecord, LeaveType, Shift, ShiftAssignment
    from app.services import leave as leave_svc

    with SessionLocal() as db:
        shift = Shift(id=uuid.uuid4(), org_id=tenant.id, name="General", start_time="09:00",
                      end_time="18:00", grace_minutes=15, half_day_threshold_minutes=240,
                      is_night_shift=False, is_active=True)
        db.add(shift)
        db.flush()
        db.add(ShiftAssignment(id=uuid.uuid4(), org_id=tenant.id, user_id=tenant.employee.id,
                               shift_id=shift.id, effective_from=date(2024, 1, 1)))
        cl = LeaveType(id=uuid.uuid4(), org_id=tenant.id, name="Casual Leave", code="CL", accrual_type="none")
        db.add(cl)
        db.flush()
        day, made = date(2026, 6, 1), 0
        while made < lates:
            if day.weekday() < 5:
                db.add(AttendanceRecord(
                    id=uuid.uuid4(), org_id=tenant.id, user_id=tenant.employee.id, date=day,
                    status="present", check_in_source="web", check_out_source="web",
                    check_in_at=datetime(day.year, day.month, day.day, 10, 0, tzinfo=timezone.utc),
                    check_out_at=datetime(day.year, day.month, day.day, 18, 30, tzinfo=timezone.utc),
                ))
                made += 1
            day += timedelta(days=1)
        resolved = leave_svc.resolve_settings(db, tenant.id)
        year = leave_svc.balance_year_for(cl, date(2026, 6, 30), resolved)
        admin = db.get(User, tenant.owner.id)
        leave_svc.adjust_balance(db, org_id=tenant.id, user_id=tenant.employee.id, leave_type=cl, year=year,
                                 delta_milli_days=cl_milli, reason="Opening", actor=admin)
        db.commit()
        cl_id = str(cl.id)
    response = client.put("/api/v1/attendance/settings", json={
        "late_rule_enabled": True, "late_free_per_month": 5, "late_penalty_milli_days": 500,
        "late_leave_type_id": cl_id}, headers=tenant.headers())
    assert response.status_code == 200, response.text
    assert response.json()["late_leave_type_id"] == cl_id
    return cl_id


def _cl_balance(tenant, cl_id) -> int:
    import uuid

    from app.models import LeaveBalance

    with SessionLocal() as db:
        row = db.scalar(select(LeaveBalance).where(
            LeaveBalance.user_id == tenant.employee.id, LeaveBalance.leave_type_id == uuid.UUID(cl_id)))
        return row.balance_milli_days


def test_lates_after_the_free_five_come_out_of_cl_once_per_month(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    cl_id = _late_month(client, acme, lates=7, cl_milli=5000)

    summary = client.get("/api/v1/attendance/late-summary", params={"year": 2026, "month": 6},
                         headers=acme.headers(acme.employee_token))
    assert summary.status_code == 200, summary.text
    row = summary.json()["rows"][0]
    assert row["late_count"] == 7 and row["penalty_milli_days"] == 1000
    assert row["booked_from_leave_milli_days"] is None

    run = _run(client, acme, month=6)
    slip = _computed(client, acme, run["id"])["payslips"][0]
    assert slip["lop_milli_days"] == 0
    assert _cl_balance(acme, cl_id) == 4000

    # A recompute gives the last deduction back first: still one day, not two.
    _computed(client, acme, run["id"])
    assert _cl_balance(acme, cl_id) == 4000

    # Cancelling the run gives it back.
    cancelled = client.post(f"/api/v1/payruns/{run['id']}/cancel", headers=acme.headers())
    assert cancelled.status_code == 200, cancelled.text
    assert _cl_balance(acme, cl_id) == 5000


def test_what_cl_cannot_cover_is_loss_of_pay(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    cl_id = _late_month(client, acme, lates=9, cl_milli=500)

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    # Four extra lates = 2 days: half a day from CL, the rest is loss of pay.
    assert _cl_balance(acme, cl_id) == 0
    assert slip["lop_milli_days"] == 1500


def test_five_lates_cost_nothing(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    cl_id = _late_month(client, acme, lates=5, cl_milli=5000)

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    assert slip["lop_milli_days"] == 0
    assert _cl_balance(acme, cl_id) == 5000


# --------------------------------------------------------------------------- #
# Attendance deductions: absent, half day, missing check-out; half-day proration; month lock
# --------------------------------------------------------------------------- #


def _june_attendance(tenant, *, absent=(), half=(), missing=(), half_leave=()):
    """Every June 2026 weekday present 09:00-18:00, except the days named."""
    import uuid
    from datetime import datetime, timedelta, timezone

    from app.models import AttendanceRecord, LeaveApplication, LeaveType

    with SessionLocal() as db:
        day = date(2026, 6, 1)
        while day.month == 6:
            if day.weekday() < 5 and day.day not in absent:
                out = (12 if day.day in half or day.day in half_leave else 18)
                db.add(AttendanceRecord(
                    id=uuid.uuid4(), org_id=tenant.id, user_id=tenant.employee.id, date=day,
                    status="present", check_in_source="web",
                    check_out_source=None if day.day in missing else "web",
                    check_in_at=datetime(2026, 6, day.day, 9, 0, tzinfo=timezone.utc),
                    check_out_at=None if day.day in missing else datetime(2026, 6, day.day, out, 0, tzinfo=timezone.utc),
                ))
            day += timedelta(days=1)
        if half_leave:
            paid = LeaveType(id=uuid.uuid4(), org_id=tenant.id, name="Sick", code="SL", accrual_type="none")
            db.add(paid)
            db.flush()
            for d in half_leave:
                db.add(LeaveApplication(
                    id=uuid.uuid4(), org_id=tenant.id, user_id=tenant.employee.id, leave_type_id=paid.id,
                    start_date=date(2026, 6, d), end_date=date(2026, 6, d), is_half_day=True,
                    half_day_session="second_half", duration_milli_days=500, status="approved",
                    applied_at=datetime(2026, 5, 30, tzinfo=timezone.utc),
                ))
        db.commit()


def _cl(tenant, milli: int) -> str:
    import uuid

    from app.models import LeaveType
    from app.services import leave as leave_svc

    with SessionLocal() as db:
        cl = LeaveType(id=uuid.uuid4(), org_id=tenant.id, name="Casual Leave", code="CL", accrual_type="none")
        db.add(cl)
        db.flush()
        year = leave_svc.balance_year_for(cl, date(2026, 6, 30), leave_svc.resolve_settings(db, tenant.id))
        leave_svc.adjust_balance(db, org_id=tenant.id, user_id=tenant.employee.id, leave_type=cl, year=year,
                                 delta_milli_days=milli, reason="Opening", actor=db.get(User, tenant.owner.id))
        db.commit()
        return str(cl.id)


def _deductions_on(client, tenant, *, cl_id: str = "", missing_as: str = "half_day"):
    response = client.put("/api/v1/attendance/settings", json={
        "absence_deduction_enabled": True, "half_day_leave_type_id": cl_id, "missing_punch_as": missing_as,
    }, headers=tenant.headers())
    assert response.status_code == 200, response.text
    assert response.json()["absence_deduction_enabled"] is True


def test_absent_working_days_are_loss_of_pay(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=3000000)
    _june_attendance(acme, absent=(9, 10))
    _deductions_on(client, acme)

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    assert slip["lop_milli_days"] == 2000 and slip["payable_days"] == 28
    assert slip["gross"] == 2800000
    assert "2 absent" in slip["note"]


def test_attendance_is_ignored_while_the_rule_is_off(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    _june_attendance(acme, absent=(9, 10))

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    assert slip["lop_milli_days"] == 0


def test_half_days_come_out_of_cl_then_pay_by_the_half_day(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=3000000)
    # One short day and one forgotten check-out: a day's worth of halves. CL has half a day.
    _june_attendance(acme, half=(3,), missing=(4,))
    cl_id = _cl(acme, 500)
    _deductions_on(client, acme, cl_id=cl_id)

    run = _run(client, acme, month=6)
    slip = _computed(client, acme, run["id"])["payslips"][0]
    assert _cl_balance(acme, cl_id) == 0
    # Half a day of loss of pay is paid as 29.5 of 30 days, not rounded away.
    assert slip["lop_milli_days"] == 500
    assert slip["payable_milli_days"] == 29500
    assert slip["gross"] == 2950000

    # Recomputing does not take the CL twice.
    _computed(client, acme, run["id"])
    assert _cl_balance(acme, cl_id) == 0
    cancelled = client.post(f"/api/v1/payruns/{run['id']}/cancel", headers=acme.headers())
    assert cancelled.status_code == 200
    assert _cl_balance(acme, cl_id) == 500


def test_half_day_leave_with_the_other_half_worked_costs_nothing(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    _june_attendance(acme, half_leave=(5,))
    _deductions_on(client, acme)

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    assert slip["lop_milli_days"] == 0


def test_a_missing_check_out_can_count_as_absent(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    _june_attendance(acme, missing=(4,))
    _deductions_on(client, acme, missing_as="absent")

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    assert slip["lop_milli_days"] == 1000


def test_an_approved_payroll_locks_the_month(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue)
    run = _run(client, acme, month=6)
    _computed(client, acme, run["id"])
    assert client.post(f"/api/v1/payruns/{run['id']}/approve", headers=acme.headers()).status_code == 200

    fix = client.post("/api/v1/regularization", json={
        "date": "2026-06-10", "requested_check_out": "2026-06-10T18:00:00Z", "reason": "Forgot"},
        headers=acme.headers(acme.employee_token))
    assert fix.status_code == 409 and fix.json()["detail"]["reason"] == "payroll_locked"

    leave_type = client.post("/api/v1/leave/types", json={
        "name": "Casual", "code": "CL", "accrual_type": "yearly", "accrual_rate_milli_days": 12000},
        headers=acme.headers()).json()
    leave = client.post("/api/v1/leave/applications", json={
        "leave_type_id": leave_type["id"], "start_date": "2026-06-30", "end_date": "2026-07-01", "reason": "x"},
        headers=acme.headers(acme.employee_token))
    assert leave.status_code == 409 and leave.json()["detail"]["reason"] == "payroll_locked"


def test_a_joiner_is_paid_from_the_joining_date(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=3000000, effective="2026-06-16")
    with SessionLocal() as db:
        db.get(User, acme.employee.id).joined_on = date(2026, 6, 16)
        db.commit()
    # The days before joining are not absences either.
    _deductions_on(client, acme)

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    assert slip["not_employed_days"] == 15
    # No punches at all: only the 11 working days from the 16th are absent, not the whole month.
    assert slip["lop_milli_days"] == 11000 and slip["payable_milli_days"] == 4000
    assert slip["note"].startswith("Joined 16 Jun")


def test_a_joiner_with_full_attendance_has_no_loss_of_pay(client, tenants):
    acme, _ = tenants
    catalogue = _catalogue(client, acme)
    _salary(client, acme, acme.employee.id, catalogue, gross=3000000, effective="2026-06-16")
    with SessionLocal() as db:
        db.get(User, acme.employee.id).joined_on = date(2026, 6, 16)
        db.commit()
    _june_attendance(acme)
    _deductions_on(client, acme)

    slip = _computed(client, acme, _run(client, acme, month=6)["id"])["payslips"][0]
    assert slip["lop_milli_days"] == 0
    assert slip["payable_milli_days"] == 15000 and slip["payable_days"] == 15
    assert slip["gross"] == 1500000


def test_once_mail_is_set_up_the_otp_is_mailed_and_1234_stops_working(client, tenants, monkeypatch):
    from app.services import payrun_otp

    acme, _ = tenants
    _, run = _ready(client, acme)
    url = f"/api/v1/payruns/{run['id']}"
    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(payrun_otp, "smtp_ready", lambda org_id: True)
    monkeypatch.setattr(payrun_otp.email_svc, "send", lambda to, subject, body, **kw: sent.append((to, body)) or True)
    # No address to send it to yet.
    assert client.post(f"{url}/delete-otp", headers=acme.headers()).json()["detail"]["reason"] == "otp_email_missing"
    client.put("/api/v1/payruns/delete-otp/settings", json={"email": "owner@acme.test"}, headers=acme.headers())
    asked = client.post(f"{url}/delete-otp", headers=acme.headers()).json()
    assert asked["mode"] == "email" and asked["sent_to"].endswith("@acme.test") and sent[0][0] == "owner@acme.test"
    code = sent[0][1].split("OTP: ")[1][:6]
    # Asking again at once is held back; the temporary code is not accepted.
    assert client.post(f"{url}/delete-otp", headers=acme.headers()).status_code == 429
    if code != "1234":
        assert client.post(f"{url}/delete", json={"otp": "1234"}, headers=acme.headers()).json()["detail"]["reason"] == "otp_wrong"
    assert client.post(f"{url}/delete", json={"otp": code}, headers=acme.headers()).status_code == 204
