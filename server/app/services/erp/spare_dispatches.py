"""Dispatch Master → Stock: fresh spares sent out, kept as a register of their own.

Stock entries and Dispatch Detail entries share this table (``kind``). A dispatch
is taken from one Stock entry (``stock_id``); a Stock entry's available quantity is
what was received, less what was dispatched from it, plus what came back from the
TRC repaired or replaced. Nothing here touches the ERP's items or stock ledger. Ageing is not stored: it is the days since dispatch while the spare
has not been returned, worked out when the list is read.
"""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import ErpSpareDispatch, ErpSpareReturn, ErpTrcReceipt
from app.schemas import erp as S
from app.services.erp.common import ErpError, get_owned, next_number, peek_number, record_audit, require_menu_or, row_dict

#: Dispatch Detail's D.C numbers: SDC/26-27/0001. Not "DC", which the ERP's sales
#: dispatch challans already count in, so the two never look alike.
DC_SERIES = "SDC"


def peek_dc_number(db: Session, viewer: User, on: date | None = None) -> dict:
    """The D.C number the next Dispatch Detail entry will get, shown on the empty popup. Not reserved."""
    return {"number": peek_number(db, viewer.org_id, DC_SERIES, on or date.today())}


def _ageing(row: ErpSpareDispatch, today: date, returned: bool = False) -> int | None:
    if row.dispatch_date is None or returned or row.delivery_status == "returned":
        return None
    return max((today - row.dispatch_date).days, 0)


#: TRC receipts that put a spare back into stock.
BACK_IN_STOCK = ("repaired", "replaced")
ZERO = Decimal("0")


def _moves(db: Session, org_id: uuid.UUID, stock_ids: list[uuid.UUID] | None = None) -> tuple[dict, dict]:
    """Per Stock entry: the quantity dispatched from it, and the quantity received back from the TRC."""
    out_q = (select(ErpSpareDispatch.stock_id, func.coalesce(func.sum(ErpSpareDispatch.qty), 0))
             .where(ErpSpareDispatch.org_id == org_id, ErpSpareDispatch.kind == "dispatch",
                    ErpSpareDispatch.stock_id.is_not(None)))
    in_q = (select(ErpTrcReceipt.stock_id, func.coalesce(func.sum(ErpTrcReceipt.qty), 0))
            .where(ErpTrcReceipt.org_id == org_id, ErpTrcReceipt.stock_id.is_not(None),
                   ErpTrcReceipt.repair_status.in_(BACK_IN_STOCK)))
    if stock_ids is not None:
        out_q = out_q.where(ErpSpareDispatch.stock_id.in_(stock_ids))
        in_q = in_q.where(ErpTrcReceipt.stock_id.in_(stock_ids))
    sent = {k: Decimal(str(v)) for k, v in db.execute(out_q.group_by(ErpSpareDispatch.stock_id))}
    back = {k: Decimal(str(v)) for k, v in db.execute(in_q.group_by(ErpTrcReceipt.stock_id))}
    return sent, back


def available(db: Session, stock: ErpSpareDispatch) -> Decimal:
    """Received − dispatched + back from the TRC."""
    sent, back = _moves(db, stock.org_id, [stock.id])
    return (stock.qty or ZERO) - sent.get(stock.id, ZERO) + back.get(stock.id, ZERO)


def _returned_keys(db: Session, org_id: uuid.UUID) -> set[tuple[str, str]]:
    """The RMA Nos and Incident IDs that have a Return Detail entry, as ("rma"|"incident", value)."""
    keys: set[tuple[str, str]] = set()
    for rma, incident in db.execute(select(ErpSpareReturn.rma_no, ErpSpareReturn.incident_id)
                                    .where(ErpSpareReturn.org_id == org_id)):
        if rma and rma.strip():
            keys.add(("rma", rma.strip().lower()))
        if incident and incident.strip():
            keys.add(("incident", incident.strip().lower()))
    return keys


def _is_returned(row: ErpSpareDispatch, keys: set[tuple[str, str]] | None) -> bool:
    """A dispatch is returned once a Return Detail entry names its RMA No or Incident ID."""
    if row.kind != "dispatch" or not keys:
        return False
    return (bool(row.rma_no and ("rma", row.rma_no.strip().lower()) in keys)
            or bool(row.incident_id and ("incident", row.incident_id.strip().lower()) in keys))


def _out(row: ErpSpareDispatch, today: date | None = None, moves: tuple[dict, dict] | None = None,
         returned_keys: set[tuple[str, str]] | None = None) -> dict:
    out = row_dict(row)
    returned = _is_returned(row, returned_keys)
    # Worked out, not stored: the saved Delivery Status is left as it is.
    out["returned"] = returned
    out["ageing_days"] = _ageing(row, today or date.today(), returned)
    if row.kind == "stock" and moves is not None:
        sent, back = moves
        d, b = sent.get(row.id, ZERO), back.get(row.id, ZERO)
        out["dispatched_qty"] = str(d)
        out["returned_qty"] = str(b)
        out["available_qty"] = str((row.qty or ZERO) - d + b)
    return out


