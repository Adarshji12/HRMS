"""ERP: purchase bills ride on the sale-bill table; the supplier's own invoice no./date and a due date

Revision ID: c3d9e1f4a6b8
Revises: b2c8d0e3f5a7
"""

import sqlalchemy as sa
from alembic import op

revision = "c3d9e1f4a6b8"
down_revision = "b2c8d0e3f5a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_sale_bills") as batch:
        batch.add_column(sa.Column("supplier_inv_no", sa.String(40), nullable=True))
        batch.add_column(sa.Column("supplier_inv_date", sa.Date(), nullable=True))
        batch.add_column(sa.Column("due_date", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_sale_bills") as batch:
        batch.drop_column("due_date")
        batch.drop_column("supplier_inv_date")
        batch.drop_column("supplier_inv_no")
