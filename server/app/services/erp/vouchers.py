"""Receipt and payment vouchers: balanced debit and credit lines posted to ledgers.

A voucher must balance (total debits equal total credits) and carries a number from its own yearly series
(``RCP/26-27/0001``, ``PAY/26-27/0001``). A posted voucher can be corrected in place — its lines, date,
narration and the bills it settles — keeping its number, with the change written to the audit log; it can also be
cancelled, and the book keeps the cancelled row, marked, so a number is never reused. A ledger's balance is its
opening balance plus every posted voucher line.
"""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import (
    ErpCustomerAccount, ErpInvoice, ErpLedger, ErpSaleBill, ErpVoucher, ErpVoucherAllocation, ErpVoucherLine, InvoiceKind,
    InvoiceStatus,
)
from app.schemas import erp as S
from app.services.erp import bill_series
from app.services.erp.common import (
    ZERO, ErpError, get_owned, next_number, peek_number, record_audit, require, require_reason, user_names,
)

PREFIX = {"receipt": "RCP", "payment": "PAY"}
CENT = Decimal("0.01")


def _kind(voucher_type: str) -> str:
    if voucher_type not in PREFIX:
        raise ErpError("bad_type", "A voucher is a receipt or a payment.")
    return voucher_type


def _balance(opening: Decimal, opening_type: str, debit: Decimal, credit: Decimal) -> tuple[str, str]:
    signed = (opening if opening_type == "dr" else -opening) + (debit or ZERO) - (credit or ZERO)
    return str(abs(signed).quantize(CENT)), "dr" if signed >= 0 else "cr"


def ledger_balance(db: Session, viewer: User, ledger_id: uuid.UUID) -> dict:
    """What the ledger stands at now: its opening balance and every posted voucher line."""
    ledger = get_owned(db, ErpLedger, viewer.org_id, ledger_id, "ledger")
    debit, credit = db.execute(
        select(func.coalesce(func.sum(ErpVoucherLine.debit), 0), func.coalesce(func.sum(ErpVoucherLine.credit), 0))
        .join(ErpVoucher, ErpVoucher.id == ErpVoucherLine.voucher_id)
        .where(ErpVoucherLine.ledger_id == ledger.id, ErpVoucher.status == "posted")
    ).one()
    amount, side = _balance(ledger.opening_balance or ZERO, ledger.opening_type, Decimal(debit), Decimal(credit))
    return {"ledger_id": str(ledger.id), "name": ledger.name, "balance": amount, "side": side}


def _money(value) -> str:
    return str(Decimal(value or 0).quantize(CENT))


def _party_side(voucher_type: str) -> str:
    """The side the party sits on: a receipt credits the payer, a payment debits the payee."""
    return "cr" if voucher_type == "receipt" else "dr"


