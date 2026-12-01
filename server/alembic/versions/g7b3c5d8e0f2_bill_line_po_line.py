"""ERP: a purchase bill line remembers the purchase order line it was brought in from

Revision ID: g7b3c5d8e0f2
Revises: f6a2b4c7d9e1
"""

import sqlalchemy as sa
from alembic import op

revision = "g7b3c5d8e0f2"
down_revision = "f6a2b4c7d9e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("erp_sale_bill_lines") as batch:
        batch.add_column(sa.Column("po_line_id", sa.Uuid(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("erp_sale_bill_lines") as batch:
        batch.drop_column("po_line_id")
