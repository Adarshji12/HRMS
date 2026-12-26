"""Pay runs and payslips.

Thin, like every router here. Each handler settles who is asking, calls
``app.services.payrun``, and turns a ``PayRunError`` into a typed response.

Three things that are genuinely this file's business.

**Compute, approve and pay are three endpoints, not a status PATCH.** Each does
something materially different — building rows, freezing them, and moving money
elsewhere — and a single ``PATCH {status}`` would make "mark it paid" reachable
by anybody who could edit a note.

**A run's detail says who was skipped.** Employees with no salary structure for
the period are left out of the run, which is right — a ₹0 payslip reads as a
decision — but silence about it is not, so the detail carries the list.

**Payslips are read from two routes with different rules.** ``/payslips/mine``
consults no permission and returns only approved or paid runs; the run's own
listing needs the payroll capability. A draft payslip is a working figure that
may be recomputed twice before anybody signs it.
"""

from __future__ import annotations

import calendar
import uuid
from datetime import date
from typing import NoReturn

from fastapi import APIRouter, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession
from app.models import PayRun, Payslip, PayslipLine, SalaryStructure, User
from app.schemas.payrun import (
    CheckOut,
    ComputeIn,
    PaidIn,
    PayslipLineOut,
    PayslipOut,
    RunDetailOut,
    RunIn,
    RunOut,
    VarianceOut,
    VarianceReport,
)
from app.services import payrun as svc
from app.services import payroll as structure_svc
from app.services import payrun_otp

router = APIRouter(prefix="/payruns", tags=["payroll-runs"])


def _fail(error: svc.PayRunError) -> NoReturn:
    raise HTTPException(
        error.status_code, detail={"reason": error.code, "message": error.message}
    )


def _names(db, org_id: uuid.UUID, ids) -> dict[uuid.UUID, tuple[str, str | None]]:
    wanted = {value for value in ids if value is not None}
    if not wanted:
        return {}
    return {
        row[0]: (row[1], row[2])
        for row in db.execute(
            select(User.id, User.full_name, User.employee_code).where(
                User.org_id == org_id, User.id.in_(wanted)
            )
        )
    }


def _run_out(run: PayRun, viewer: User, names: dict) -> RunOut:
    out = RunOut.model_validate(run)
    out.period_label = run.period_label
    out.computed_by_name = names.get(run.computed_by, (None, None))[0]
    out.approved_by_name = names.get(run.approved_by, (None, None))[0]
    out.paid_by_name = names.get(run.paid_by, (None, None))[0]

    manages = svc.can_manage(viewer)
    state = run.status_enum
    out.can_compute = manages and state.is_recomputable
    out.can_approve = manages and state.value == "computed" and run.employee_count > 0
    out.can_pay = manages and state.value == "approved"
    out.can_cancel = manages and state.value not in ("paid", "cancelled")
    out.can_delete = manages
    return out


def _payslip_out(payslip: Payslip, names: dict, *, with_lines: bool = True) -> PayslipOut:
    out = PayslipOut.model_validate(payslip)
    name, code = names.get(payslip.user_id, (None, None))
    out.user_name = name
    out.employee_code = code
    out.period_label = payslip.run.period_label if payslip.run else None
    out.run_status = payslip.run.status if payslip.run else None
    out.lines = (
        [PayslipLineOut.model_validate(line) for line in payslip.lines]
        if with_lines else []
    )
    return out


# --------------------------------------------------------------------------- #
# Employee self-service — before /{run_id} so it is not parsed as an id
# --------------------------------------------------------------------------- #


@router.get("/payslips/mine", response_model=list[PayslipOut])
def my_payslips(viewer: CurrentUser, db: DbSession) -> list[PayslipOut]:
    """Your own payslips, from approved and paid runs only.

    No permission consulted — a person is entitled to their own payslip. Drafts
    are excluded because a working figure that may be recomputed twice before
    anybody signs it is worse than nothing.
    """
    rows = svc.my_payslips(db, viewer)
    names = _names(db, viewer.org_id, [viewer.id])
    return [_payslip_out(row, names) for row in rows]


