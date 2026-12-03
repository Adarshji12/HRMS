"""ERP: a sale invoice remembers the store its stock comes out of

Revision ID: h8c4d6e9f1a3
Revises: g7b3c5d8e0f2
"""

import sqlalchemy as sa
from alembic import op

revision = "h8c4d6e9f1a3"
down_revision = "g7b3c5d8e0f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_invoices") as batch:
        batch.add_column(sa.Column("warehouse_id", sa.Uuid(), nullable=True))
        batch.create_foreign_key("fk_erp_invoices_warehouse", "erp_warehouses", ["warehouse_id"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    with op.batch_alter_table("erp_invoices") as batch:
        batch.drop_constraint("fk_erp_invoices_warehouse", type_="foreignkey")
        batch.drop_column("warehouse_id")
