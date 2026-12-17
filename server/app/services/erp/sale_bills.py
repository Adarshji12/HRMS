"""Sale bills raised against a ledger (or a walk-in customer), and the purchase, return, receive and issue documents
that share the table.

A bill is saved with its lines and totals, and moves stock for the documents that have stock behind them (see
``STOCK_EFFECT``). It does not yet post to the ledger's balance.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta

from fastapi import Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import (
    ErpItem, ErpLedger, ErpPurchaseOrder, ErpPurchaseOrderLine, ErpSaleBill, ErpSaleBillLine, ErpWalkinCustomer, ErpWarehouse, MovementKind, PoStatus,
)
from app.schemas import erp as S
from app.services.erp import bill_series, doc_stock
from app.services.erp.common import ZERO, ErpError, get_owned, money, next_number, price_line, qty, record_audit, require

WALKIN_NAME = "Walk-in Customer"


def _line_out(line: ErpSaleBillLine) -> dict:
    return {
        "id": str(line.id), "line_no": line.line_no, "item_id": str(line.item_id) if line.item_id else None,
        "description": line.description, "lot_no": line.lot_no, "quantity": str(line.quantity), "free_qty": str(line.free_qty),
        "uom": line.uom, "mrp": str(line.mrp), "rate": str(line.rate), "discount_percent": str(line.discount_percent),
        "discount_amount": str(line.discount_amount), "gst_percent": str(line.gst_percent),
        "taxable": str(line.taxable), "tax": str(line.tax), "amount": str(line.amount),
        "po_line_id": str(line.po_line_id) if line.po_line_id else None,
    }


def _party_facts(db: Session, bill: ErpSaleBill) -> tuple[str | None, str | None]:
    """The party's city and mobile, as the register shows them."""
    if bill.ledger_id and (led := db.get(ErpLedger, bill.ledger_id)):
        return led.city, led.mobile
    if bill.walkin_id and (w := db.get(ErpWalkinCustomer, bill.walkin_id)):
        return None, w.mobile
    return None, None


def _out(db: Session, bill: ErpSaleBill, *, lines: bool) -> dict:
    wh = db.get(ErpWarehouse, bill.warehouse_id) if bill.warehouse_id else None
    party = _party_facts(db, bill)
    out = {
        "id": str(bill.id), "number": bill.number, "bill_date": bill.bill_date.isoformat(), "bill_type": bill.bill_type,
        "ledger_id": str(bill.ledger_id) if bill.ledger_id else None, "walkin_id": str(bill.walkin_id) if bill.walkin_id else None,
        "party_name": bill.party_name, "doc_type": bill.doc_type, "valid_till": bill.valid_till.isoformat() if bill.valid_till else None, "against_number": bill.against_number,
        "supplier_inv_no": bill.supplier_inv_no, "supplier_inv_date": bill.supplier_inv_date.isoformat() if bill.supplier_inv_date else None,
        "due_date": bill.due_date.isoformat() if bill.due_date else None, "balance": str(bill.grand_total - (bill.amount_settled or ZERO)),
        "status": bill.status, "station": party[0], "mobile": party[1], "warehouse_id": str(bill.warehouse_id) if bill.warehouse_id else None,
        "warehouse_name": wh.name if wh else None, "sub_total": str(bill.sub_total), "discount_total": str(bill.discount_total),
        "tax_total": str(bill.tax_total), "grand_total": str(bill.grand_total), "notes": bill.notes,
        "created_at": bill.created_at.isoformat(),
    }
    if lines:
        rows = db.scalars(select(ErpSaleBillLine).where(ErpSaleBillLine.bill_id == bill.id).order_by(ErpSaleBillLine.line_no))
        out["lines"] = [_line_out(r) for r in rows]
    return out


#: Which bill series numbers each kind of document.
SERIES_KEY = {"quotation": "quotation", "return": "credit_note", "issue": "stock_issue", "purchase": "purchase_bill",
              "purchase_return": "debit_note", "receive": "stock_receive"}


def _receive_against_orders(db: Session, viewer: User, payload: S.SaleBillIn) -> None:
    """A purchase bill brought in from pending orders receives those order lines, so they stop being pending."""
    from app.services.erp.purchase import _refresh_po_status

    touched: dict[uuid.UUID, ErpPurchaseOrder] = {}
    for ln in payload.lines:
        if not ln.po_line_id:
            continue
        po_line = db.get(ErpPurchaseOrderLine, ln.po_line_id)
        po = db.get(ErpPurchaseOrder, po_line.order_id) if po_line else None
        if po_line is None or po is None or po.org_id != viewer.org_id:
            raise ErpError("bad_order_line", "That order line was not found.", 422)
        po_line.received_qty = min(po_line.quantity, po_line.received_qty + qty(ln.quantity) + qty(ln.free_qty))
        touched[po.id] = po
    db.flush()
    for po in touched.values():
        db.refresh(po)
        # An order still being approved only has its quantities updated; its status is the approval's to move.
        if PoStatus(po.status).is_receivable:
            _refresh_po_status(po)