def list_spare_dispatches(db: Session, viewer: User, kind: str | None = None) -> list[dict]:
    query = select(ErpSpareDispatch).where(ErpSpareDispatch.org_id == viewer.org_id)
    if kind:
        query = query.where(ErpSpareDispatch.kind == kind)
    rows = db.scalars(
        query
        .order_by(ErpSpareDispatch.created_at.desc())
    )
    today = date.today()
    moves = _moves(db, viewer.org_id)
    returned_keys = _returned_keys(db, viewer.org_id)
    return [_out(r, today, moves, returned_keys) for r in rows]


def save_spare_dispatch(
    db: Session, viewer: User, payload: S.SpareDispatchIn, row_id: uuid.UUID | None = None, request: Request | None = None,
) -> dict:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = (get_owned(db, ErpSpareDispatch, viewer.org_id, row_id, "spare dispatch")
           if row_id else ErpSpareDispatch(org_id=viewer.org_id, created_by=viewer.id))
    data = payload.model_dump()
    is_dispatch = row.kind == "dispatch" or data.get("kind") == "dispatch"
    if is_dispatch:
        _check_stock(db, viewer, row, payload, editing=row_id is not None)
    else:
        data["stock_id"] = None
        if row_id is not None:
            # A stock entry cannot drop below what has already gone out of it.
            sent, back = _moves(db, viewer.org_id, [row.id])
            used = sent.get(row.id, ZERO) - back.get(row.id, ZERO)
            if (payload.qty or ZERO) < used:
                raise ErpError("qty_below_dispatched",
                               f"{used.normalize():f} of this spare is already dispatched — the quantity cannot be less.", 409)
    if is_dispatch:
        # Dispatch Detail: the D.C number is the system's, never typed. A new entry takes
        # the next one in the series; an edit keeps the number it already has.
        data.pop("dc_number", None)
        if not row.dc_number:
            row.dc_number = next_number(db, viewer.org_id, DC_SERIES, payload.entry_date or date.today())
    elif data.get("dc_number"):
        clash = db.scalar(select(ErpSpareDispatch.id).where(
            ErpSpareDispatch.org_id == viewer.org_id, ErpSpareDispatch.dc_number == data["dc_number"].strip(),
            *([ErpSpareDispatch.id != row_id] if row_id else [])))
        if clash is not None:
            raise ErpError("duplicate_dc", f"D.C number {data['dc_number'].strip()} is already used.", 409)
    for field, value in data.items():
        setattr(row, field, value.strip() if isinstance(value, str) else value)
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise ErpError("duplicate_dc", "That D.C number is already used — save again for the next one.", 409) from None
    record_audit(db, viewer, "spare_dispatch.saved", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.commit()
    db.refresh(row)
    return _out(row, moves=_moves(db, viewer.org_id, [row.id]), returned_keys=_returned_keys(db, viewer.org_id))


def _check_stock(db: Session, viewer: User, row: ErpSpareDispatch, payload: S.SpareDispatchIn, *, editing: bool) -> None:
    """A dispatch is taken from a Stock entry, and never more than that entry has available.
    An old dispatch saved before this rule, with no stock entry, may still be edited as it is."""
    if payload.stock_id is None:
        if editing and row.stock_id is None:
            return
        raise ErpError("stock_required", "Pick the spare from stock — type its Spare Code, Serial Number or RMA No.")
    stock = get_owned(db, ErpSpareDispatch, viewer.org_id, payload.stock_id, "stock entry")
    if stock.kind != "stock":
        raise ErpError("stock_required", "That entry is not a stock entry.")
    qty = payload.qty or ZERO
    if qty <= 0:
        raise ErpError("qty_required", "Enter the quantity to dispatch.")
    free = available(db, stock)
    if editing and row.stock_id == stock.id:
        free += row.qty or ZERO  # this dispatch's own earlier quantity is going back first
    if qty > free:
        name = f" of {stock.spare_name}" if stock.spare_name else ""
        raise ErpError("short_stock", f"Only {free.normalize():f}{name} available in stock.", 409)


def delete_spare_dispatch(db: Session, viewer: User, row_id: uuid.UUID, request: Request | None = None) -> None:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = get_owned(db, ErpSpareDispatch, viewer.org_id, row_id, "spare dispatch")
    if row.kind == "stock":
        used = db.scalar(select(func.count()).select_from(ErpSpareDispatch).where(ErpSpareDispatch.stock_id == row.id))
        used += db.scalar(select(func.count()).select_from(ErpTrcReceipt).where(ErpTrcReceipt.stock_id == row.id))
        if used:
            raise ErpError("stock_in_use", "This stock entry has dispatches or TRC receipts against it — it cannot be deleted.", 409)
    record_audit(db, viewer, "spare_dispatch.deleted", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.delete(row)
    db.commit()