@router.get("/payslips/of/{user_id}", response_model=list[PayslipOut])
def payslips_of_employee(user_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> list[PayslipOut]:
    """One employee's payslips across every month. For administrators who run payroll."""
    try:
        rows = svc.payslips_of(db, viewer, user_id)
    except svc.PayRunError as error:
        _fail(error)
    names = _names(db, viewer.org_id, [user_id])
    return [_payslip_out(row, names, with_lines=False) for row in rows]


@router.get("/payslips/{payslip_id}", response_model=PayslipOut)
def read_payslip(
    payslip_id: uuid.UUID, viewer: CurrentUser, db: DbSession
) -> PayslipOut:
    try:
        row = svc.get_payslip(db, viewer, payslip_id)
    except svc.PayRunError as error:
        _fail(error)
    return _payslip_out(row, _names(db, viewer.org_id, [row.user_id]))


# --------------------------------------------------------------------------- #
# Runs
# --------------------------------------------------------------------------- #


class OtpConfigIn(BaseModel):
    email: str | None = Field(default=None, max_length=255)


@router.get("/delete-otp/settings")
def get_delete_otp_settings(viewer: CurrentUser, db: DbSession) -> dict:
    """Where the delete OTP goes, and whether mail is set up to send it."""
    try:
        svc._require_manager(viewer)
    except svc.PayRunError as error:
        _fail(error)
    return payrun_otp.get_config(db, viewer.org_id)


@router.put("/delete-otp/settings")
def save_delete_otp_settings(payload: OtpConfigIn, viewer: CurrentUser, db: DbSession) -> dict:
    try:
        svc._require_manager(viewer)
        return payrun_otp.save_email(db, viewer.org_id, payload.email)
    except svc.PayRunError as error:
        _fail(error)
    except payrun_otp.OtpError as error:
        _otp_fail(error)


@router.get("", response_model=list[RunOut])
def list_runs(viewer: CurrentUser, db: DbSession) -> list[RunOut]:
    try:
        rows = svc.list_runs(db, viewer)
    except svc.PayRunError as error:
        _fail(error)
    names = _names(
        db, viewer.org_id,
        [value for row in rows for value in (row.computed_by, row.approved_by, row.paid_by)],
    )
    return [_run_out(row, viewer, names) for row in rows]


@router.post("", response_model=RunOut, status_code=status.HTTP_201_CREATED)
def create_run(
    payload: RunIn, viewer: CurrentUser, request: Request, db: DbSession
) -> RunOut:
    try:
        run = svc.create_run(db, viewer, payload, request=request)
    except svc.PayRunError as error:
        _fail(error)
    return _run_out(run, viewer, {})


@router.get("/{run_id}", response_model=RunDetailOut)
def read_run(run_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> RunDetailOut:
    try:
        run = svc.get_run(db, viewer, run_id)
        payslips = svc.payslips_for_run(db, viewer, run_id)
    except svc.PayRunError as error:
        _fail(error)

    names = _names(
        db, viewer.org_id,
        [p.user_id for p in payslips] + [run.computed_by, run.approved_by, run.paid_by],
    )
    base = _run_out(run, viewer, names)
    out = RunDetailOut(**base.model_dump())
    # Lines omitted from the run listing: a hundred payslips with ten lines each
    # is a megabyte of JSON to render a table of totals.
    out.payslips = [_payslip_out(p, names, with_lines=False) for p in payslips]

    # Who the run left out, and why. Skipping is right; silence about it is not.
    covered = {p.user_id for p in payslips}
    import calendar as _calendar

    period_end = date(
        run.period_year, run.period_month,
        _calendar.monthrange(run.period_year, run.period_month)[1],
    )
    for employee in db.scalars(
        select(User).where(
            User.org_id == viewer.org_id,
            User.is_active.is_(True),
            User.id.not_in(covered or {uuid.uuid4()}),
        ).order_by(User.full_name)
    ):
        if employee.joined_on and employee.joined_on > period_end:
            continue
        if structure_svc.structure_on(db, viewer.org_id, employee.id, period_end):
            continue
        out.skipped.append({
            "user_id": str(employee.id),
            "full_name": employee.full_name,
            "reason": "no salary structure for this period",
        })
    return out


@router.post("/{run_id}/compute", response_model=RunDetailOut)
def compute(
    run_id: uuid.UUID,
    payload: ComputeIn,
    viewer: CurrentUser,
    request: Request,
    db: DbSession,
) -> RunDetailOut:
    """Build every payslip, replacing whatever a previous compute left.

    A replace rather than a merge: merging keeps a payslip for somebody who has
    since left and a line for a loan that closed.
    """
    try:
        svc.compute(
            db, viewer, run_id,
            overrides={o.user_id: o.lop_milli_days for o in payload.overrides},
            request=request,
        )
    except svc.PayRunError as error:
        _fail(error)
    return read_run(run_id, viewer, db)


@router.post("/{run_id}/approve", response_model=RunOut)
def approve(
    run_id: uuid.UUID, viewer: CurrentUser, request: Request, db: DbSession
) -> RunOut:
    """Sign off the figures. Nothing recomputes afterwards."""
    try:
        run = svc.approve(db, viewer, run_id, request=request)
    except svc.PayRunError as error:
        _fail(error)
    return _run_out(run, viewer, _names(db, viewer.org_id, [run.approved_by]))


@router.post("/{run_id}/pay", response_model=RunOut)
def mark_paid(
    run_id: uuid.UUID,
    payload: PaidIn,
    viewer: CurrentUser,
    request: Request,
    db: DbSession,
) -> RunOut:
    """Record that salaries went out, and settle what that implies.

    Loan instalments become paid and expense claims reimbursed — here rather
    than at approval, because both are statements that money moved.
    """
    try:
        run = svc.mark_paid(db, viewer, run_id, payload, request=request)
    except svc.PayRunError as error:
        _fail(error)
    return _run_out(run, viewer, _names(db, viewer.org_id, [run.paid_by]))


@router.post("/{run_id}/cancel", response_model=RunOut)
def cancel(
    run_id: uuid.UUID, viewer: CurrentUser, request: Request, db: DbSession
) -> RunOut:
    """Abandon an unpaid run. Its payslips go with it."""
    try:
        run = svc.cancel(db, viewer, run_id, request=request)
    except svc.PayRunError as error:
        _fail(error)
    return _run_out(run, viewer, {})


def _otp_fail(error: payrun_otp.OtpError) -> NoReturn:
    raise HTTPException(error.status_code, detail={"reason": error.code, "message": error.message})


class DeleteIn(BaseModel):
    otp: str = Field(default="", max_length=12)


@router.post("/{run_id}/delete-otp")
def request_delete_otp(run_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> dict:
    """The OTP to delete this run: mailed to the Payroll settings address, or the temporary code until mail is set up."""
    try:
        svc._require_manager(viewer)
        run = svc.get_run(db, viewer, run_id)
        label = f"{calendar.month_name[run.period_month]} {run.period_year}"
        return payrun_otp.request(db, viewer, run.id, label)
    except svc.PayRunError as error:
        _fail(error)
    except payrun_otp.OtpError as error:
        _otp_fail(error)


@router.post("/{run_id}/delete", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_run(
    run_id: uuid.UUID, payload: DeleteIn, viewer: CurrentUser, request: Request, db: DbSession
) -> None:
    """Remove a run and every payslip in it, once the OTP is right. A paid run's settlements are reopened."""
    try:
        svc._require_manager(viewer)
        run = svc.get_run(db, viewer, run_id)
        payrun_otp.check(db, viewer, run.id, payload.otp)
        svc.delete_run(db, viewer, run_id, request=request)
    except svc.PayRunError as error:
        _fail(error)
    except payrun_otp.OtpError as error:
        _otp_fail(error)


# --------------------------------------------------------------------------- #
# Before and after computing
#
# Two read-only reports either side of the compute step. Neither writes
# anything, and neither gates anything: a payroll manager decides, and these
# exist so the decision is made with the facts rather than after payday.
# --------------------------------------------------------------------------- #

#: How many names one check carries back. The count is exact; the list is a
#: sample, because a check naming four hundred people is a wall nobody reads.
MAX_CHECK_NAMES = 40


@router.get("/{run_id}/readiness", response_model=list[CheckOut])
def readiness(run_id: uuid.UUID, viewer: CurrentUser, db: DbSession) -> list[CheckOut]:
    """The pre-payroll checklist: what to fix before computing this month."""
    try:
        checks = svc.readiness(db, viewer, run_id)
    except svc.PayRunError as error:
        _fail(error)
    return [
        CheckOut(
            key=check.key,
            title=check.title,
            severity=check.severity,
            detail=check.detail,
            count=check.count,
            names=check.names[:MAX_CHECK_NAMES],
        )
        for check in checks
    ]


@router.get("/{run_id}/variance", response_model=VarianceReport)
def variance(
    run_id: uuid.UUID,
    viewer: CurrentUser,
    db: DbSession,
    threshold_percent: float = Query(default=10.0, ge=0, le=100),
) -> VarianceReport:
    """What moved since last month, per employee, and why.

    The check a payroll manager runs before approving. The exceptions list
    answers "is anything wrong"; this answers "is anything *different*, and do
    I know why" — which is the question that catches a fat-fingered override.
    """
    try:
        moved, steady = svc.variance(db, viewer, run_id, threshold_percent=threshold_percent)
        run = svc.get_run(db, viewer, run_id)
    except svc.PayRunError as error:
        _fail(error)

    previous = db.scalar(
        select(PayRun)
        .where(
            PayRun.org_id == viewer.org_id,
            PayRun.id != run.id,
            PayRun.status != "cancelled",
            (PayRun.period_year * 12 + PayRun.period_month)
            < (run.period_year * 12 + run.period_month),
        )
        .order_by((PayRun.period_year * 12 + PayRun.period_month).desc())
        .limit(1)
    )

    return VarianceReport(
        previous_period=(
            f"{previous.period_year}-{previous.period_month:02d}" if previous else None
        ),
        threshold_percent=threshold_percent,
        moved=[
            VarianceOut(
                user_id=row.user_id, name=row.name,
                previous_net=row.previous_net, current_net=row.current_net,
                previous_gross=row.previous_gross, current_gross=row.current_gross,
                delta=row.delta, percent=row.percent, reasons=row.reasons,
            )
            for row in moved
        ],
        unchanged=len(steady),
        total_delta=sum(row.delta for row in moved) + sum(row.delta for row in steady),
    )