def _unreceive_orders(db: Session, lines: list[ErpSaleBillLine]) -> None:
    """The opposite of `_receive_against_orders`: the order quantities a purchase bill received are given back."""
    from app.services.erp.purchase import _refresh_po_status

    touched: dict[uuid.UUID, ErpPurchaseOrder] = {}
    for ln in lines:
        po_line = db.get(ErpPurchaseOrderLine, ln.po_line_id) if ln.po_line_id else None
        if po_line is None:
            continue
        po_line.received_qty = max(ZERO, qty(po_line.received_qty - ln.quantity - ln.free_qty))
        touched[po_line.order_id] = db.get(ErpPurchaseOrder, po_line.order_id)
    db.flush()
    for po in touched.values():
        db.refresh(po)
        if PoStatus(po.status).is_receivable:
            _refresh_po_status(po)


#: Stock direction and movement kind for each document: purchase and receive bring stock in; a purchase return, a
#: stock issue take it out; a sale return brings it back. A quotation moves nothing. A sale itself is an invoice, which
#: takes its stock when it is posted.
STOCK_EFFECT = {"purchase": (1, MovementKind.GRN), "receive": (1, MovementKind.GRN), "return": (1, MovementKind.RETURN),
                "purchase_return": (-1, MovementKind.ISSUE), "issue": (-1, MovementKind.ISSUE)}


def _move_stock(db: Session, viewer: User, bill: ErpSaleBill, payload: S.SaleBillIn) -> None:
    effect = STOCK_EFFECT.get(bill.doc_type)
    if effect is None:
        return
    direction, kind = effect
    lines = [(ln.item_id, qty(ln.quantity) + (qty(ln.free_qty) if direction > 0 else ZERO),
              money(ln.rate) if direction > 0 else None) for ln in payload.lines]
    doc_stock.move_lines(db, viewer, lines=lines, direction=direction, kind=kind, ref_type="sale_bill", ref_id=bill.id,
                         ref_number=bill.number, warehouse_id=bill.warehouse_id)


def list_bills(db: Session, viewer: User, *, q: str | None = None, date_from: date | None = None, date_to: date | None = None, doc_type: str = "bill") -> list[dict]:
    require(viewer, "can_manage_billing")
    stmt = select(ErpSaleBill).where(ErpSaleBill.org_id == viewer.org_id, ErpSaleBill.doc_type == doc_type)
    if date_from:
        stmt = stmt.where(ErpSaleBill.bill_date >= date_from)
    if date_to:
        stmt = stmt.where(ErpSaleBill.bill_date <= date_to)
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(ErpSaleBill.number).like(like), func.lower(ErpSaleBill.party_name).like(like)))
    bills = list(db.scalars(stmt.order_by(ErpSaleBill.bill_date.desc(), ErpSaleBill.created_at.desc()).limit(500)))
    qtys = {}
    if bills and doc_type in ("issue", "receive"):
        qtys = dict(db.execute(select(ErpSaleBillLine.bill_id, func.sum(ErpSaleBillLine.quantity))
                               .where(ErpSaleBillLine.bill_id.in_([b.id for b in bills])).group_by(ErpSaleBillLine.bill_id)).all())
    out = [_out(db, b, lines=False) for b in bills]
    for row, b in zip(out, bills):
        if b.id in qtys:
            row["qty_total"] = str(qtys[b.id])
    return out


def get_bill(db: Session, viewer: User, bill_id: uuid.UUID) -> dict:
    require(viewer, "can_manage_billing")
    return _out(db, get_owned(db, ErpSaleBill, viewer.org_id, bill_id, "sale bill"), lines=True)


