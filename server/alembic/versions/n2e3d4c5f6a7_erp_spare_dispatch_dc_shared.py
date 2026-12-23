"""Dispatch Detail: one D.C Number may name several rows.

A dispatch of five units is saved as five rows, one a unit, under the same D.C Number. The unique constraint on
(org_id, dc_number) gives way to a plain index; the D.C series counter still hands every new challan its own number,
and a Stock entry's typed D.C Number is still refused twice by the service.

Revision ID: n2e3d4c5f6a7
Revises: m1d2c3n4o5p6
"""

from __future__ import annotations

from alembic import op

revision = "n2e3d4c5f6a7"
down_revision = "m1d2c3n4o5p6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_constraint("uq_erp_spare_dispatches_org_dc", type_="unique")
        t.create_index("ix_erp_spare_dispatches_org_dc", ["org_id", "dc_number"])


def downgrade() -> None:
    # Rows sharing a D.C Number would break the constraint: the older rows of a shared number lose it first.
    op.execute(
        "UPDATE erp_spare_dispatches SET dc_number = NULL WHERE id IN ("
        " SELECT d.id FROM erp_spare_dispatches d JOIN erp_spare_dispatches k"
        " ON k.org_id = d.org_id AND k.dc_number = d.dc_number AND k.created_at > d.created_at)"
    )
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_index("ix_erp_spare_dispatches_org_dc")
        t.create_unique_constraint("uq_erp_spare_dispatches_org_dc", ["org_id", "dc_number"])
