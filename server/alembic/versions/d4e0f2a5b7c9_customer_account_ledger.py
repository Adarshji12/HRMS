"""ERP: a customer account can stand for a ledger (sales are raised against ledgers)

Revision ID: d4e0f2a5b7c9
Revises: c3d9e1f4a6b8
"""

import sqlalchemy as sa
from alembic import op

revision = "d4e0f2a5b7c9"
down_revision = "c3d9e1f4a6b8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_customer_accounts") as batch:
        batch.add_column(sa.Column("ledger_id", sa.Uuid(), nullable=True))
        batch.create_foreign_key("fk_erp_customer_accounts_ledger", "erp_ledgers", ["ledger_id"], ["id"], ondelete="SET NULL")
        batch.create_index("ix_erp_customer_accounts_ledger_id", ["ledger_id"])


def downgrade() -> None:
    with op.batch_alter_table("erp_customer_accounts") as batch:
        batch.drop_index("ix_erp_customer_accounts_ledger_id")
        batch.drop_constraint("fk_erp_customer_accounts_ledger", type_="foreignkey")
        batch.drop_column("ledger_id")
