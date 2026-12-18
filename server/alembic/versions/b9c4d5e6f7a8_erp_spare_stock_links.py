"""Spare stock moves: a dispatch takes from a Stock entry, a TRC receipt puts back into one.

Revision ID: b9c4d5e6f7a8
Revises: a8b3c4d5e6f7
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "b9c4d5e6f7a8"
down_revision = "a8b3c4d5e6f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.add_column(sa.Column("stock_id", sa.Uuid(), nullable=True))
        t.create_foreign_key("fk_erp_spare_dispatches_stock", "erp_spare_dispatches", ["stock_id"], ["id"], ondelete="SET NULL")
        t.create_index("ix_erp_spare_dispatches_stock_id", ["stock_id"])
    with op.batch_alter_table("erp_trc_receipts") as t:
        t.add_column(sa.Column("spare_code", sa.String(60), nullable=True))
        t.add_column(sa.Column("stock_id", sa.Uuid(), nullable=True))
        t.create_foreign_key("fk_erp_trc_receipts_stock", "erp_spare_dispatches", ["stock_id"], ["id"], ondelete="SET NULL")
        t.create_index("ix_erp_trc_receipts_stock_id", ["stock_id"])


def downgrade() -> None:
    with op.batch_alter_table("erp_trc_receipts") as t:
        t.drop_index("ix_erp_trc_receipts_stock_id")
        t.drop_constraint("fk_erp_trc_receipts_stock", type_="foreignkey")
        t.drop_column("stock_id")
        t.drop_column("spare_code")
    with op.batch_alter_table("erp_spare_dispatches") as t:
        t.drop_index("ix_erp_spare_dispatches_stock_id")
        t.drop_constraint("fk_erp_spare_dispatches_stock", type_="foreignkey")
        t.drop_column("stock_id")
