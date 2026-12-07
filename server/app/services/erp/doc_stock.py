"""Stock moved by the day-to-day documents: purchase, purchase return, stock receive, stock issue, sale return, and a
manual sale invoice.

Every movement goes through ``stock.move``, the one writer, so the item list's Stock column, the stock ledger and the
valuation all agree. Only stocked goods move; a service or a free-text line does not.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.models.erp import ErpItem, ErpStockMovement, ErpWarehouse, MovementKind
from app.services.erp import stock
from app.services.erp.common import ZERO, ErpError, get_owned


def store_for(db: Session, org_id: uuid.UUID, preferred: uuid.UUID | None) -> ErpWarehouse:
    """The store the stock moves in: the one named, else the default, else the only active one."""
    if preferred:
        return stock.active_warehouse(db, org_id, preferred)
    rows = list(db.scalars(select(ErpWarehouse).where(ErpWarehouse.org_id == org_id, ErpWarehouse.is_active.is_(True))
                           .order_by(ErpWarehouse.is_default.desc(), ErpWarehouse.created_at)))
    if not rows:
        raise ErpError("no_store", "Add a store under Master \u203a Stores first, so stock has somewhere to go.", 409)
    return rows[0]


ZERO_Q = Decimal("0")


def move_lines(
    db: Session, viewer: User, *, lines: list[tuple[uuid.UUID | None, Decimal, Decimal | None]], direction: int,
    kind: MovementKind, ref_type: str, ref_id: uuid.UUID, ref_number: str | None, warehouse_id: uuid.UUID | None,
    reason: str | None = None,
) -> int:
    """Move each ``(item_id, quantity, unit_cost)`` in (``direction`` 1) or out (-1). Returns how many lines moved."""
    stocked = []
    for item_id, quantity, cost in lines:
        item = stock.stocked_item(db, viewer.org_id, item_id)
        if item is not None and quantity and quantity > 0:
            stocked.append((item, quantity, cost))
    if not stocked:
        return 0
    wh = store_for(db, viewer.org_id, warehouse_id)
    for item, quantity, cost in stocked:
        stock.move(db, viewer, item=item, warehouse_id=wh.id, quantity=quantity * direction, kind=kind,
                   ref_type=ref_type, ref_id=ref_id, ref_number=ref_number,
                   unit_cost=cost if direction > 0 else None, reason=reason)
    return len(stocked)


def reverse(db: Session, viewer: User, *, ref_type: str, ref_id: uuid.UUID, ref_number: str | None, reason: str) -> int:
    """Undo what a document moved, line for line."""
    # What is still out there: every movement of the document, earlier reversals
    # included, so a document edited or un-cancelled and then reversed again is not
    # taken back twice.
    rows = list(db.scalars(select(ErpStockMovement).where(
        ErpStockMovement.org_id == viewer.org_id, ErpStockMovement.ref_type == ref_type, ErpStockMovement.ref_id == ref_id)))
    net: dict[tuple, list] = {}
    for m in rows:
        entry = net.setdefault((m.item_id, m.warehouse_id), [ZERO_Q, m.unit_cost])
        entry[0] += m.quantity
        if m.kind != MovementKind.REVERSAL.value:
            entry[1] = m.unit_cost
    done = 0
    for (item_id, warehouse_id), (quantity, unit_cost) in net.items():
        if quantity == 0:
            continue
        item = get_owned(db, ErpItem, viewer.org_id, item_id, "item")
        stock.move(db, viewer, item=item, warehouse_id=warehouse_id, quantity=-quantity, kind=MovementKind.REVERSAL,
                   ref_type=ref_type, ref_id=ref_id, ref_number=ref_number, unit_cost=unit_cost, reason=reason)
        done += 1
    return done