def pending_documents(
    db: Session, viewer: User, voucher_type: str, ledger_id: uuid.UUID, voucher_id: uuid.UUID | None = None,
) -> list[dict]:
    """What a party still owes, or is still owed, for a receipt or a payment to settle.

    A receipt settles the customer's sale invoices and sale bills; a payment settles the supplier's purchase bills.
    Each row carries what is pending now, so the form can offer it and the save can refuse more. With
    ``voucher_id`` (a voucher being edited), what that voucher already settled counts as pending again.
    """
    _kind(voucher_type)
    ledger = get_owned(db, ErpLedger, viewer.org_id, ledger_id, "ledger")
    back: dict[tuple[str, str], Decimal] = {}
    if voucher_id is not None:
        own = get_owned(db, ErpVoucher, viewer.org_id, voucher_id, "voucher")
        if own.status == "posted":
            for al in own.allocations:
                key = (al.doc_type, str(al.doc_id))
                back[key] = back.get(key, ZERO) + al.amount
    out: list[dict] = []
    if voucher_type == "receipt":
        # A customer account made from this ledger, or one carrying the same name from before the ledger existed.
        from app.models import CrmCustomer

        customers = {a.customer_id for a in db.scalars(select(ErpCustomerAccount).where(
            ErpCustomerAccount.org_id == viewer.org_id, ErpCustomerAccount.ledger_id == ledger.id))}
        customers |= {c.id for c in db.scalars(select(CrmCustomer).where(
            CrmCustomer.org_id == viewer.org_id, func.lower(CrmCustomer.name) == ledger.name.strip().lower()))}
        if customers:
            for inv in db.scalars(select(ErpInvoice).where(
                ErpInvoice.org_id == viewer.org_id, ErpInvoice.customer_id.in_(customers),
                ErpInvoice.status == InvoiceStatus.POSTED.value,
                ErpInvoice.kind.notin_([InvoiceKind.PROFORMA.value, InvoiceKind.CREDIT_NOTE.value]),
            ).order_by(ErpInvoice.invoice_date, ErpInvoice.created_at)):
                pending = inv.outstanding + back.get(("invoice", str(inv.id)), ZERO)
                if pending > 0:
                    out.append({"doc_type": "invoice", "id": str(inv.id), "number": inv.number, "date": inv.invoice_date.isoformat(),
                                "due_date": inv.due_date.isoformat() if inv.due_date else None,
                                "total": _money(inv.grand_total), "pending": _money(pending)})
    doc = "bill" if voucher_type == "receipt" else "purchase"
    for b in db.scalars(select(ErpSaleBill).where(
        ErpSaleBill.org_id == viewer.org_id, ErpSaleBill.ledger_id == ledger.id, ErpSaleBill.doc_type == doc,
        ErpSaleBill.status != "cancelled",
    ).order_by(ErpSaleBill.bill_date, ErpSaleBill.created_at)):
        pending = b.grand_total - (b.amount_settled or ZERO) + back.get(("sale_bill", str(b.id)), ZERO)
        if pending > 0:
            out.append({"doc_type": "sale_bill", "id": str(b.id), "number": b.number, "date": b.bill_date.isoformat(),
                        "due_date": b.due_date.isoformat() if b.due_date else None,
                        "total": _money(b.grand_total), "pending": _money(pending)})
    out.sort(key=lambda r: (r["date"], r["number"] or ""))
    return out


def _apply_allocations(db: Session, viewer: User, voucher: ErpVoucher, payload: S.VoucherIn) -> None:
    """Settle the named bills with this voucher: each within what is pending, and all within the party's amount."""
    if not payload.allocations:
        return
    side = _party_side(voucher.voucher_type)
    party_lines = [ln for ln in payload.lines if ln.entry == side]
    party_total = sum((ln.amount for ln in party_lines), ZERO)
    allowed: dict[tuple[str, uuid.UUID], Decimal] = {}
    for ledger_id in {ln.ledger_id for ln in party_lines}:
        for row in pending_documents(db, viewer, voucher.voucher_type, ledger_id):
            allowed[(row["doc_type"], uuid.UUID(row["id"]))] = Decimal(row["pending"])
    asked: dict[tuple[str, uuid.UUID], Decimal] = {}
    for al in payload.allocations:
        key = (al.doc_type, al.doc_id)
        if key not in allowed:
            raise ErpError("bad_allocation", "A bill on this voucher is not pending for this party.", 422)
        asked[key] = asked.get(key, ZERO) + al.amount
    for key, amount in asked.items():
        if amount > allowed[key]:
            raise ErpError("over_allocation", f"\u20b9{amount:,.2f} is more than the \u20b9{allowed[key]:,.2f} pending on a bill.", 422)
    total = sum(asked.values(), ZERO)
    if total > party_total:
        raise ErpError("allocation_exceeds", f"The bills add up to {total}, more than the {party_total} on this voucher.", 422)
    for (kind, doc_id), amount in asked.items():
        if kind == "invoice":
            inv = db.get(ErpInvoice, doc_id)
            inv.amount_received = (inv.amount_received or ZERO) + amount
            number = inv.number
        else:
            bill = db.get(ErpSaleBill, doc_id)
            bill.amount_settled = (bill.amount_settled or ZERO) + amount
            number = bill.number
        voucher.allocations.append(ErpVoucherAllocation(org_id=viewer.org_id, doc_type=kind, doc_id=doc_id, doc_number=number, amount=amount))


