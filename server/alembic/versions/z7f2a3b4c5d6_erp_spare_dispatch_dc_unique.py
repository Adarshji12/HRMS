"""Spare dispatches: the D.C number is unique within a company.

New Dispatch Detail entries get it from a counter (SDC/26-27/0001). Any duplicate
typed in before this keeps its first row as is; later ones get a short suffix so
the constraint can be added without losing a row.

Revision ID: z7f2a3b4c5d6
Revises: y6e1f2a3b4c5
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "z7f2a3b4c5d6"
down_revision = "y6e1f2a3b4c5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(sa.text(
        "SELECT id, org_id, dc_number FROM erp_spare_dispatches "
        "WHERE dc_number IS NOT NULL ORDER BY created_at"
    )).fetchall()
    seen: set[tuple[str, str]] = set()
    for row_id, org_id, dc in rows:
        key = (str(org_id), dc)
        if key in seen:
            bind.execute(sa.text("UPDATE erp_spare_dispatches SET dc_number = :dc WHERE id = :id"),
                         {"dc": f"{dc}-{str(row_id)[:4]}"[:60], "id": row_id})
        else:
            seen.add(key)
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.create_unique_constraint("uq_erp_spare_dispatches_org_dc", ["org_id", "dc_number"])


def downgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_constraint("uq_erp_spare_dispatches_org_dc", type_="unique")
