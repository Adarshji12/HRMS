"""Dispatch Management → Handover to TRC: faulty spares sent to the TRC, kept as a register of their own.

A new handover also opens its Receive from TRC entry: the spare's details and the handover date
filled in, Received Date and Repair Status left for when the TRC sends it back (filling those in
there is what puts a repaired spare back into stock). Editing the handover later updates that
Receive entry too: its spare details, Reported Fault and Received Date (from Returned Date). Nothing here moves stock. "Returned Ageing" is
not stored: it is the days from the day the entry was made (the handover) to the returned date,
or to today while the TRC has not returned it yet.
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import ErpTrcHandover, ErpTrcReceipt
from app.schemas import erp as S
from app.services.erp.common import get_owned, record_audit, require_menu_or, row_dict
from app.services.erp.trc_receipts import _match_stock


def _ageing(row: ErpTrcHandover, today: date) -> int | None:
    if row.created_at is None:
        return None
    end = row.returned_date or today
    return max((end - row.created_at.date()).days, 0)


def _out(row: ErpTrcHandover, today: date | None = None) -> dict:
    out = row_dict(row)
    out["returned_ageing_days"] = _ageing(row, today or date.today())
    return out


def list_trc_handovers(db: Session, viewer: User) -> list[dict]:
    rows = db.scalars(
        select(ErpTrcHandover).where(ErpTrcHandover.org_id == viewer.org_id)
        .order_by(ErpTrcHandover.created_at.desc())
    )
    today = date.today()
    return [_out(r, today) for r in rows]


def save_trc_handover(
    db: Session, viewer: User, payload: S.TrcHandoverIn, row_id: uuid.UUID | None = None, request: Request | None = None,
) -> dict:
    require_menu_or(viewer, "can_manage_erp_masters")
    is_new = row_id is None
    row = (get_owned(db, ErpTrcHandover, viewer.org_id, row_id, "TRC handover")
           if row_id else ErpTrcHandover(org_id=viewer.org_id, created_by=viewer.id))
    # Only what was sent: a field the form no longer has (the old free-text Status) keeps its saved value.
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(row, field, value.strip() if isinstance(value, str) else value)
    db.add(row)
    db.flush()
    record_audit(db, viewer, "trc_handover.saved", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    if is_new:
        _open_receipt(db, viewer, row, request)
    else:
        _sync_receipt(db, viewer, row, request)
    db.commit()
    db.refresh(row)
    return _out(row)


#: The handover's Reported Fault (Description on older entries), as the Receive entry's Reported Fault (condition).
_CONDITION = {"physically ok": "ok", "damaged": "damaged"}
_COPIED = ("rma_no", "incident_id", "company_name", "location", "spare_code", "spare_name",
           "part_number", "serial_number", "qty")


def _fill_receipt(db: Session, receipt: ErpTrcReceipt, row: ErpTrcHandover) -> None:
    """Copy the handover's spare details into its Receive entry; Reported Fault (else Description) gives
    the Receive entry's Reported Fault and the Returned Date the Received Date, when the handover has them."""
    for field in _COPIED:
        setattr(receipt, field, getattr(row, field))
    condition = (_CONDITION.get((row.reported_fault or "").strip().lower())
                 or _CONDITION.get((row.spare_description or "").strip().lower()))
    if condition:
        receipt.condition = condition
    if row.returned_date:
        receipt.received_date = row.returned_date
    receipt.stock_id = _match_stock(db, receipt.org_id, receipt.spare_code, receipt.serial_number,
                                    receipt.spare_name, receipt.part_number)


def _open_receipt(db: Session, viewer: User, row: ErpTrcHandover, request: Request | None) -> None:
    """The Receive from TRC entry of a new handover, waiting for the TRC's result."""
    receipt = ErpTrcReceipt(org_id=viewer.org_id, created_by=viewer.id, handover_id=row.id,
                            handover_date=date.today())
    _fill_receipt(db, receipt, row)
    db.add(receipt)
    db.flush()
    record_audit(db, viewer, "trc_receipt.saved", receipt, request=request,
                 detail={"spare_name": receipt.spare_name, "serial_number": receipt.serial_number, "from": "handover"})


def _sync_receipt(db: Session, viewer: User, row: ErpTrcHandover, request: Request | None) -> None:
    """An edited handover updates the Receive entry it opened (left alone if that was deleted)."""
    receipt = db.scalar(select(ErpTrcReceipt).where(
        ErpTrcReceipt.org_id == viewer.org_id, ErpTrcReceipt.handover_id == row.id))
    if receipt is None:
        return
    _fill_receipt(db, receipt, row)
    db.add(receipt)
    db.flush()
    record_audit(db, viewer, "trc_receipt.saved", receipt, request=request,
                 detail={"spare_name": receipt.spare_name, "serial_number": receipt.serial_number, "from": "handover"})


def delete_trc_handover(db: Session, viewer: User, row_id: uuid.UUID, request: Request | None = None) -> None:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = get_owned(db, ErpTrcHandover, viewer.org_id, row_id, "TRC handover")
    record_audit(db, viewer, "trc_handover.deleted", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.delete(row)
    db.commit()
