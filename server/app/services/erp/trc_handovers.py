"""Dispatch Management → Handover to TRC: faulty spares sent to the TRC, kept as a register of their own.

Standalone like spare_returns: nothing here reads or moves items or stock. "Returned Ageing" is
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
from app.models.erp import ErpTrcHandover
from app.schemas import erp as S
from app.services.erp.common import get_owned, record_audit, require_menu_or, row_dict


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
    row = (get_owned(db, ErpTrcHandover, viewer.org_id, row_id, "TRC handover")
           if row_id else ErpTrcHandover(org_id=viewer.org_id, created_by=viewer.id))
    # Only what was sent: a field the form no longer has (the old free-text Status) keeps its saved value.
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(row, field, value.strip() if isinstance(value, str) else value)
    db.add(row)
    db.flush()
    record_audit(db, viewer, "trc_handover.saved", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.commit()
    db.refresh(row)
    return _out(row)


def delete_trc_handover(db: Session, viewer: User, row_id: uuid.UUID, request: Request | None = None) -> None:
    require_menu_or(viewer, "can_manage_erp_masters")
    row = get_owned(db, ErpTrcHandover, viewer.org_id, row_id, "TRC handover")
    record_audit(db, viewer, "trc_handover.deleted", row, request=request,
                 detail={"spare_name": row.spare_name, "serial_number": row.serial_number})
    db.delete(row)
    db.commit()
