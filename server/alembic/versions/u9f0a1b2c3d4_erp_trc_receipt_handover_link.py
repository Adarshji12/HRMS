"""Receive from TRC: remember the Handover to TRC entry it was opened from, so editing the
handover keeps its Receive entry in step.

Revision ID: u9f0a1b2c3d4
Revises: t8e9f0a1b2c3
"""

from __future__ import annotations

from datetime import datetime

import sqlalchemy as sa
from alembic import op

revision = "u9f0a1b2c3d4"
down_revision = "t8e9f0a1b2c3"
branch_labels = None
depends_on = None


def _when(v):
    if v is None or isinstance(v, datetime):
        return v
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00").split("+")[0])
    except ValueError:
        return None


def upgrade() -> None:
    with op.batch_alter_table("erp_trc_receipts") as t:
        t.add_column(sa.Column("handover_id", sa.Uuid(), nullable=True))
        t.create_index("ix_erp_trc_receipts_handover_id", ["handover_id"])
        t.create_foreign_key("fk_erp_trc_receipts_handover_id", "erp_trc_handovers",
                             ["handover_id"], ["id"], ondelete="SET NULL")

    # Receive entries already opened by a new handover: same spare (with a serial), made with it.
    bind = op.get_bind()
    handovers = bind.execute(sa.text(
        "SELECT id, org_id, serial_number, rma_no, incident_id, created_at, spare_description, returned_date "
        "FROM erp_trc_handovers WHERE serial_number IS NOT NULL AND serial_number != ''")).fetchall()
    receipts = bind.execute(sa.text(
        "SELECT id, org_id, serial_number, rma_no, incident_id, created_at FROM erp_trc_receipts")).fetchall()
    taken = set()
    for h in handovers:
        hw = _when(h.created_at)
        if hw is None:
            continue
        for r in receipts:
            rw = _when(r.created_at)
            if (r.id in taken or rw is None or r.org_id != h.org_id
                    or (r.serial_number, r.rma_no, r.incident_id) != (h.serial_number, h.rma_no, h.incident_id)
                    or abs((rw - hw).total_seconds()) > 10):
                continue
            bind.execute(sa.text("UPDATE erp_trc_receipts SET handover_id = :h WHERE id = :r"),
                         {"h": h.id, "r": r.id})
            # Edits made to the handover since then: Description as Condition, Returned Date as Received Date.
            condition = {"physically ok": "ok", "damaged": "damaged"}.get((h.spare_description or "").strip().lower())
            if condition:
                bind.execute(sa.text("UPDATE erp_trc_receipts SET condition = :c WHERE id = :r"), {"c": condition, "r": r.id})
            if h.returned_date:
                bind.execute(sa.text("UPDATE erp_trc_receipts SET received_date = :d WHERE id = :r"),
                             {"d": h.returned_date, "r": r.id})
            taken.add(r.id)
            break


def downgrade() -> None:
    with op.batch_alter_table("erp_trc_receipts") as t:
        t.drop_constraint("fk_erp_trc_receipts_handover_id", type_="foreignkey")
        t.drop_index("ix_erp_trc_receipts_handover_id")
        t.drop_column("handover_id")
