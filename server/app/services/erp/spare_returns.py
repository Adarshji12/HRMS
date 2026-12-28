"""Dispatch Management → Return Detail: faulty spares coming back, kept as a register of their own.

Standalone like spare_dispatches: nothing here reads or moves items or stock. The two
ageing figures from the sheet are not stored, they are worked out when the list is read:

* ``return_ageing_days`` ("Ageing of Returned"): days since the booking date.
* ``trc_ageing_days`` ("TRC Ageing (Not Yet Returned)"): days since the spare was handed over.
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import ErpSpareDispatch, ErpSpareReturn
from app.schemas import erp as S
from app.services.erp.common import get_owned, record_audit, require_menu_or, row_dict


def _since(day: date | None, today: date) -> int | None:
    return None if day is None else max((today - day).days, 0)


def _out(row: ErpSpareReturn, today: date | None = None) -> dict:
    today = today or date.today()
    out = row_dict(row)
    out["return_ageing_days"] = _since(row.booking_date, today)
    out["trc_ageing_days"] = _since(row.handover_date, today)
    return out


def list_spare_returns(db: Session, viewer: User) -> list[dict]:
    rows = db.scalars(
        select(ErpSpareReturn).where(ErpSpareReturn.org_id == viewer.org_id)
        .order_by(ErpSpareReturn.created_at.desc())
    )
    today = date.today()
    return [_out(r, today) for r in rows]


def dispatch_dc(db: Session, org_id: uuid.UUID, rma_no: str | None, incident_id: str | None) -> str | None:
    """The D.C number of the newest dispatch with this RMA No, else this Incident ID.

    A return is picked up on the same challan the spare went out on, so a return saved
    without a D.C number takes its dispatch's. The serial number is not used: a dispatch
    carries the fresh spare's serial, not the faulty unit's.
    """
    for column, value in ((ErpSpareDispatch.rma_no, rma_no), (ErpSpareDispatch.incident_id, incident_id)):
        if value and value.strip():
            hit = db.scalar(select(ErpSpareDispatch.dc_number).where(
                ErpSpareDispatch.org_id == org_id, ErpSpareDispatch.kind == "dispatch",
                ErpSpareDispatch.dc_number.is_not(None), func.lower(column) == value.strip().lower(),
            ).order_by(ErpSpareDispatch.created_at.desc()).limit(1))
            if hit:
                return hit
    return None


def save_spare_return(
    db: Session, viewer: User, payload: S.SpareReturnIn, row_id: uuid.UUID | None = None, request: Request | None = None,
) -> dict:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = (get_owned(db, ErpSpareReturn, viewer.org_id, row_id, "spare return")
           if row_id else ErpSpareReturn(org_id=viewer.org_id, created_by=viewer.id))
    for field, value in payload.model_dump().items():
        setattr(row, field, value.strip() if isinstance(value, str) else value)
    # The D.C Number is the dispatch's; left empty, it is found from the RMA No or Incident ID.
    # The pick-up challan is the return's own number and is kept as typed.
    if not row.dc_number:
        row.dc_number = dispatch_dc(db, viewer.org_id, row.rma_no, row.incident_id)
    # A new return left without a Pick Up Challan gets the next number from Dispatch Settings.
    if not row_id and not row.pickup_challan:
        from app.services.erp.spare_dispatches import take_pickup_challan
        row.pickup_challan = take_pickup_challan(db, viewer.org_id, row.booking_date or date.today())
    db.add(row)
    db.flush()
    record_audit(db, viewer, "spare_return.saved", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.commit()
    db.refresh(row)
    return _out(row)


def delete_spare_return(db: Session, viewer: User, row_id: uuid.UUID, request: Request | None = None) -> None:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = get_owned(db, ErpSpareReturn, viewer.org_id, row_id, "spare return")
    record_audit(db, viewer, "spare_return.deleted", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.delete(row)
    db.commit()
