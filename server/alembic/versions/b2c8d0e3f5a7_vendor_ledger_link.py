"""ERP: a vendor row can stand for a ledger (purchase orders are raised against ledgers)

Revision ID: b2c8d0e3f5a7
Revises: a1b7c9d2e4f6
"""

import sqlalchemy as sa
from alembic import op

revision = "b2c8d0e3f5a7"
down_revision = "a1b7c9d2e4f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_vendors") as batch:
        batch.add_column(sa.Column("ledger_id", sa.Uuid(), nullable=True))
        batch.create_foreign_key("fk_erp_vendors_ledger", "erp_ledgers", ["ledger_id"], ["id"], ondelete="SET NULL")
        batch.create_index("ix_erp_vendors_ledger_id", ["ledger_id"])


def downgrade() -> None:
    with op.batch_alter_table("erp_vendors") as batch:
        batch.drop_index("ix_erp_vendors_ledger_id")
        batch.drop_constraint("fk_erp_vendors_ledger", type_="foreignkey")
        batch.drop_column("ledger_id")