def create_bill(db: Session, viewer: User, payload: S.SaleBillIn, request: Request | None = None) -> dict:
    require(viewer, "can_manage_billing")
    ledger = get_owned(db, ErpLedger, viewer.org_id, payload.ledger_id, "ledger") if payload.ledger_id else None
    walkin = get_owned(db, ErpWalkinCustomer, viewer.org_id, payload.walkin_id, "walk-in customer") if payload.walkin_id else None
    issue = payload.doc_type in ("issue", "receive")
    if issue:
        if not (payload.issued_to or "").strip():
            raise ErpError("issued_to_required", "Say who the stock is received from." if payload.doc_type == "receive" else "Say who the stock is issued to.", 422)
    elif payload.doc_type in ("purchase", "purchase_return") and ledger is None:
        raise ErpError("party_required", "Choose the supplier.", 422)
    elif ledger is None and walkin is None and not payload.walkin_bill:
        raise ErpError("party_required", "Choose the party.", 422)
    if payload.warehouse_id:
        get_owned(db, ErpWarehouse, viewer.org_id, payload.warehouse_id, "store")
    on = payload.bill_date or date.today()
    series_key = SERIES_KEY.get(payload.doc_type)
    purchase = payload.doc_type == "purchase"
    number = (bill_series.issue_number(db, viewer.org_id, series_key, on) if series_key
              else next_number(db, viewer.org_id, "SB", on))
    inv_date = payload.supplier_inv_date or on if purchase else None
    due = (inv_date + timedelta(days=ledger.credit_days or 0)) if purchase and ledger and payload.bill_type == "credit" and inv_date else None
    bill = ErpSaleBill(
        org_id=viewer.org_id, number=number, bill_date=on, bill_type=payload.bill_type, doc_type=payload.doc_type, valid_till=payload.valid_till,
        against_number=(payload.against_number or "").strip() or None,
        supplier_inv_no=(payload.supplier_inv_no or "").strip() or None if purchase else None,
        supplier_inv_date=inv_date, due_date=due,
        ledger_id=ledger.id if ledger else None, walkin_id=walkin.id if walkin else None,
        party_name=(payload.issued_to or "").strip() if issue else ledger.name if ledger else (walkin.name if walkin else WALKIN_NAME),
        warehouse_id=payload.warehouse_id, notes=(payload.notes or "").strip() or None, created_by=viewer.id,
        status="draft" if purchase and payload.draft else "open",
    )
    db.add(bill)
    db.flush()
    sub, disc, tax, grand = ZERO, ZERO, ZERO, ZERO
    for n, line in enumerate(payload.lines, start=1):
        item = get_owned(db, ErpItem, viewer.org_id, line.item_id, "item") if line.item_id else None
        gross = money(qty(line.quantity) * money(line.rate))
        priced = price_line(line.quantity, line.rate, line.gst_percent, line.discount_percent, line.discount_amount)
        db.add(ErpSaleBillLine(
            org_id=viewer.org_id, bill_id=bill.id, line_no=n, item_id=item.id if item else None, description=line.description.strip(),
            lot_no=(line.lot_no or "").strip() or None, quantity=qty(line.quantity), free_qty=qty(line.free_qty),
            uom=line.uom or (item.uom if item else None), mrp=money(line.mrp), rate=money(line.rate),
            discount_percent=line.discount_percent, discount_amount=money(line.discount_amount), gst_percent=line.gst_percent,
            taxable=priced["taxable_value"], tax=priced["tax_amount"], amount=priced["amount"],
            po_line_id=line.po_line_id if purchase else None,
        ))
        sub += priced["taxable_value"]
        disc += gross - priced["taxable_value"]
        tax += priced["tax_amount"]
        grand += priced["amount"]
    bill.sub_total, bill.discount_total, bill.tax_total, bill.grand_total = money(sub), money(disc), money(tax), money(grand)
    db.flush()
    if not (purchase and payload.draft):
        if purchase:
            _receive_against_orders(db, viewer, payload)
        _move_stock(db, viewer, bill, payload)
    record_audit(db, viewer, "sale_bill.create", bill, request=request, detail={"number": number, "total": str(bill.grand_total)})
    db.commit()
    return _out(db, bill, lines=True)


QUOTATION_STATUSES = ("open", "sent", "accepted", "rejected", "expired", "failed")


def _quotation(db: Session, viewer: User, bill_id: uuid.UUID) -> ErpSaleBill:
    bill = get_owned(db, ErpSaleBill, viewer.org_id, bill_id, "quotation")
    if bill.doc_type != "quotation":
        raise ErpError("not_a_quotation", "Only a quotation can be changed this way.", 422)
    return bill


