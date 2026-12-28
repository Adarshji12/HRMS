"""Dispatch Management → Receive from TRC: spares coming back from the TRC, kept as a register of their own.

A receipt is matched to a Dispatch Master → Stock entry by spare code, else serial number;
when repaired or replaced its quantity goes back into that entry's available qty.
It does not close a handover.
"TRC TAT" is not stored: it is the days from the handover date to the received date, or to
today while the received date is still blank.
"""

from __future__ import annotations

import uuid
from datetime import date

from fastapi import Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import ErpSpareDispatch, ErpTrcReceipt
from app.schemas import erp as S
from app.services.erp.spare_dispatches import BACK_IN_STOCK
from app.services.erp.common import get_owned, record_audit, require_menu_or, row_dict


def _tat(row: ErpTrcReceipt, today: date) -> int | None:
    if row.handover_date is None:
        return None
    return max(((row.received_date or today) - row.handover_date).days, 0)


def _out(row: ErpTrcReceipt, today: date | None = None, names: dict | None = None) -> dict:
    out = row_dict(row)
    out["tat_days"] = _tat(row, today or date.today())
    out["stock_name"] = (names or {}).get(row.stock_id) if row.stock_id else None
    out["adds_to_stock"] = bool(row.stock_id) and row.repair_status in BACK_IN_STOCK
    return out


def _names(db: Session, ids: set) -> dict:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    rows = db.execute(select(ErpSpareDispatch.id, ErpSpareDispatch.spare_code, ErpSpareDispatch.spare_name)
                      .where(ErpSpareDispatch.id.in_(ids)))
    return {i: " · ".join(x for x in (code, name) if x) or "Stock entry" for i, code, name in rows}


def _match_stock(
    db: Session, org_id: uuid.UUID, code: str | None, serial: str | None,
    name: str | None = None, part: str | None = None,
) -> uuid.UUID | None:
    """The Stock entry this spare came from.

    A serial number is unique only within its category, so the same serial can sit in two Stock entries.
    The unit coming back is the one that went out: the newest dispatch of this serial names its Stock entry.
    Failing that, a Stock entry with this serial, narrowed by spare name and part number until one is left
    (none when it is still ambiguous, rather than the wrong one). Last, the spare code as before."""
    low = lambda v: (v or "").strip().lower()  # noqa: E731
    if low(serial):
        sent = db.scalar(select(ErpSpareDispatch.stock_id).where(
            ErpSpareDispatch.org_id == org_id, ErpSpareDispatch.kind == "dispatch",
            ErpSpareDispatch.stock_id.is_not(None),
            func.lower(func.trim(ErpSpareDispatch.serial_number)) == low(serial),
        ).order_by(ErpSpareDispatch.created_at.desc()).limit(1))
        if sent:
            return sent
        rows = db.execute(select(ErpSpareDispatch.id, ErpSpareDispatch.spare_name, ErpSpareDispatch.part_number).where(
            ErpSpareDispatch.org_id == org_id, ErpSpareDispatch.kind == "stock",
            func.lower(func.trim(ErpSpareDispatch.serial_number)) == low(serial),
        ).order_by(ErpSpareDispatch.created_at.desc())).all()
        for want, idx in ((low(name), 1), (low(part), 2)):
            if len(rows) > 1 and want:
                narrowed = [r for r in rows if low(r[idx]) == want]
                if narrowed:
                    rows = narrowed
        if len(rows) == 1:
            return rows[0][0]
        if rows:
            return None
    if low(code):
        return db.scalar(select(ErpSpareDispatch.id).where(
            ErpSpareDispatch.org_id == org_id, ErpSpareDispatch.kind == "stock",
            func.lower(ErpSpareDispatch.spare_code) == low(code),
        ).order_by(ErpSpareDispatch.created_at.desc()).limit(1))
    return None


def list_trc_receipts(db: Session, viewer: User) -> list[dict]:
    rows = db.scalars(
        select(ErpTrcReceipt).where(ErpTrcReceipt.org_id == viewer.org_id)
        .order_by(ErpTrcReceipt.created_at.desc())
    )
    rows = list(rows)
    today = date.today()
    names = _names(db, {r.stock_id for r in rows})
    return [_out(r, today, names) for r in rows]


def save_trc_receipt(
    db: Session, viewer: User, payload: S.TrcReceiptIn, row_id: uuid.UUID | None = None, request: Request | None = None,
) -> dict:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = (get_owned(db, ErpTrcReceipt, viewer.org_id, row_id, "TRC receipt")
           if row_id else ErpTrcReceipt(org_id=viewer.org_id, created_by=viewer.id))
    for field, value in payload.model_dump().items():
        setattr(row, field, value.strip() if isinstance(value, str) else value)
    row.stock_id = _match_stock(db, viewer.org_id, row.spare_code, row.serial_number,
                                row.spare_name, row.part_number)
    db.add(row)
    db.flush()
    record_audit(db, viewer, "trc_receipt.saved", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.commit()
    db.refresh(row)
    return _out(row, names=_names(db, {row.stock_id}))


def delete_trc_receipt(db: Session, viewer: User, row_id: uuid.UUID, request: Request | None = None) -> None:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = get_owned(db, ErpTrcReceipt, viewer.org_id, row_id, "TRC receipt")
    record_audit(db, viewer, "trc_receipt.deleted", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.delete(row)
    db.commit()