def _release_allocations(db: Session, v: ErpVoucher) -> None:
    """A cancelled voucher gives back what it had settled: the bills owe, or are owed, again."""
    for al in v.allocations:
        if al.doc_type == "invoice":
            inv = db.get(ErpInvoice, al.doc_id)
            if inv is not None:
                inv.amount_received = max(ZERO, (inv.amount_received or ZERO) - al.amount)
        else:
            bill = db.get(ErpSaleBill, al.doc_id)
            if bill is not None:
                bill.amount_settled = max(ZERO, (bill.amount_settled or ZERO) - al.amount)


def _row(db: Session, v: ErpVoucher, names: dict[uuid.UUID, str]) -> dict:
    ids = {ln.ledger_id for ln in v.lines}
    ledgers = {l.id: l for l in db.scalars(select(ErpLedger).where(ErpLedger.id.in_(ids)))}
    side = _party_side(v.voucher_type)
    party = [ledgers[ln.ledger_id].name for ln in v.lines if ln.entry == side]
    return {
        "id": str(v.id), "voucher_type": v.voucher_type, "number": v.number,
        "voucher_date": v.voucher_date.isoformat(),
        "party": ", ".join(dict.fromkeys(party)) or "-",
        "narration": v.narration, "amount": _money(v.amount), "status": v.status,
        "debit": _money(v.amount) if side == "dr" else "0.00",
        "credit": _money(v.amount) if side == "cr" else "0.00",
        "entered_at": v.created_at.isoformat() if v.created_at else None,
        "entered_by": names.get(v.created_by) if v.created_by else None,
        "cancel_reason": v.cancel_reason,
        "allocations": [{"doc_type": a.doc_type, "doc_id": str(a.doc_id), "doc_number": a.doc_number, "amount": _money(a.amount)} for a in v.allocations],
        "postings": [
            {
                "ledger_id": str(ln.ledger_id), "ledger": ledgers[ln.ledger_id].name,
                "station": ledgers[ln.ledger_id].station, "entry": ln.entry,
                "debit": _money(ln.debit), "credit": _money(ln.credit), "narration": ln.narration,
            }
            for ln in v.lines
        ],
    }


def list_vouchers(
    db: Session, viewer: User, voucher_type: str, *, start: date | None = None, end: date | None = None,
) -> list[dict]:
    _kind(voucher_type)
    stmt = select(ErpVoucher).where(ErpVoucher.org_id == viewer.org_id, ErpVoucher.voucher_type == voucher_type)
    if start:
        stmt = stmt.where(ErpVoucher.voucher_date >= start)
    if end:
        stmt = stmt.where(ErpVoucher.voucher_date <= end)
    rows = db.scalars(stmt.order_by(ErpVoucher.voucher_date.desc(), ErpVoucher.created_at.desc())).all()
    names = user_names(db, viewer.org_id, [r.created_by for r in rows])
    return [_row(db, r, names) for r in rows]


def get_voucher(db: Session, viewer: User, voucher_id: uuid.UUID) -> dict:
    v = get_owned(db, ErpVoucher, viewer.org_id, voucher_id, "voucher")
    return _row(db, v, user_names(db, viewer.org_id, [v.created_by]))


def next_voucher_number(db: Session, viewer: User, voucher_type: str, on: date) -> dict:
    return {"number": bill_series.peek_number(db, viewer.org_id, _kind(voucher_type), on)}


def _checked_total(db: Session, viewer: User, payload: S.VoucherIn) -> Decimal:
    """The voucher's amount, once its ledgers exist and its debits equal its credits."""
    ids = {ln.ledger_id for ln in payload.lines}
    found = {
        l.id for l in db.scalars(select(ErpLedger).where(ErpLedger.org_id == viewer.org_id, ErpLedger.id.in_(ids)))
    }
    if found != ids:
        raise ErpError("bad_ledger", "One of the ledgers on this voucher does not exist.")
    debit = sum((ln.amount for ln in payload.lines if ln.entry == "dr"), ZERO)
    credit = sum((ln.amount for ln in payload.lines if ln.entry == "cr"), ZERO)
    if debit == 0 or credit == 0:
        raise ErpError("one_sided", "A voucher needs at least one debit line and one credit line.")
    if debit != credit:
        raise ErpError("unbalanced", f"Debits ({debit}) and credits ({credit}) must be equal.")
    return debit