def update_quotation(db: Session, viewer: User, bill_id: uuid.UUID, payload: S.SaleBillIn, request: Request | None = None) -> dict:
    """Save changes to a saved document: its date, narration and lines. The party and the number stay as they were.

    A quotation moves nothing, so its lines are simply replaced. A purchase, purchase return, sale return, stock
    receive or stock issue first takes back what it moved in stock, then moves the new lines, so the item's stock
    ends up as if the document had been entered this way to begin with. Both happen in one transaction: if the new
    lines cannot be moved (not enough stock, say) nothing is saved."""
    require(viewer, "can_manage_billing")
    bill = get_owned(db, ErpSaleBill, viewer.org_id, bill_id, "bill")
    if bill.doc_type not in ("quotation", *STOCK_EFFECT):
        raise ErpError("not_editable", "This document cannot be changed this way.", 422)
    purchase = bill.doc_type == "purchase"
    #: Documents that moved stock when saved, and so move it again when changed.
    stocked = bill.doc_type in STOCK_EFFECT
    if not payload.lines:
        raise ErpError("lines_required", "Add at least one item.", 422)
    olds = list(db.scalars(select(ErpSaleBillLine).where(ErpSaleBillLine.bill_id == bill.id)))
    was_draft = bill.status == "draft"
    if stocked and not was_draft:
        # Take back what the document did (its stock, and for a purchase the order quantities it received), then do
        # it again with the new lines.
        doc_stock.reverse(db, viewer, ref_type="sale_bill", ref_id=bill.id, ref_number=bill.number, reason=f"{bill.number} edited")
        if purchase:
            _unreceive_orders(db, olds)
    if purchase:
        bill.status = "draft" if payload.draft else "open"
        bill.bill_type = payload.bill_type
        bill.warehouse_id = payload.warehouse_id or bill.warehouse_id
        bill.supplier_inv_no = (payload.supplier_inv_no or "").strip() or None
        bill.supplier_inv_date = payload.supplier_inv_date or payload.bill_date or bill.bill_date
        ledger = db.get(ErpLedger, bill.ledger_id) if bill.ledger_id else None
        bill.due_date = (bill.supplier_inv_date + timedelta(days=ledger.credit_days or 0)) if ledger and bill.bill_type == "credit" and bill.supplier_inv_date else None
    elif stocked:
        bill.warehouse_id = payload.warehouse_id or bill.warehouse_id
        bill.bill_type = payload.bill_type
        if bill.doc_type in ("return", "purchase_return"):
            bill.against_number = (payload.against_number or "").strip() or None
        if bill.doc_type in ("issue", "receive"):
            who = (payload.issued_to or "").strip()
            if not who:
                raise ErpError("issued_to_required", "Say who the stock is received from." if bill.doc_type == "receive" else "Say who the stock is issued to.", 422)
            bill.party_name = who
    bill.bill_date = payload.bill_date or bill.bill_date
    if bill.doc_type == "quotation":
        bill.valid_till = payload.valid_till
    bill.notes = (payload.notes or "").strip() or None
    for old in olds:
        db.delete(old)
    db.flush()
    sub, disc, tax, grand = ZERO, ZERO, ZERO, ZERO
    for n, line in enumerate(payload.lines, start=1):
        item = get_owned(db, ErpItem, viewer.org_id, line.item_id, "item") if line.item_id else None
        gross = money(qty(line.quantity) * money(line.rate))
        priced = price_line(line.quantity, line.rate, line.gst_percent, line.discount_percent, line.discount_amount)
        db.add(ErpSaleBillLine(
            org_id=viewer.org_id, bill_id=bill.id, line_no=n, item_id=item.id if item else None, description=line.description.strip(),
            lot_no=(line.lot_no or "").strip() or None, quantity=qty(line.quantity), free_qty=qty(line.free_qty),
            uom=line.uom or (item.uom if item else None), mrp=money(line.mrp), rate=money(line.rate),
            discount_percent=line.discount_percent, discount_amount=money(line.discount_amount), gst_percent=line.gst_percent,
            taxable=priced["taxable_value"], tax=priced["tax_amount"], amount=priced["amount"],
            po_line_id=line.po_line_id if purchase else None,
        ))
        sub += priced["taxable_value"]
        disc += gross - priced["taxable_value"]
        tax += priced["tax_amount"]
        grand += priced["amount"]
    bill.sub_total, bill.discount_total, bill.tax_total, bill.grand_total = money(sub), money(disc), money(tax), money(grand)
    if stocked and not (purchase and payload.draft):
        db.flush()
        if purchase:
            _receive_against_orders(db, viewer, payload)
        _move_stock(db, viewer, bill, payload)
    record_audit(db, viewer, "sale_bill.update", bill, request=request, detail={"number": bill.number, "total": str(bill.grand_total)})
    db.commit()
    return _out(db, bill, lines=True)


def set_quotation_status(db: Session, viewer: User, bill_id: uuid.UUID, status: str, request: Request | None = None) -> dict:
    require(viewer, "can_manage_billing")
    bill = _quotation(db, viewer, bill_id)
    if status not in QUOTATION_STATUSES:
        raise ErpError("bad_status", "Choose Sent, Accepted, Rejected, Expired or Failed to send.", 422)
    bill.status = status
    record_audit(db, viewer, "sale_bill.status", bill, request=request, detail={"number": bill.number, "status": status})
    db.commit()
    return _out(db, bill, lines=True)