def _lines(viewer: User, voucher: ErpVoucher, payload: S.VoucherIn) -> None:
    for order, ln in enumerate(payload.lines):
        voucher.lines.append(ErpVoucherLine(
            org_id=viewer.org_id, ledger_id=ln.ledger_id, sort_order=order, entry=ln.entry, narration=ln.narration,
            debit=ln.amount if ln.entry == "dr" else ZERO, credit=ln.amount if ln.entry == "cr" else ZERO,
        ))


def create_voucher(
    db: Session, viewer: User, voucher_type: str, payload: S.VoucherIn, request: Request | None = None,
) -> dict:
    require(viewer, "can_manage_billing")
    _kind(voucher_type)
    debit = _checked_total(db, viewer, payload)
    voucher = ErpVoucher(
        org_id=viewer.org_id, voucher_type=voucher_type, voucher_date=payload.voucher_date,
        number=bill_series.issue_number(db, viewer.org_id, voucher_type, payload.voucher_date),
        narration=payload.narration, amount=debit, created_by=viewer.id,
    )
    _lines(viewer, voucher, payload)
    db.add(voucher)
    db.flush()
    _apply_allocations(db, viewer, voucher, payload)
    record_audit(db, viewer, f"voucher.{voucher_type}.created", voucher, request=request, detail={"amount": str(debit)})
    db.commit()
    return get_voucher(db, viewer, voucher.id)


def update_voucher(
    db: Session, viewer: User, voucher_id: uuid.UUID, payload: S.VoucherIn, request: Request | None = None,
) -> dict:
    """Correct a posted voucher in place. It keeps its number, so the new date must stay in the same numbering
    year; the bills it settled are given back first and the new ones settled, all in one transaction."""
    require(viewer, "can_manage_billing")
    v = get_owned(db, ErpVoucher, viewer.org_id, voucher_id, "voucher")
    if v.status != "posted":
        raise ErpError("not_posted", "A cancelled voucher cannot be edited.", 409)
    if not bill_series.same_numbering_year(db, viewer.org_id, v.voucher_type, v.voucher_date, payload.voucher_date):
        raise ErpError("other_year", "The date is in a different year from the voucher's number. "
                       "Cancel this voucher and enter a new one on that date instead.", 422)
    before = {"date": v.voucher_date.isoformat(), "amount": str(v.amount),
              "lines": [[str(ln.ledger_id), ln.entry, str(ln.debit or ln.credit)] for ln in v.lines]}
    debit = _checked_total(db, viewer, payload)
    _release_allocations(db, v)
    v.allocations.clear()
    v.lines.clear()
    db.flush()
    v.voucher_date = payload.voucher_date
    v.narration = payload.narration
    v.amount = debit
    _lines(viewer, v, payload)
    db.flush()
    _apply_allocations(db, viewer, v, payload)
    record_audit(db, viewer, f"voucher.{v.voucher_type}.edited", v, request=request,
                 detail={"before": before, "amount": str(debit)})
    db.commit()
    return get_voucher(db, viewer, v.id)


def cancel_voucher(
    db: Session, viewer: User, voucher_id: uuid.UUID, reason: str | None, request: Request | None = None,
) -> dict:
    require(viewer, "can_manage_billing")
    v = get_owned(db, ErpVoucher, viewer.org_id, voucher_id, "voucher")
    if v.status == "cancelled":
        raise ErpError("already_cancelled", "This voucher is already cancelled.", 409)
    v.cancel_reason = require_reason(reason, "voucher is being cancelled")
    v.status = "cancelled"
    _release_allocations(db, v)
    record_audit(db, viewer, f"voucher.{v.voucher_type}.cancelled", v, request=request, detail={"reason": v.cancel_reason})
    db.commit()
    return get_voucher(db, viewer, v.id)
